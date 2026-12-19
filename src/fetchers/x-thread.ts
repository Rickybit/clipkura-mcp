/**
 * X (Twitter) post & thread fetcher. Which route reads a post:
 *
 *  1. the X API (x/xapi.ts), when an X API bearer token is set: the whole
 *     self-thread, photos, quotes and long text, billed per post by X;
 *  2. api.fxtwitter.com (x/fxtwitter.ts), when allowed: the same for free,
 *     through a third-party service;
 *  3. X's official oEmbed (x/oembed.ts) otherwise: the text of one post.
 *
 * A route that fails hands over to the next one, and its reason goes into
 * the result's notes. X closed the keyless syndication endpoint and the
 * status pages this fetcher used to read on 2026-12-19, so those are gone.
 *
 * The digest format comes from nyanshiba/muse-tan's
 * `x_thread.py` (MIT License; origin: nyanshiba's `x-thread` OpenCode plugin,
 * ported by Muse-tan). ports.ts is the I/O seam that tests replace.
 */
import { parseXStatusTarget } from '../core/url.js';
import type { FetchXThreadOptions, XThreadResult } from './types.js';
import { fetchViaFxTwitter } from './x/fxtwitter.js';
import { fetchViaOembed } from './x/oembed.js';
import { DEFAULT_PORTS, type XThreadPorts } from './x/ports.js';
import { startRun } from './x/run.js';
import { fetchViaXApi } from './x/xapi.js';

// Re-exported for existing importers; new code should import from core/.
export { decodeHtmlEntities } from '../core/html.js';
export { isXUrl, parseXStatusTarget } from '../core/url.js';
export type {
  FetchedQuotedPost,
  FetchedTweetPost,
  FetchXThreadOptions,
  TweetLink,
  TweetMediaItem,
  XFetchSource,
  XThreadResult,
} from './types.js';
export { buildSuggestedDraft, extractExternalUrls } from './x/digest.js';
export { parseEmbedDate, parseEmbedHtml } from './x/oembed.js';
export { selfThread } from './x/posts.js';
export { snowflakeTime } from './x/xapi.js';
export type { ClockPort, FsPort, HttpPort, XThreadPorts } from './x/ports.js';

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Fetches an X post (mode 'post') or its whole thread (default, as far as
 * the route allows). `ports` replaces HTTP, file and clock access;
 * production code leaves it out.
 */
export async function fetchXThread(
  targetInput: string,
  options: FetchXThreadOptions = {},
  ports: Partial<XThreadPorts> = {}
): Promise<XThreadResult> {
  const run = startRun(options, { ...DEFAULT_PORTS, ...ports });

  const target = parseXStatusTarget(targetInput);
  if (!target) {
    throw new Error(`Not an X status URL or post ID: ${targetInput}`);
  }
  const { authorHint, postId } = target;
  const mode = options.mode ?? 'thread';

  const token = options.xApiBearerToken?.trim();
  if (token) {
    try {
      return await fetchViaXApi(run, postId, mode, token);
    } catch (err) {
      run.handovers.push(`X API: ${reason(err)}`);
    }
  }
  if (options.allowFxTwitterFallback === true) {
    try {
      return await fetchViaFxTwitter(run, postId, authorHint, mode);
    } catch (err) {
      run.handovers.push(`fxtwitter: ${reason(err)}`);
    }
  }
  try {
    return await fetchViaOembed(run, postId, authorHint, mode);
  } catch (err) {
    run.handovers.push(`oEmbed: ${reason(err)}`);
  }
  throw new Error(`Post ${postId} could not be read from X (${run.handovers.join('; ')})`);
}
