/**
 * X (Twitter) post & thread fetcher in pure TypeScript — no browser, login, or API key required.
 *
 * Ported and enhanced from nyanshiba/muse-tan's `x_thread.py` (MIT License)
 * (origin: nyanshiba's `x-thread` OpenCode plugin, ported by Muse-tan, article fallback by swizardlv).
 *
 * Enhancements in ClipKura:
 *  - Computed syndication token with token=0 fallback
 *  - Quoted post long-form (Note Tweet & X Article) completion
 *  - Optional api.fxtwitter.com fallback when syndication returns unavailable/empty
 *  - Structured external URL extraction (GitHub, Hugging Face, blogs, papers)
 *  - Ready-to-save Vault draft suggestion
 *
 * The work is split by path under ./x/: post-mode.ts (one post), thread-mode.ts
 * (the whole thread), fxtwitter.ts (fallback), with syndication.ts and
 * status-page.ts as the two X sources and ports.ts as the I/O seam.
 */
import { parseXStatusTarget } from '../core/url.js';
import type { FetchXThreadOptions, XThreadResult } from './types.js';
import { DEFAULT_PORTS, type XThreadPorts } from './x/ports.js';
import { fetchSinglePost } from './x/post-mode.js';
import { startRun } from './x/run.js';
import { fetchThread } from './x/thread-mode.js';

// Re-exported for existing importers; new code should import from core/.
export { decodeHtmlEntities } from '../core/html.js';
export { isXUrl, parseXStatusTarget } from '../core/url.js';
export type {
  FetchedQuotedPost,
  FetchedTweetPost,
  FetchXThreadOptions,
  TweetLink,
  TweetMediaItem,
  XThreadResult,
} from './types.js';
export { buildSuggestedDraft, extractExternalUrls } from './x/digest.js';
export { extractArticleFullText, extractNoteFullText } from './x/longform.js';
export { partitionUpwalkChain } from './x/posts.js';
export { candidatesIn } from './x/status-page.js';
export type { ClockPort, FsPort, HttpPort, XThreadPorts } from './x/ports.js';

/**
 * Fetches an X post (mode 'post') or its whole thread (default). `ports`
 * replaces HTTP, file and clock access; production code leaves it out.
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
  const { authorHint, postId: startId } = target;

  if ((options.mode ?? 'thread') === 'post') {
    return fetchSinglePost(run, startId, authorHint);
  }
  return fetchThread(run, startId, authorHint);
}
