/**
 * mode 'thread' (the default): starting from one post, walk up to the root,
 * follow the author's self-replies down, collect replies visible on the start
 * page, complete long-form text, and follow quotes (recursively).
 */
import type { FetchedQuotedPost, XThreadResult } from '../types.js';
import { MAX_HOPS, PAGE_ATTEMPTS, PAGE_TIMEOUT_MS, SYND_TIMEOUT_MS } from './constants.js';
import { buildSuggestedDraft, countTcoLinks, extractExternalUrls, renderDigest } from './digest.js';
import { fetchViaFxTwitter } from './fxtwitter.js';
import { extractArticleFullText, extractNoteFullText, linksFromHtml } from './longform.js';
import { downloadPostMedia } from './media.js';
import {
  compareSnowflake,
  partitionUpwalkChain,
  quotedFromJson,
  refreshQuoted,
  shapePost,
  shapeQuoted,
  toInternalPost,
  type InternalPost,
  type InternalQuoted,
  type LongformTarget,
} from './posts.js';
import type { XFetchRun } from './run.js';
import { candidatesIn, fetchStatusPageHtml } from './status-page.js';
import {
  fetchSyndication,
  isSyndicationTweet,
  type SyndicationError,
  type SyndicationResult,
} from './syndication.js';

/** Walking up stops after this many posts. */
const MAX_UPWALK_POSTS = 500;

/** The posts found so far and what it cost; each step below adds to it. */
class ThreadWalk {
  readonly known = new Set<string>();
  private readonly pageCache = new Map<string, string>();
  posts: InternalPost[] = [];
  ancestors: InternalPost[] = [];
  readonly replies: InternalPost[] = [];
  excluded = 0;
  uncompletedLongform = 0;
  timedOut = false;

  constructor(private readonly run: XFetchRun) {}

  private syndication(postId: string): Promise<SyndicationResult> {
    return fetchSyndication(this.run.ports.http, postId, this.run.budgetMs(SYND_TIMEOUT_MS));
  }

  /** A status page, fetched once per post (only successful fetches are cached). */
  async loadPage(postId: string, author: string): Promise<string> {
    const key = `${author}/${postId}`;
    if (this.pageCache.has(key)) return this.pageCache.get(key)!;
    if (this.run.isTimedOut()) {
      this.timedOut = true;
      return '';
    }
    const html = await fetchStatusPageHtml(this.run.ports.http, postId, author, this.run.budgetMs(PAGE_TIMEOUT_MS));
    if (html) this.pageCache.set(key, html);
    return html;
  }

  /**
   * Follows parents from startId to the root. When the start post itself is
   * unavailable it returns what syndication said, for the caller to report.
   */
  async walkUp(startId: string): Promise<{ startUnavailable: SyndicationError | null } | null> {
    let cur: string | null = startId;
    while (cur && !this.known.has(cur) && this.posts.length < MAX_UPWALK_POSTS) {
      if (cur !== startId && this.run.isTimedOut()) {
        this.timedOut = true;
        break;
      }
      this.known.add(cur);
      const j = await this.syndication(cur);
      if (!isSyndicationTweet(j)) {
        this.excluded += 1;
        if (cur === startId && this.posts.length === 0) {
          return { startUnavailable: j };
        }
        break;
      }
      const post = toInternalPost(j);
      this.posts.push(post);
      cur = post.parent;
    }
    return null;
  }

  /** Keeps startId's own author chain as the thread; other authors above it become ancestors. */
  anchorOn(startId: string): void {
    const partitioned = partitionUpwalkChain(this.posts, startId);
    this.posts = partitioned.posts;
    this.ancestors = partitioned.ancestors;
  }

  /** Files a newly seen post: thread continuation (true), reply, or excluded. */
  private adopt(post: InternalPost): boolean {
    const posts = this.posts;
    if (posts[0] && post.author === posts[0].author) {
      if (post.parent && posts.some((p) => p.id === post.parent)) {
        posts.push(post);
        this.known.add(post.id);
        return true;
      }
    } else if (post.parent && this.known.has(post.parent)) {
      this.replies.push(post);
      this.known.add(post.id);
      return false;
    }
    this.excluded += 1;
    this.known.add(post.id);
    return false;
  }

  /** Fetches candidate IDs and files each; returns how many extended the thread. */
  private async probe(ids: string[]): Promise<number> {
    let added = 0;
    for (const pid of ids) {
      if (this.run.isTimedOut()) {
        this.timedOut = true;
        break;
      }
      const j = await this.syndication(pid);
      if (!isSyndicationTweet(j)) {
        this.excluded += 1;
        this.known.add(pid);
        continue;
      }
      if (this.adopt(toInternalPost(j))) added += 1;
    }
    return added;
  }

