/**
 * Saving a recommended post: the post is fetched again the normal way (the
 * thread, quoted posts and images, as the capture flow saves them) and stored
 * with status "inbox", so AI enrichment and image download pick it up like
 * any saved item. When the fetch fails, the text Yahoo returned is saved
 * instead, so a pick is never lost.
 */
import type { VaultRepository } from '../db/vault.js';
import { fetchForCapture, type FetchTarget } from '../services/capture.js';
import { saveItem, type SaveItemInput } from '../services/save-item.js';
import type { Recommendation } from '../types.js';

export type SaveRecommendationOutcome =
  | { status: 'not_found' }
  | { status: 'already_decided' }
  | { status: 'unknown_project'; slug: string }
  | { status: 'saved'; itemId: number; created: boolean; fetchError: string | null };

function fallbackInput(rec: Recommendation): SaveItemInput {
  const firstLine = rec.text.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
  const short = firstLine.length > 52 ? `${firstLine.slice(0, 52)}…` : firstLine || 'Xポスト';
  const body = rec.quotedText ? `${rec.text}\n\n【引用元】${rec.quotedText}` : rec.text;
  return {
    kind: 'tweet',
    title: `@${rec.author}：${short}`,
    body,
    url: rec.url,
    author: `@${rec.author}`,
    sourceDate: rec.postedAt.slice(0, 10),
    rawMetadata: { fetcher: 'yahoo_realtime', postId: rec.postId, likes: rec.likes, reposts: rec.reposts },
  };
}

export async function saveRecommendation(
  repo: VaultRepository,
  id: number,
  options: {
    projectSlug?: string | null;
    allowFxTwitterFallback: boolean;
    xApiBearerToken?: string;
    fetchTarget?: FetchTarget;
  }
): Promise<SaveRecommendationOutcome> {
  const rec = repo.recommendations.get(id);
  if (!rec) return { status: 'not_found' };
  if (rec.status !== 'pending' && rec.status !== 'expired') return { status: 'already_decided' };
  const projectSlug = options.projectSlug?.trim() || null;
  if (projectSlug && !repo.getProject(projectSlug)) return { status: 'unknown_project', slug: projectSlug };

  const finish = (itemId: number, created: boolean, fetchError: string | null): SaveRecommendationOutcome => {
    if (projectSlug) repo.assignItemToProject(projectSlug, itemId, 'reference', null);
    repo.recommendations.markSaved(rec.id, itemId);
    return { status: 'saved', itemId, created, fetchError };
  };

  const existing = repo.findByUrl(rec.url);
  if (existing) return finish(existing.id, false, null);

  let input: SaveItemInput;
  let fetchError: string | null = null;
  try {
    const fetched = await fetchForCapture(
      repo,
      rec.url,
      { mode: 'thread', allowFxTwitterFallback: options.allowFxTwitterFallback, xApiBearerToken: options.xApiBearerToken },
      options.fetchTarget
    );
    if (fetched.existingItem) return finish(fetched.existingItem.id, false, null);
    const draft = fetched.data.suggestedDraft;
    input = {
      kind: draft.kind,
      title: draft.title,
      body: draft.body,
      url: draft.url || rec.url,
      author: draft.author,
      sourceDate: draft.sourceDate,
      tags: draft.tags,
      rawMetadata: fetched.rawMetadata,
    };
  } catch (err) {
    fetchError = err instanceof Error ? err.message : String(err);
    input = fallbackInput(rec);
  }

  // Re-check: the same post may have been saved while it was being fetched.
  const raced = repo.recommendations.get(rec.id);
  if (raced && raced.status !== 'pending' && raced.status !== 'expired') return { status: 'already_decided' };

  const result = saveItem(repo, { ...input, status: 'inbox' });
  if (result.status === 'duplicate_exists') return finish(result.existingItem.id, false, fetchError);
  return finish(result.item.id, true, fetchError);
}
