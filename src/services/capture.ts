import type { VaultRepository } from '../db/vault.js';
import { fetchUrlSmart, type FetchedTarget } from '../fetchers/index.js';
import type { FetchXThreadOptions } from '../fetchers/x-thread.js';
import { compileTagRules } from '../presets/match.js';
import type { TagRule } from '../presets/types.js';
import type { CaptureFetchResult, VaultItem } from '../types.js';

export type { CaptureFetchResult } from '../types.js';

/** The network side of a capture; injectable so tests and future ports need no network. */
export type FetchTarget = (target: string, options: FetchXThreadOptions) => Promise<FetchedTarget>;

/** Optional overrides for the REST app and MCP server (tests inject a fake fetcher). */
export interface CaptureDeps {
  fetchTarget?: FetchTarget;
}

function findExistingLinkedItems(repo: VaultRepository, links: string[]): VaultItem[] {
  const existingLinkedItems: VaultItem[] = [];
  for (const link of links) {
    const found = repo.findByUrl(link);
    if (found && !existingLinkedItems.some((e) => e.id === found.id)) {
      existingLinkedItems.push(found);
    }
  }
  return existingLinkedItems;
}

/**
 * Fetch an X post/thread or web page for saving, shared by REST /api/fetch,
 * MCP vault_fetch_url and `cli fetch`.
 */
export async function fetchForCapture(
  repo: VaultRepository,
  target: string,
  options: FetchXThreadOptions = {},
  fetchTarget: FetchTarget = fetchUrlSmart
): Promise<CaptureFetchResult> {
  const fetched = applyTweetTagRules(await fetchTarget(target, options), repo.presets.tweetTagRules);
  const primaryUrl = fetched.type === 'x_thread' ? fetched.data.canonicalUrl : fetched.data.url;
  const existingItem = repo.findByUrl(primaryUrl);
  const existingLinkedItems = findExistingLinkedItems(repo, fetched.data.externalLinks);
  return { ...fetched, existingItem, existingLinkedItems, rawMetadata: buildCaptureRawMetadata(fetched) };
}

/**
 * Adds the presets' topic tags to an X post's draft, after the fetcher's own
 * (GitHub / Hugging Face). Rules see the draft's title, body and outbound
 * links. Web page drafts are left as the fetcher made them.
 */
export function applyTweetTagRules(fetched: FetchedTarget, rules: readonly TagRule[]): FetchedTarget {
  if (fetched.type !== 'x_thread' || rules.length === 0) return fetched;
  const { data } = fetched;
  const draft = data.suggestedDraft;
  const text = `${draft.title} ${draft.body} ${data.externalLinks.join(' ')}`;
  const tags = [...new Set([...draft.tags, ...compileTagRules(rules)(text)])];
  return { type: 'x_thread', data: { ...data, suggestedDraft: { ...draft, tags } } };
}

/** Structured metadata worth persisting with the saved item (item.rawMetadata). */
export function buildCaptureRawMetadata(result: FetchedTarget): Record<string, unknown> {
  if (result.type === 'x_thread') {
    return {
      fetcher: 'x_thread',
      source: result.data.source,
      canonicalUrl: result.data.canonicalUrl,
      postCount: result.data.posts.length,
      ancestorCount: result.data.ancestors.length,
      quoteCount: result.data.quoted.length,
      externalLinks: result.data.externalLinks,
      diagnostics: result.data.diagnostics,
      notes: result.data.notes,
    };
  }
  return {
    fetcher: 'web',
    source: result.data.source,
    ...(result.data.metadata ?? {}),
    externalLinks: result.data.externalLinks,
  };
}
