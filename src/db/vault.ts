import type { DatabaseSync } from 'node:sqlite';
import type {
  CreateItemInput,
  FullBackupV2Json,
  ItemLinkView,
  LegacyExportJson,
  LinkRelation,
  Project,
  ProjectContextOptions,
  ProjectContextPack,
  ProjectDetail,
  ProjectItemRole,
  ProjectStatus,
  RecordDecisionInput,
  SearchItemsParams,
  SearchItemsResult,
  TagCount,
  UpdateItemInput,
  VaultItem,
  VaultItemDetail,
  VaultStats,
} from '../types.js';
import { DEFAULT_PRESETS } from '../presets/defaults.js';
import type { VaultPresets } from '../presets/types.js';
import { VaultDb } from './connection.js';
import { AiProjectRepository } from './repos/aiProjects.js';
import { BackupRepository, type ImportResult } from './repos/backup.js';
import { ProjectBootstrapper } from './repos/bootstrap.js';
import { DecisionRepository } from './repos/decisions.js';
import { EmbeddingRepository } from './repos/embeddings.js';
import { EnrichmentRepository } from './repos/enrichment.js';
import { ImageDescriptionRepository } from './repos/image-descriptions.js';
import { MediaRepository } from './repos/media.js';
import { ShareRepository } from './repos/shares.js';
import { ItemRepository } from './repos/items.js';
import { LinkRepository } from './repos/links.js';
import { ProjectContextRepository } from './repos/project-context.js';
import { ProjectRepository } from './repos/projects.js';
import { RecommendationRepository } from './repos/recommendations.js';
import { SearchRepository, type ItemSearchStrategy } from './repos/search.js';
import { StatsRepository } from './repos/stats.js';

// Re-exported for existing importers; new code should import from core/.
export { assertSafeHttpUrlSyntax, extractUrlsFromText, extractXStatusId, normalizeUrl } from '../core/url.js';
export { extractFocusTerms, slugify } from '../core/text.js';
export type { ImportResult } from './repos/backup.js';
export type { ItemSearchStrategy } from './repos/search.js';

/**
 * Facade over the repositories in ./repos. Keeps the original public API so
 * the REST server, MCP server, CLI and tests do not change; new code (the
 * service layer) can use the repositories directly.
 */
export class VaultRepository {
  private readonly vdb: VaultDb;
  readonly links: LinkRepository;
  readonly projects: ProjectRepository;
  readonly search: ItemSearchStrategy;
  readonly stats: StatsRepository;
  readonly items: ItemRepository;
  readonly decisions: DecisionRepository;
  readonly context: ProjectContextRepository;
  readonly bootstrapper: ProjectBootstrapper;
  readonly backup: BackupRepository;
  readonly enrichment: EnrichmentRepository;
  readonly embeddings: EmbeddingRepository;
  readonly media: MediaRepository;
  readonly imageDescriptions: ImageDescriptionRepository;
  readonly shares: ShareRepository;
  readonly aiProjects: AiProjectRepository;
  readonly recommendations: RecommendationRepository;
  /** The presets this vault runs with (starter projects, role and tag rules). */
  readonly presets: VaultPresets;
  /** Queue saved items for AI enrichment (see requestEnrichment). */
  readonly autoEnrich: boolean;
  /** Queue saved items with a URL for image download (see requestImages). */
  readonly autoFetchImages: boolean;
  /** Queue downloaded images for a description by the AI (see requestImageDescription). */
  readonly autoDescribeImages: boolean;

  constructor(
    db: DatabaseSync,
    options: { presets?: VaultPresets; autoEnrich?: boolean; autoFetchImages?: boolean; autoDescribeImages?: boolean } = {}
  ) {
    this.presets = options.presets ?? DEFAULT_PRESETS;
    this.autoEnrich = options.autoEnrich ?? false;
    this.autoFetchImages = options.autoFetchImages ?? false;
    this.autoDescribeImages = options.autoDescribeImages ?? false;
    const vdb = new VaultDb(db);
    this.vdb = vdb;
    this.links = new LinkRepository(vdb);
    this.projects = new ProjectRepository(vdb);
    this.search = new SearchRepository(vdb);
    this.stats = new StatsRepository(vdb);
    this.items = new ItemRepository(vdb, this.links, this.projects);
    this.decisions = new DecisionRepository(vdb, this.items);
    this.context = new ProjectContextRepository(vdb, this.projects, this.links, this.items);
    this.bootstrapper = new ProjectBootstrapper(vdb, this.projects, this.presets);
    this.backup = new BackupRepository(vdb, this.items, this.links, this.bootstrapper, this.stats);
    this.aiProjects = new AiProjectRepository(vdb);
    this.enrichment = new EnrichmentRepository(vdb, this.items, this.aiProjects);
    this.embeddings = new EmbeddingRepository(vdb);
    this.media = new MediaRepository(vdb);
    this.imageDescriptions = new ImageDescriptionRepository(vdb, this.items);
    this.shares = new ShareRepository(vdb);
    this.recommendations = new RecommendationRepository(vdb);
  }