  /** Follows the author's self-replies down from the newest post, one page per hop. */
  async extendSelfReplies(): Promise<void> {
    const { run } = this;
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      if (this.posts.length === 0) break;
      if (run.isTimedOut()) {
        this.timedOut = true;
        break;
      }
      const posts = this.posts;
      const newest = posts.reduce((best, p) => (compareSnowflake(p.id, best.id) > 0 ? p : best), posts[0]).id;
      let cands: string[] = [];
      for (let attempt = 0; attempt < PAGE_ATTEMPTS; attempt++) {
        if (run.isTimedOut()) {
          this.timedOut = true;
          break;
        }
        const html = await this.loadPage(newest, posts[0].author);
        cands = candidatesIn(html, this.known, newest);
        if (cands.length > 0 || html) break;
        const delay = Math.min(1200 * (attempt + 1), Math.max(0, run.deadline - run.ports.clock.now()));
        if (delay <= 0) {
          this.timedOut = true;
          break;
        }
        await run.ports.clock.sleep(delay);
      }
      if (this.timedOut || cands.length === 0) break;
      const added = await this.probe(cands);
      if (added === 0) break;
    }
  }

  /** Fetches the posts the start page shows that are not known yet (replies). */
  async collectVisibleReplies(startHtml: string): Promise<void> {
    if (startHtml && !this.run.isTimedOut()) {
      const extra = candidatesIn(startHtml, this.known, '0');
      if (extra.length > 0) {
        await this.probe(extra);
      }
    } else if (startHtml && this.run.isTimedOut()) {
      this.timedOut = true;
    }
  }

  /** Fills fullText for a Note Tweet or X Article from its page. */
  private async completeLongform(target: LongformTarget): Promise<void> {
    if (target.isArticle) {
      const html = await this.loadPage(target.id, target.author);
      const full = extractArticleFullText(html, target.articleTitle, target.articlePreview);
      if (full) target.fullText = full;
      else this.uncompletedLongform += 1;
      return;
    }
    if (!target.isNote) return;
    const html = await this.loadPage(target.id, target.author);
    const full = extractNoteFullText(html, target.text);
    if (full && full.length > target.text.length) {
      target.fullText = full;
      const seen = new Set(target.links.map((l) => l.tco));
      for (const link of linksFromHtml(html)) {
        if (!seen.has(link.tco)) target.links.push(link);
      }
    } else {
      this.uncompletedLongform += 1;
    }
  }

  async completeThreadLongform(): Promise<void> {
    for (const p of this.posts) {
      if (this.run.isTimedOut()) {
        this.timedOut = true;
        break;
      }
      await this.completeLongform(p);
    }
  }

  sortOldestFirst(): void {
    this.posts.sort((a, b) => compareSnowflake(a.id, b.id));
    this.replies.sort((a, b) => compareSnowflake(a.id, b.id));
  }

  /**
   * Fetches every post the thread quotes, then what those quote, and so on;
   * returns them in discovery order, minus posts that are in the thread.
   */
  async followQuotes(): Promise<FetchedQuotedPost[]> {
    const { run } = this;
    const postIds = new Set(this.posts.map((p) => p.id));
    const quoteInfo = new Map<string, { q: InternalQuoted; quoteOf: string }>();
    for (const p of this.posts) {
      for (const q of p.quotes) {
        quoteInfo.set(q.id, { q, quoteOf: p.id });
      }
    }
    const order = [...quoteInfo.keys()];
    const doneQuotes = new Set<string>();
    for (let i = 0; i < order.length; i++) {
      if (run.isTimedOut()) {
        this.timedOut = true;
        break;
      }
      const qid = order[i];
      if (doneQuotes.has(qid)) continue;
      doneQuotes.add(qid);
      const j = await this.syndication(qid);
      if (isSyndicationTweet(j)) {
        const entry = quoteInfo.get(qid);
        if (entry) {
          refreshQuoted(entry.q, j);
          // Upgrade over muse-tan: complete quoted note tweets and X Articles too
          if ((entry.q.isNote || entry.q.isArticle) && !run.isTimedOut()) {
            await this.completeLongform(entry.q);
          }
        }
        const qt = j.quoted_tweet;
        if (qt?.id_str) {
          const nid = String(qt.id_str);
          if (!quoteInfo.has(nid)) {
            quoteInfo.set(nid, { q: quotedFromJson(qt), quoteOf: qid });
            order.push(nid);
          }
        }
      }
    }

    const shapedQuoted: FetchedQuotedPost[] = [];
    for (const qid of order) {
      if (postIds.has(qid) || shapedQuoted.some((c) => c.id === qid)) continue;
      const entry = quoteInfo.get(qid);
      if (!entry) continue;
      shapedQuoted.push(shapeQuoted(entry.q, entry.quoteOf));
    }
    return shapedQuoted;
  }
}

