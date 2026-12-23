import type { ProjectOrigin } from './core/aiProjects.js';
import type { ProjectIconName, ProjectIconSource } from './core/projectIcons.js';

export type { ProjectOrigin } from './core/aiProjects.js';
import type { FetchedTarget } from './fetchers/types.js';

export type { XFetchSource } from './fetchers/types.js';

export type ItemKind = 'tweet' | 'article' | 'idea';

export type ItemStatus = 'inbox' | 'active' | 'reference' | 'done' | 'archived';

export type ProjectStatus = 'active' | 'planning' | 'paused' | 'done';

export type ProjectItemRole =
  | 'idea'
  | 'reference'
  | 'architecture'
  | 'ui_design'
  | 'model_tool'
  | 'decision'
  | 'todo';

export type LinkRelation =
  | 'inspired_by'
  | 'related'
  | 'explains'
  | 'implements'
  | 'supersedes';

export interface VaultItem {
  id: number;
  kind: ItemKind;
  title: string;
  body: string;
  url: string | null;
  canonicalUrl: string | null;
  author: string | null;
  memo: string | null;
  sourceDate: string | null;
  status: ItemStatus;
  rawMetadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  tags: string[];
  /** Downloaded images of the post or page; absent when there are none. */
  images?: ItemImage[];
  projects?: ProjectAssignmentSummary[];
  linkCount?: number;
  score?: number;
  snippet?: string;
}

/** An image saved with an item, served from the media directory. */
export interface ItemImage {
  /** Path under the server, e.g. /media/items/12/1.jpg */
  url: string;
  width: number | null;
  height: number | null;
  /** Set when the image is the poster of a video. */
  video?: ItemVideo;
}

/** Why there is no copy of a video: saving is off, it is too long, or the download failed. */
export type VideoNotSaved = 'off' | 'long' | 'failed';

export interface ItemVideo {
  /** The small copy under the server, e.g. /media/items/12/1.mp4; null when none was saved. */
  url: string | null;
  notSaved: VideoNotSaved | null;
  /** Null when not known (animated GIFs). */
  seconds: number | null;
}

/** Whether the server keeps small copies of videos, and up to what length. */
export interface VideoSaving {
  enabled: boolean;
  maxSeconds: number;
}

export type ItemMediaStatus = 'pending' | 'running' | 'done' | 'failed';

export interface ItemMediaQueueStats {
  enabled: boolean;
  pending: number;
  running: number;
  done: number;
  failed: number;
  /**
   * Items with a URL that were never queued (saved before images were fetched,
   * or imported), plus X posts saved as text only whose photos the server can
   * now read through the X API or fxtwitter.
   */
  missing: number;
  /** Added by the REST route. */
  videos?: VideoSaving;
}

/** excluded: the user deleted the description, and none is made until they ask. */
export type ImageDescriptionStatus = 'pending' | 'running' | 'done' | 'failed' | 'excluded';

/** What was written about an item's images, so that they can be found by words. */
export interface ItemImageDescription {
  status: ImageDescriptionStatus;
  /** AI-generated (untrusted model output; shown as such) unless edited. */
  text: string | null;
  model: string | null;
  error: string | null;
  /** The user rewrote it. */
  edited: boolean;
}

export interface ImageDescriptionStats {
  enabled: boolean;
  /** Why it is off although ENRICH_DESCRIBE_IMAGES asks for it; null otherwise. */
  disabledReason: string | null;
  model: string | null;
  pending: number;
  running: number;
  done: number;
  failed: number;
  excluded: number;
  /** Items with images that have no description yet or whose last run failed, and the API calls they take. */
  todo: number;
  todoRequests: number;
}

export interface ProjectAssignmentSummary {
  projectId: number;
  slug: string;
  name: string;
  /** Whether the user's project or one the AI made. */
  origin: ProjectOrigin;
  role: ProjectItemRole;
  note: string | null;
}

