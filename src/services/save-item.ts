import type { VaultRepository } from '../db/vault.js';
import type { ItemKind, ItemStatus, LinkRelation, ProjectItemRole, VaultItem, VaultItemDetail } from '../types.js';
import type { CreateItemBody } from '../validation/schemas.js';

export interface SaveItemInput extends CreateItemBody {
  updateIfUrlExists?: boolean;
}

export type SaveItemResult =
  | {
      status: 'duplicate_exists';
      existingItem: VaultItem;
    }
  | {
      status: 'created' | 'updated';
      item: VaultItemDetail;
      pairedIdea: VaultItemDetail | null;
      warnings: string[];
    };

function normalizeProjectAssignments(
  projectSlugs: CreateItemBody['projectSlugs'],
  itemKind: ItemKind
): Array<{ slug: string; role: ProjectItemRole; note: string | null }> {
  if (!projectSlugs || projectSlugs.length === 0) return [];
  return projectSlugs.map((entry) =>
    typeof entry === 'string'
      ? {
          slug: entry.trim(),
          role: (itemKind === 'idea' ? 'idea' : 'reference') as ProjectItemRole,
          note: null,
        }
      : {
          slug: entry.slug.trim(),
          role: (entry.role ?? (itemKind === 'idea' ? 'idea' : 'reference')) as ProjectItemRole,
          note: entry.note ?? null,
        }
  );
}

function normalizeRelatedItems(
  relatedItemIds: CreateItemBody['relatedItemIds'],
  itemKind: ItemKind
): Array<{ targetId: number; relation: LinkRelation; note: string | null }> {
  if (!relatedItemIds || relatedItemIds.length === 0) return [];
  return relatedItemIds.map((entry) =>
    typeof entry === 'number'
      ? {
          targetId: entry,
          relation: (itemKind === 'idea' ? 'inspired_by' : 'related') as LinkRelation,
          note: null,
        }
      : {
          targetId: entry.targetId,
          relation: (entry.relation ?? (itemKind === 'idea' ? 'inspired_by' : 'related')) as LinkRelation,
          note: entry.note ?? null,
        }
  );
}

/**
 * Shared save pipeline for both REST POST /api/items and MCP vault_save_item.
 * Guarantees consistent duplicate handling, pairedIdea creation, incremental URL auto-linking,
 * warnings for nonexistent project slugs, and queueing new or changed content for AI
 * enrichment when it is enabled.
 *
 * Runs as one transaction: if any step fails (a missing related item, the paired
 * idea), nothing is saved and an updateIfUrlExists update is not half-applied.
 */
export function saveItem(repo: VaultRepository, input: SaveItemInput): SaveItemResult {
  return repo.withTransaction(() => saveItemSteps(repo, input));
}

function saveItemSteps(repo: VaultRepository, input: SaveItemInput): SaveItemResult {
  const normalizedUrl = input.url?.trim() || null;
  const warnings: string[] = [];
  const warnedSlugs = new Set<string>();

  const checkProjectSlug = (slug: string): boolean => {
    if (repo.getProject(slug)) return true;
    if (!warnedSlugs.has(slug)) {
      warnedSlugs.add(slug);
      warnings.push(`Project "${slug}" does not exist; project assignment skipped.`);
    }
    return false;
  };

  const projectAssignments = normalizeProjectAssignments(input.projectSlugs, input.kind);
  const validProjectAssignments = projectAssignments.filter((p) => checkProjectSlug(p.slug));
  const relatedItems = normalizeRelatedItems(input.relatedItemIds, input.kind);

  const createPairedIdeaFor = (parentItemId: number): VaultItemDetail | null => {
    if (!input.pairedIdea?.title?.trim()) return null;
    const rawIdeaSlugs =
      input.pairedIdea.projectSlugs ?? projectAssignments.map((p) => p.slug);
    const uniqueIdeaSlugs = [...new Set(rawIdeaSlugs.map((s) => s.trim()).filter(Boolean))];
    const validIdeaSlugs = uniqueIdeaSlugs
      .filter((slug) => checkProjectSlug(slug))
      .map((slug) => ({ slug, role: 'idea' as ProjectItemRole }));

    const ideaTags = [...new Set(['アイデア', ...(input.pairedIdea.tags ?? [])])];
    const createdIdea = repo.createItem({
      kind: 'idea',
      title: input.pairedIdea.title.trim(),
      body: input.pairedIdea.body ?? '',
      tags: ideaTags,
      projectSlugs: validIdeaSlugs,
      relatedItemIds: [{ targetId: parentItemId, relation: 'inspired_by' }],
    });
    repo.autoLinkMentionedUrls(createdIdea.id);
    repo.requestEnrichment(createdIdea.id);
    return repo.getItemById(createdIdea.id) ?? createdIdea;
  };

  if (normalizedUrl) {
    const existing = repo.findByUrl(normalizedUrl);
    if (existing) {
      if (!input.updateIfUrlExists) {
        return {
          status: 'duplicate_exists',
          existingItem: existing,
        };
      }

      const contentChanged =
        existing.title !== input.title || (input.body !== undefined && existing.body !== input.body);
      repo.updateItem(existing.id, {
        kind: input.kind,
        title: input.title,
        body: input.body,
        author: input.author,
        memo: input.memo,
        sourceDate: input.sourceDate,
        status: input.status as ItemStatus | undefined,
        tags: input.tags,
        rawMetadata: input.rawMetadata,
      });

      for (const proj of validProjectAssignments) {
        repo.assignItemToProject(proj.slug, existing.id, proj.role, proj.note);
      }

      for (const rel of relatedItems) {
        if (rel.targetId === existing.id) continue;
        if (!repo.getItemById(rel.targetId)) {
          throw new Error(`Related target item #${rel.targetId} not found`);
        }
        repo.linkItems(existing.id, rel.targetId, rel.relation, rel.note);
      }

      repo.autoLinkMentionedUrls(existing.id);
      if (contentChanged) repo.requestEnrichment(existing.id);
      repo.requestImages(existing.id);
      const pairedIdea = createPairedIdeaFor(existing.id);
      const updated = repo.getItemById(existing.id);
      if (!updated) {
        throw new Error(`Failed to reload updated item #${existing.id}`);
      }

      return {
        status: 'updated',
        item: updated,
        pairedIdea,
        warnings,
      };
    }
  }

  for (const rel of relatedItems) {
    if (!repo.getItemById(rel.targetId)) {
      throw new Error(`Related target item #${rel.targetId} not found`);
    }
  }

  const created = repo.createItem({
    kind: input.kind,
    title: input.title,
    body: input.body ?? '',
    url: normalizedUrl,
    author: input.author ?? null,
    memo: input.memo ?? null,
    sourceDate: input.sourceDate ?? null,
    status: input.status as ItemStatus | undefined,
    tags: input.tags ?? [],
    rawMetadata: input.rawMetadata ?? null,
    projectSlugs: validProjectAssignments,
    relatedItemIds: relatedItems,
  });

  repo.autoLinkMentionedUrls(created.id);
  repo.requestEnrichment(created.id);
  repo.requestImages(created.id);
  const pairedIdea = createPairedIdeaFor(created.id);
  const reloaded = repo.getItemById(created.id) ?? created;

  return {
    status: 'created',
    item: reloaded,
    pairedIdea,
    warnings,
  };
}
