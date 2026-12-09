/** mode 'post': the one post, from a single syndication request. */
import type { XThreadResult } from '../types.js';
import { SYND_TIMEOUT_MS } from './constants.js';
import { buildSuggestedDraft, countTcoLinks, extractExternalUrls, renderDigest } from './digest.js';
import { fetchViaFxTwitter } from './fxtwitter.js';
import { downloadPostMedia } from './media.js';
import { shapePost, toInternalPost } from './posts.js';
import type { XFetchRun } from './run.js';
import { fetchSyndication, isSyndicationTweet } from './syndication.js';

export async function fetchSinglePost(
  run: XFetchRun,
  startId: string,
  authorHint: string | null
): Promise<XThreadResult> {
  const { options, ports } = run;
  const j = await fetchSyndication(ports.http, startId, run.budgetMs(SYND_TIMEOUT_MS));
  if (!isSyndicationTweet(j)) {
    if (options.allowFxTwitterFallback === true) {
      const fb = await fetchViaFxTwitter(run, startId, authorHint);
      if (fb) return fb;
    }
    throw new Error(`Post ${startId} unavailable via syndication (${JSON.stringify(j)})`);
  }
  const p = toInternalPost(j);
  const shaped = shapePost(p);
  const notes: string[] = [];
  if (p.isNote || p.isArticle) {
    notes.push('long-form post: text may be truncated in post mode. Use thread mode for full text.');
  }
  if (options.downloadMedia && options.mediaDir) {
    notes.push(...(await downloadPostMedia(ports, [shaped], options.mediaDir, run.deadline)));
  }
  const externalLinks = extractExternalUrls([shaped.text]);
  const digest = renderDigest({
    startId,
    posts: [shaped],
    ancestors: [],
    replies: [],
    quoted: [],
    notes,
  });
  return {
    source: 'syndication',
    startId,
    rootId: shaped.id,
    author: shaped.author,
    canonicalUrl: shaped.url,
    posts: [shaped],
    ancestors: [],
    replies: [],
    quoted: [],
    externalLinks,
    excluded: 0,
    notes,
    digest,
    diagnostics: {
      chainOk: true,
      startIncluded: true,
      notesCompleted: 0,
      tcoRemaining: countTcoLinks(digest),
      startPageOk: false,
      uncompletedLongform: p.isNote || p.isArticle ? 1 : 0,
      elapsedMs: run.elapsedMs(),
    },
    suggestedDraft: buildSuggestedDraft([shaped], [], [], externalLinks),
  };
}
