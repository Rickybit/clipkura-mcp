import type { VaultRepository } from '../db/vault.js';
import type { VaultItem, VaultItemDetail } from '../types.js';
import type { UpdateItemBody } from '../validation/schemas.js';

export type UpdateItemOutcome =
  | { status: 'not_found' }
  | { status: 'url_conflict'; existingItem: VaultItem }
  | { status: 'updated'; item: VaultItemDetail | null };

/**
 * Shared update pipeline for REST PATCH /api/items/:id and MCP vault_update_item:
 * URL normalization, duplicate-URL guard, update, then incremental auto-linking and,
 * when the title or body changed, re-queueing for AI enrichment, all in one transaction.
 */
export function updateItem(repo: VaultRepository, id: number, patch: UpdateItemBody): UpdateItemOutcome {
  return repo.withTransaction(() => updateItemSteps(repo, id, patch));
}

function updateItemSteps(repo: VaultRepository, id: number, patch: UpdateItemBody): UpdateItemOutcome {
  const normalizedUrl = patch.url !== undefined ? patch.url?.trim() || null : undefined;

  if (normalizedUrl) {
    const existingByUrl = repo.findByUrl(normalizedUrl);
    if (existingByUrl && existingByUrl.id !== id) {
      return { status: 'url_conflict', existingItem: existingByUrl };
    }
  }

  const before = repo.getItemById(id);
  if (!before) return { status: 'not_found' };

  const updated = repo.updateItem(id, {
    ...patch,
    ...(patch.url !== undefined ? { url: normalizedUrl } : {}),
  });
  if (!updated) return { status: 'not_found' };

  repo.autoLinkMentionedUrls(id);
  // Only a new title or body is worth a new summary; memo, tag and status edits are not.
  if (updated.title !== before.title || updated.body !== before.body) {
    repo.requestEnrichment(id);
  }
  return { status: 'updated', item: repo.getItemById(id) };
}
