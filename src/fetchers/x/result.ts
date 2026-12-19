/**
 * Turns what a route read into an XThreadResult: photo downloads (when asked),
 * the digest, outbound links, diagnostics and the save draft. Every route
 * (X API, fxtwitter, oEmbed) ends here, so they all answer in one shape.
 */
import type { FetchedQuotedPost, FetchedTweetPost, XFetchSource, XThreadResult } from '../types.js';
import { buildSuggestedDraft, countTcoLinks, extractExternalUrls, renderDigest } from './digest.js';
import { downloadPostMedia } from './media.js';
import type { XFetchRun } from './run.js';

export interface RouteOutput {
  source: XFetchSource;
  startId: string;
  posts: FetchedTweetPost[];
  ancestors?: FetchedTweetPost[];
  quoted?: FetchedQuotedPost[];
  notes?: string[];
  /** False when the route knows it could not read the whole thread. */
  chainOk?: boolean;
  /** Photos the posts have that the route could not give. */
  photosLeftOut?: number;
}

function isLongform(p: { isNote: boolean; isArticle: boolean }): boolean {
  return p.isNote || p.isArticle;
}

export async function buildResult(run: XFetchRun, out: RouteOutput): Promise<XThreadResult> {
  const ancestors = out.ancestors ?? [];
  const quoted = out.quoted ?? [];
  const notes = [...run.handovers.map((h) => `${h}; read another way instead.`), ...(out.notes ?? [])];
  const { posts } = out;

  if (run.options.downloadMedia && run.options.mediaDir) {
    notes.push(
      ...(await downloadPostMedia(run.ports, [...posts, ...ancestors, ...quoted], run.options.mediaDir, run.deadline))
    );
  }

  const externalLinks = extractExternalUrls([...posts.map((p) => p.text), ...quoted.map((q) => q.text)]);
  const digest = renderDigest({ startId: out.startId, posts, ancestors, replies: [], quoted, notes });
  const first = posts[0];
  return {
    source: out.source,
    startId: out.startId,
    rootId: first?.id ?? null,
    author: first?.author ?? null,
    canonicalUrl: posts.find((p) => p.id === out.startId)?.url ?? first?.url ?? '',
    posts,
    ancestors,
    replies: [],
    quoted,
    externalLinks,
    excluded: 0,
    notes,
    digest,
    diagnostics: {
      chainOk: out.chainOk ?? true,
      startIncluded: posts.some((p) => p.id === out.startId),
      notesCompleted: posts.filter((p) => isLongform(p) && p.noteCompleted).length,
      tcoRemaining: countTcoLinks(digest),
      uncompletedLongform: posts.filter((p) => isLongform(p) && !p.noteCompleted).length,
      photosLeftOut: out.photosLeftOut ?? 0,
      elapsedMs: run.elapsedMs(),
    },
    suggestedDraft: buildSuggestedDraft(posts, quoted, [], externalLinks),
  };
}