export interface ItemLinkView {
  id: number;
  direction: 'outgoing' | 'incoming';
  relation: LinkRelation;
  note: string | null;
  otherItem: {
    id: number;
    kind: ItemKind;
    title: string;
    url: string | null;
    author: string | null;
    memo: string | null;
    tags: string[];
  };
}

export interface VaultItemDetail extends VaultItem {
  links: ItemLinkView[];
  projects: ProjectAssignmentSummary[];
}

/** Lifecycle of the optional AI enrichment (summary + suggestions) of one item. */
export type EnrichmentStatus = 'pending' | 'running' | 'done' | 'failed';

export type EnrichmentSuggestionKind = 'project' | 'tag';

/**
 * A change the AI proposes for an item. Nothing is applied until the user
 * accepts it; dismissed suggestions are remembered and not proposed again.
 * Since schema v12 only tags are proposed: the AI puts items into its own
 * projects directly, and leaves the user's projects alone.
 */
export interface EnrichmentSuggestion {
  id: number;
  kind: EnrichmentSuggestionKind;
  /** Set for project suggestions. */
  project: { id: number; slug: string; name: string } | null;
  /** Set for tag suggestions. */
  tag: string | null;
  /** Proposed role for project suggestions. */
  role: ProjectItemRole | null;
  reason: string | null;
  createdAt: string;
}

export interface ItemEnrichment {
  itemId: number;
  /** Whether this server is configured to run enrichment at all. */
  enabled: boolean;
  /** null when the item was never queued. */
  status: EnrichmentStatus | null;
  /** AI-generated summary (untrusted model output; shown as such). */
  summary: string | null;
  model: string | null;
  error: string | null;
  attempts: number;
  requestedAt: string | null;
  completedAt: string | null;
  /** Pending suggestions only. */
  suggestions: EnrichmentSuggestion[];
  /** Tags the AI proposed that are on the item now (added automatically or approved), oldest first. */
  appliedTags: EnrichmentAppliedTag[];
}

export interface EnrichmentAppliedTag {
  /** The suggestion row, for undoing it (POST .../suggestions/:id/revert). */
  suggestionId: number;
  tag: string;
  reason: string | null;
}

export interface EnrichmentQueueStats {
  enabled: boolean;
  /** Why it is off although ENRICH_ENABLED asks for it (a missing or unsafe setting); null otherwise. */
  disabledReason: string | null;
  /** sakura / openai / custom while enabled; null when off. */
  provider: string | null;
  model: string | null;
  /** Proposed tags are added without approval (ENRICH_AUTO_APPLY_TAGS). */
  autoApplyTags: boolean;
  /** With autoApplyTags: tags the user removed so often that they now wait for approval. */
  tagsNeedingApproval: string[];
  pending: number;
  running: number;
  done: number;
  failed: number;
  pendingSuggestions: number;
}

/** The one-time build of AI projects from the whole vault (POST /api/ai-projects/build). */
export interface AiProjectBuildJob {
  status: 'idle' | 'running' | 'done' | 'failed';
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  /** Items the run read, projects it made, and items it put in them (null until it finishes). */
  candidateCount: number | null;
  created: number | null;
  assigned: number | null;
}

export interface AiProjectsState {
  /** Whether this server runs the AI summaries, which make and fill the AI projects. */
  enabled: boolean;
  disabledReason: string | null;
  job: AiProjectBuildJob;
  /** Items an AI project needs before the list and the sidebar show it (AI_PROJECT_MIN_ITEMS). */
  minItems: number;
}

/** Where a recommended X post came from: a search term or followed accounts. */
export type RecommendSourceKind = 'keyword' | 'account';
/** match: close to the vault. explore: the one deliberately different pick of a batch. */
export type RecommendationSlot = 'match' | 'explore';
export type RecommendationStatus = 'pending' | 'saved' | 'dismissed' | 'expired';

/** A vault item a recommendation is close to (shown as its reason, links to the item). */
export interface RecommendationRelatedItem {
  itemId: number;
  title: string;
  kind: ItemKind;
}