export async function fetchThread(
  run: XFetchRun,
  startId: string,
  authorHint: string | null
): Promise<XThreadResult> {
  const { options } = run;
  const walk = new ThreadWalk(run);

  // Feature 1, up: walk to root
  const failure = await walk.walkUp(startId);
  if (failure) {
    if (options.allowFxTwitterFallback === true) {
      const fb = await fetchViaFxTwitter(run, startId, authorHint);
      if (fb) return fb;
    }
    throw new Error(`Start post ${startId} unavailable via syndication (${JSON.stringify(failure.startUnavailable)})`);
  }
  if (walk.posts.length === 0) {
    throw new Error(`Start post ${startId} could not be fetched`);
  }

  // Anchor primary posts on startId's author chain; keep other-author parent context in ancestors
  walk.anchorOn(startId);

  const startPost =
    walk.posts.find((p) => p.id === startId) || walk.ancestors.find((p) => p.id === startId) || null;
  const startHtml = startPost ? await walk.loadPage(startId, startPost.author) : '';
  const startPageOk = Boolean(startHtml);

  // Feature 1, down: extend primary author self-reply chain
  await walk.extendSelfReplies();
  // Feature 2: visible replies on start page
  await walk.collectVisibleReplies(startHtml);
  // Feature 4: complete Note Tweets and X Articles
  await walk.completeThreadLongform();
  walk.sortOldestFirst();
  // Feature 3: follow quotes recursively (anchored on primary posts chain)
  const shapedQuoted = await walk.followQuotes();

  const { posts, ancestors, replies } = walk;
  const shapedPosts = posts.map(shapePost);
  const shapedAncestors = ancestors.map(shapePost);
  const shapedReplies = replies.map(shapePost);

  const notes: string[] = [];
  if (walk.timedOut) {
    notes.push(
      `fetch stopped early after reaching total timeout (${run.totalTimeoutMs}ms); some continuations, quotes, or long-form text may be incomplete.`
    );
  }
  if (!startPageOk) {
    notes.push(
      'the start post page could not be fetched, so continuations, replies, and long-form completion may be missing.'
    );
  }
  if (walk.uncompletedLongform > 0) {
    notes.push(`${walk.uncompletedLongform} long-form post(s) could not be completed from their pages.`);
  }
  if (shapedReplies.length > 0) {
    notes.push('the reply list only includes replies exposed without a login.');
  }

  if (options.downloadMedia && options.mediaDir) {
    const mediaNotes = await downloadPostMedia(
      run.ports,
      [...shapedPosts, ...shapedAncestors, ...shapedQuoted],
      options.mediaDir,
      run.deadline
    );
    notes.push(...mediaNotes);
  }

  const digest = renderDigest({
    startId,
    posts: shapedPosts,
    ancestors: shapedAncestors,
    replies: shapedReplies,
    quoted: shapedQuoted,
    notes,
  });

  const externalLinks = extractExternalUrls([
    ...shapedPosts.map((p) => p.text),
    ...shapedQuoted.map((q) => q.text),
    ...shapedReplies.map((r) => r.text),
  ]);

  const chainOk = posts.every((p, idx) => idx === 0 || posts.some((other) => other.id === p.parent));
  const startIncluded = [...posts, ...ancestors, ...replies].some((p) => p.id === startId);

  const canonicalUrl =
    shapedPosts.find((p) => p.id === startId)?.url ||
    shapedPosts[0]?.url ||
    `https://x.com/${authorHint || 'i'}/status/${startId}`;

  return {
    source: 'syndication',
    startId,
    rootId: shapedPosts[0]?.id ?? null,
    author: shapedPosts[0]?.author ?? null,
    canonicalUrl,
    posts: shapedPosts,
    ancestors: shapedAncestors,
    replies: shapedReplies,
    quoted: shapedQuoted,
    externalLinks,
    excluded: walk.excluded,
    notes,
    digest,
    diagnostics: {
      chainOk,
      startIncluded,
      notesCompleted: posts.filter((p) => Boolean(p.fullText)).length,
      tcoRemaining: countTcoLinks(digest),
      startPageOk,
      uncompletedLongform: walk.uncompletedLongform,
      elapsedMs: run.elapsedMs(),
    },
    suggestedDraft: buildSuggestedDraft(shapedPosts, shapedQuoted, shapedReplies, externalLinks),
  };
}
