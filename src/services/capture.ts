import type { VaultRepository } from '../db/vault.js';
import { fetchUrlSmart, type FetchedTarget } from '../fetchers/index.js';
import type { FetchXThreadOptions } from '../fetchers/x-thread.js';
import type { FetchedImage } from '../fetchers/types.js';
import { compileTagRules } from '../presets/match.js';
import type { TagRule } from '../presets/types.js';
import type { CaptureFetchResult, VaultItem } from '../types.js';

export type { CaptureFetchResult } from '../types.js';

/** The network side of a capture; injectable so tests and future ports need no network. */
export type FetchTarget = (target: string, options: FetchXThreadOptions) => Promise<FetchedTarget>;

/** What a capture is asked for: the fetcher's options, and what to keep in rawMetadata. */
export interface CaptureOptions extends FetchXThreadOptions {
  /**
   * The caller turned fxtwitter off for this capture although the server
   * allows it (the capture dialog's checkbox, MCP allowFxTwitterFallback:
   * false). Kept in rawMetadata, so the image worker never sends the post to
   * fxtwitter later either.
   */
  fxtwitterDeclined?: boolean;
}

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
  options: CaptureOptions = {},
  fetchTarget: FetchTarget = fetchUrlSmart
): Promise<CaptureFetchResult> {
  const { fxtwitterDeclined, ...fetchOptions } = options;
  const fetched = applyTweetTagRules(await fetchTarget(target, fetchOptions), repo.presets.tweetTagRules);
  const primaryUrl = fetched.type === 'x_thread' ? fetched.data.canonicalUrl : fetched.data.url;
  const existingItem = repo.findByUrl(primaryUrl);
  const existingLinkedItems = findExistingLinkedItems(repo, fetched.data.externalLinks);
  return {
    ...fetched,
    existingItem,
    existingLinkedItems,
    rawMetadata: buildCaptureRawMetadata(fetched, { fxtwitterDeclined }),
  };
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

/** Most images kept per item: enough for a thread of photo posts, not a whole album. */
export const MAX_ITEM_IMAGES = 8;

/**
 * The images of a fetch, in reading order: the thread's own posts first, then
 * quoted posts (replies are someone else's). Only URLs; the media worker
 * downloads them after the item is saved.
 */
export function collectFetchedImages(result: FetchedTarget): FetchedImage[] {
  const seen = new Set<string>();
  const out: FetchedImage[] = [];
  const add = (image: FetchedImage) => {
    if (out.length >= MAX_ITEM_IMAGES || seen.has(image.url)) return;
    seen.add(image.url);
    out.push(image);
  };
  if (result.type === 'x_thread') {
    for (const post of [...result.data.posts, ...result.data.quoted]) {
      for (const m of post.media ?? []) {
        add({
          url: m.mediumUrl || m.url,
          ...(m.width && m.height ? { width: m.width, height: m.height } : {}),
          ...(m.video ? { video: m.video } : {}),
        });
      }
    }
  } else {
    for (const image of result.data.images ?? []) add(image);
  }
  return out;
}

/**
 * An X post whose photos were saved before videos were looked for, by a route
 * that is gone (rawMetadata without videosRead). oEmbed's text-only posts are
 * textOnlyXPhotos' business.
 */
export function videosNeverRead(raw: Record<string, unknown> | null): boolean {
  return raw?.fetcher === 'x_thread' && raw.source !== 'oembed' && raw.videosRead !== true;
}

/** Structured metadata worth persisting with the saved item (item.rawMetadata). */
export function buildCaptureRawMetadata(
  result: FetchedTarget,
  options: { fxtwitterDeclined?: boolean } = {}
): Record<string, unknown> {
  const images = collectFetchedImages(result);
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
      // Posts saved before videos were looked for lack this; fetching their images again looks for them.
      ...(result.data.source === 'oembed' ? {} : { videosRead: true }),
      ...(images.length > 0 ? { images } : {}),
      ...(options.fxtwitterDeclined ? { fxtwitterDeclined: true } : {}),
    };
  }
  return {
    fetcher: 'web',
    source: result.data.source,
    ...(result.data.metadata ?? {}),
    externalLinks: result.data.externalLinks,
    ...(images.length > 0 ? { images } : {}),
  };
}

/**
 * An X post saved as text only (read through oEmbed) whose photos were left
 * out: the image worker may read it again through the X API or fxtwitter.
 * Null for any other item. MediaRepository's SQL (TEXT_ONLY_X_PHOTOS) says the
 * same; keep them in step.
 */
export function textOnlyXPhotos(raw: Record<string, unknown> | null): { fxtwitterDeclined: boolean } | null {
  if (!raw || raw.fetcher !== 'x_thread' || raw.source !== 'oembed' || Array.isArray(raw.images)) return null;
  const left = (raw.diagnostics as { photosLeftOut?: unknown } | null | undefined)?.photosLeftOut;
  if (typeof left !== 'number' || left <= 0) return null;
  return { fxtwitterDeclined: raw.fxtwitterDeclined === true };
}