/** An X post suggested for saving, found on Yahoo! リアルタイム検索. */
export interface Recommendation {
  id: number;
  postId: string;
  url: string;
  /** Screen name without @. */
  author: string;
  authorName: string | null;
  text: string;
  /** "@author: text" of the post it quotes, when it quotes one. */
  quotedText: string | null;
  postedAt: string;
  likes: number;
  reposts: number;
  mediaCount: number;
  sourceKind: RecommendSourceKind;
  /** The search term, or the account (without @) for account sources. */
  sourceValue: string;
  slot: RecommendationSlot;
  /** The model's one-line reason; null when no AI was used. */
  reason: string | null;
  relatedItems: RecommendationRelatedItem[];
  status: RecommendationStatus;
  /** The vault item once saved. */
  itemId: number | null;
  createdAt: string;
}

export interface RecommendationRun {
  id: number;
  trigger: 'schedule' | 'manual';
  status: 'running' | 'done' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  /** Why it failed, or a note on a run that fell back (e.g. the AI call failed). */
  error: string | null;
  queryCount: number | null;
  candidateCount: number | null;
  picked: number | null;
  usedAi: boolean;
}

export interface RecommendationsState {
  enabled: boolean;
  disabledReason: string | null;
  /** Whether picks are chosen and explained by the AI (ENRICH_* set up). */
  aiEnabled: boolean;
  running: boolean;
  /** Daily run time (HH:MM, server local time) and the next scheduled run. */
  scheduleTime: string;
  nextRunAt: string | null;
  lastRun: RecommendationRun | null;
  /** The latest batch's undecided picks plus anything decided from it since. */
  items: Recommendation[];
}

export interface RecommendKeywordSource {
  id: number;
  value: string;
  origin: 'auto' | 'manual';
  enabled: boolean;
}

export interface RecommendAccountSource {
  /** Screen name without @. */
  handle: string;
  origin: 'auto' | 'manual';
  enabled: boolean;
  /** Posts by this account in the vault. */
  savedCount: number;
}

export interface RecommendSourcesState {
  keywords: RecommendKeywordSource[];
  accounts: RecommendAccountSource[];
  /** When the AI last made the search terms (null: never, or made from tags). */
  keywordsGeneratedAt: string | null;
  /** Vault posts an account needs to be followed automatically. */
  authorMinItems: number;
}

export type ShareLinkStatus = 'active' | 'expired' | 'revoked';

/** A share published as a link (an encrypted page on GitHub Pages). */
/** What a share was made from: a project, some tags, or the results of a keyword or AI search. */
export type ShareSourceType = 'project' | 'tags' | 'keyword' | 'semantic';

export interface ShareLink {
  id: string;
  title: string;
  sourceType: ShareSourceType;
  /** Project name, the tags, or the search words and tags, as chosen when sharing. */
  sourceLabel: string;
  itemCount: number;
  /** Full link including the key; null once the page is gone. */
  link: string | null;
  status: ShareLinkStatus;
  createdAt: string;
  expiresAt: string;
  removedAt: string | null;
  /** Last failure removing it from GitHub (retried); null when fine. */
  lastError: string | null;
}

export interface ShareLinksState {
  enabled: boolean;
  disabledReason: string | null;
  /** owner/repository when configured. */
  repo: string | null;
  pagesUrl: string | null;
  shares: ShareLink[];
}

export interface Project {
  id: number;
  slug: string;
  name: string;
  description: string;
  goal: string;
  constraints: string;
  status: ProjectStatus;
  /** The icon of the project's sidebar mark; null until one is picked (the mark shows the first letter). */
  icon: ProjectIconName | null;
  /** Whether the icon follows the name (picked by the embedding model) or was chosen by the user. */
  iconSource: ProjectIconSource;
  /** The user's project, or one the AI made from saved items. */
  origin: ProjectOrigin;
  createdAt: string;
  updatedAt: string;
  itemCount?: number;
  roleCounts?: Record<string, number>;
}

export interface ProjectItemEntry {
  role: ProjectItemRole;
  note: string | null;
  addedAt: string;
  item: VaultItem;
}