  /**
   * Called by the save pipeline for a new item (or one saved again by URL).
   * Queues it for image download once, when this vault was opened with
   * autoFetchImages (FETCH_IMAGES); items without a URL are skipped.
   */
  requestImages(itemId: number): void {
    if (!this.autoFetchImages) return;
    this.media.enqueueIfNew(itemId);
  }

  /**
   * Called when an item's images were downloaded. Queues them for a description when this vault was opened with
   * autoDescribeImages (ENRICH_DESCRIBE_IMAGES); otherwise no image is sent anywhere.
   */
  requestImageDescription(itemId: number): void {
    if (!this.autoDescribeImages) return;
    this.imageDescriptions.enqueueForImages(itemId);
  }

  /**
   * Called by the save and update pipelines when an item's content is new or
   * changed. Queues it for AI enrichment when this vault was opened with
   * autoEnrich (ENRICH_ENABLED); otherwise does nothing, so nothing is sent
   * anywhere unless the user turned the feature on.
   */
  requestEnrichment(itemId: number): void {
    if (!this.autoEnrich) return;
    this.enrichment.enqueue(itemId);
  }

  /**
   * Runs fn as one unit of work: everything it writes commits together or not at
   * all. Repository methods called inside nest as SAVEPOINTs on the same handle.
   */
  withTransaction<T>(fn: () => T): T {
    return this.vdb.withTransaction(fn);
  }

  rebuildFtsIndex(): void {
    return this.items.rebuildFtsIndex();
  }

  findByUrl(url: string): VaultItem | null {
    return this.items.findByUrl(url);
  }

  getItemById(id: number): VaultItemDetail | null {
    return this.items.getItemById(id);
  }

  createItem(input: CreateItemInput): VaultItemDetail {
    return this.items.createItem(input);
  }

  updateItem(id: number, patch: UpdateItemInput): VaultItemDetail | null {
    return this.items.updateItem(id, patch);
  }

  deleteItem(id: number): boolean {
    return this.items.deleteItem(id);
  }

  searchItems(params: SearchItemsParams = {}): SearchItemsResult {
    return this.search.searchItems(params);
  }

  filterItemIds(params: SearchItemsParams): Set<number> | null {
    return this.search.filterItemIds(params);
  }

  getItemsByIds(ids: number[]): Map<number, VaultItem> {
    return this.items.getItemsByIds(ids);
  }

  linkItems(
    sourceId: number,
    targetId: number,
    relation: LinkRelation = 'related',
    note: string | null = null
  ): ItemLinkView[] {
    return this.links.linkItems(sourceId, targetId, relation, note);
  }

  unlinkItems(sourceId: number, targetId: number, relation?: LinkRelation): boolean {
    return this.links.unlinkItems(sourceId, targetId, relation);
  }

  getItemLinks(itemId: number): ItemLinkView[] {
    return this.links.getItemLinks(itemId);
  }

  autoLinkMentionedUrls(itemId?: number): number {
    return this.links.autoLinkMentionedUrls(itemId);
  }

  listProjects(): Project[] {
    return this.projects.listProjects();
  }

  getProject(slug: string): ProjectDetail | null {
    return this.projects.getProject(slug);
  }

  upsertProject(input: {
    slug?: string;
    name: string;
    description?: string;
    goal?: string;
    constraints?: string;
    status?: ProjectStatus;
  }): Project {
    return this.projects.upsertProject(input);
  }

  deleteProject(slug: string): boolean {
    return this.projects.deleteProject(slug);
  }

  assignItemToProject(
    slug: string,
    itemId: number,
    role: ProjectItemRole = 'reference',
    note: string | null = null
  ): boolean {
    return this.projects.assignItemToProject(slug, itemId, role, note);
  }

  removeItemFromProject(slug: string, itemId: number): boolean {
    return this.projects.removeItemFromProject(slug, itemId);
  }

  recordDecision(input: RecordDecisionInput): VaultItemDetail {
    return this.decisions.recordDecision(input);
  }

  buildProjectContext(slug: string, options: ProjectContextOptions = {}): ProjectContextPack | null {
    return this.context.buildProjectContext(slug, options);
  }

  listTags(): TagCount[] {
    return this.stats.listTags();
  }

  getStats(): VaultStats {
    return this.stats.getStats();
  }

  importBackup(
    data: LegacyExportJson | FullBackupV2Json,
    options: { preserveIds?: boolean; autoLink?: boolean; bootstrapProjects?: boolean } = {}
  ): ImportResult {
    return this.backup.importBackup(data, options);
  }

  importLegacyExport(
    data: LegacyExportJson | FullBackupV2Json,
    options: { preserveIds?: boolean; autoLink?: boolean; bootstrapProjects?: boolean } = {}
  ): ImportResult {
    return this.backup.importLegacyExport(data, options);
  }

  bootstrapProjectsFromTags(): number {
    return this.bootstrapper.bootstrapProjectsFromTags();
  }

  exportLegacyJson(): LegacyExportJson {
    return this.backup.exportLegacyJson();
  }

  exportFullJson(): FullBackupV2Json {
    return this.backup.exportFullJson();
  }

  createSnapshot(destPath: string): string {
    return this.backup.createSnapshot(destPath);
  }
}