export interface ProjectDetail extends Project {
  items: ProjectItemEntry[];
}

export interface CreateItemInput {
  id?: number;
  kind: ItemKind;
  title: string;
  body: string;
  url?: string | null;
  author?: string | null;
  memo?: string | null;
  sourceDate?: string | null;
  status?: ItemStatus;
  tags?: string[];
  rawMetadata?: Record<string, unknown> | null;
  createdAt?: string;
  projectSlugs?: Array<string | { slug: string; role?: ProjectItemRole; note?: string | null }>;
  relatedItemIds?: Array<number | { targetId: number; relation?: LinkRelation; note?: string | null }>;
}

export interface UpdateItemInput {
  kind?: ItemKind;
  title?: string;
  body?: string;
  url?: string | null;
  author?: string | null;
  memo?: string | null;
  sourceDate?: string | null;
  status?: ItemStatus;
  tags?: string[];
  rawMetadata?: Record<string, unknown> | null;
}

export interface SearchItemsParams {
  query?: string;
  kind?: ItemKind;
  status?: ItemStatus;
  tags?: string[];
  projectSlug?: string;
  author?: string;
  dateFrom?: string;
  dateTo?: string;
  updatedSince?: string;
  hasMemo?: boolean;
  sort?: 'relevance' | 'newest' | 'source_date' | 'updated';
  limit?: number;
  offset?: number;
}

export interface SearchItemsResult {
  items: VaultItem[];
  total: number;
  /** Present when AI search was asked for (mode=semantic). */
  semantic?: SemanticSearchInfo;
}

/** keyword: full-text match (the default). semantic: AI search, ranked by closeness in meaning. */
export type SearchMode = 'keyword' | 'semantic';

/** GET /api/fetch/status: which ways of reading X posts this server is set up for (never the token itself). */
export interface XFetchStatus {
  /** X_API_BEARER_TOKEN is set: the official X API is tried first. */
  xApi: boolean;
  /** ALLOW_FXTWITTER_FALLBACK=true: api.fxtwitter.com is tried next by default. */
  fxtwitter: boolean;
}

/** GET /api/embeddings/status: whether AI search is on, and how far the vectors are. */
export interface EmbeddingStatus {
  enabled: boolean;
  /** Why it is off although EMBED_ENABLED=true; null otherwise. */
  disabledReason: string | null;
  /** The model the embedding server runs (as it last said), or null when off. */
  model: string | null;
  /** Items with an up-to-date vector / still waiting for one / all items. */
  embedded: number;
  pending: number;
  total: number;
  /** The last failure to reach the embedding server, cleared when it answers again. */
  lastError: string | null;
  lastSuccessAt: string | null;
}

export interface SemanticSearchInfo {
  /** true when the results are ranked by meaning; false when the search fell back to keywords. */
  used: boolean;
  model?: string;
  /** Items still without an up-to-date vector: until they get one, only keywords find them. */
  pending?: number;
  /** Why it fell back: AI search is off on this server, or the embedding server did not answer. */
  reason?: 'disabled' | 'unavailable';
  message?: string;
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface VaultStats {
  totalItems: number;
  byKind: Record<ItemKind, number>;
  byStatus: Record<ItemStatus, number>;
  totalTags: number;
  totalProjects: number;
  totalLinks: number;
  /** Items from the bundled sample data, deleted once the vault gets its own items. */
  sampleItems: number;
}

export interface LegacyExportItem {
  id?: number;
  kind: ItemKind;
  title: string;
  body: string;
  url?: string | null;
  author?: string | null;
  memo?: string | null;
  sourceDate?: string | null;
  createdAt?: string;
  tags?: string[];
}

export interface LegacyExportJson {
  exportedAt: string;
  /**
   * Marks the bundled sample data (data/seed/sample-export.json). Its items can
   * only go into a vault with no items of its own, and are deleted as soon as
   * the vault gets one.
   */
  sample?: boolean;
  total: number;
  items: LegacyExportItem[];
  tags: TagCount[];
}

export interface FullBackupItem {
  id: number;
  kind: ItemKind;
  title: string;
  body: string;
  url: string | null;
  canonicalUrl?: string | null;
  author: string | null;
  memo: string | null;
  sourceDate: string | null;
  status: ItemStatus;
  rawMetadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  tags: string[];
}

export interface FullBackupProject {
  id: number;
  slug: string;
  name: string;
  description: string;
  goal: string;
  constraints: string;
  status: ProjectStatus;
  /** An icon the user chose (one picked from the name is picked again after a restore). */
  icon?: string;
  /** Set for a project the AI made; a project without it is the user's. */
  origin?: ProjectOrigin;
  createdAt: string;
  updatedAt: string;
}

export interface FullBackupProjectItem {
  projectSlug: string;
  itemId: number;
  role: ProjectItemRole;
  note: string | null;
  addedAt: string;
}

export interface FullBackupLink {
  sourceId: number;
  targetId: number;
  relation: LinkRelation;
  note: string | null;
  createdAt: string;
}

export interface FullBackupV2Json {
  version: 2;
  exportedAt: string;
  items: FullBackupItem[];
  projects: FullBackupProject[];
  projectItems: FullBackupProjectItem[];
  links: FullBackupLink[];
  suppressedLinks?: Array<{ sourceId: number; targetId: number }>;
}

export interface ProjectContextOptions {
  focus?: string;
  roles?: ProjectItemRole[];
  includeLinkedSources?: boolean;
  maxItems?: number;
  maxBodyChars?: number;
  maxTotalChars?: number;
  includeArchived?: boolean;
  includeDone?: boolean;
  includeUnassignedCandidates?: boolean;
  /** Days without a review before a pinned decision is flagged (BRIEF_DECISION_STALE_DAYS; 0 = off). */
  decisionStaleDays?: number;
  /** The instant staleness is measured against; defaults to now (tests inject it). */
  now?: Date;
}

/** Why a pinned decision is worth a second look, per decision in a brief. */
export interface DecisionStaleInfo {
  /** Whole days since the decision was last updated. */
  ageDays: number;
  /** ageDays reached the threshold (always false when the check is off). */
  staleByAge: boolean;
  /** Evidence items updated after the decision itself, newest first. */
  updatedEvidence: Array<{ id: number; title: string; updatedAt: string }>;
}

export interface ProjectContextPack {
  /** The icon is for the app's sidebar; an agent reading the pack has no use for it. */
  project: Omit<Project, 'icon' | 'iconSource'>;
  focus: string | null;
  generatedAt: string;
  totalProjectItems: number;
  includedItems: Array<{
    id: number;
    kind: ItemKind;
    role: ProjectItemRole | 'linked_source';
    roleNote: string | null;
    title: string;
    author: string | null;
    url: string | null;
    sourceDate: string | null;
    updatedAt?: string;
    status?: ItemStatus;
    memo: string | null;
    tags: string[];
    body: string;
    linkedIds: number[];
    truncated?: boolean;
    /** Set on pinned decisions only: age and evidence changes (see brief/staleness.ts). */
    stale?: DecisionStaleInfo;
  }>;
  omittedItemIds: number[];
  unassignedCandidates: Array<{
    id: number;
    kind: ItemKind;
    title: string;
    url: string | null;
    memo: string | null;
    tags: string[];
    score: number;
  }>;
  supersededIds: number[];
  markdown: string;
}

export interface RecordDecisionInput {
  projectSlug: string;
  title: string;
  decision: string;
  rationale: string;
  evidenceIds?: number[];
  supersedesIds?: number[];
  tags?: string[];
}

/**
 * POST /api/fetch response: a fetch matched against the vault (is the URL, or
 * anything it links to, already saved?) plus the rawMetadata to store with the
 * item when it is saved.
 */
export type CaptureFetchResult = FetchedTarget & {
  existingItem: VaultItem | null;
  existingLinkedItems: VaultItem[];
  rawMetadata: Record<string, unknown>;
};
