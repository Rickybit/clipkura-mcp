/**
 * The api.fxtwitter.com route (opt-in, ALLOW_FXTWITTER_FALLBACK). fxtwitter is
 * a third-party service that reads X for you; it returns photos, long text,
 * articles, quotes and, with /2/thread, the author's whole self-thread. It
 * sees which post was asked for, which is why it is off unless allowed.
 */
import { decodeBufferText } from '../ssrf.js';
import type { FetchedQuotedPost, FetchedTweetPost, TweetMediaItem, XThreadResult } from '../types.js';
import { DEFAULT_FETCH_MAX_BYTES, REQUEST_TIMEOUT_MS, USER_AGENT } from './constants.js';
import { compareSnowflake, parseSourceDate, photoItem, postUrl } from './posts.js';
import { buildResult } from './result.js';
import type { XFetchRun } from './run.js';
import { videoItem } from './videos.js';

const FX_BASE = 'https://api.fxtwitter.com';

interface FxPhoto {
  url?: unknown;
  width?: number;
  height?: number;
}

interface FxVideo {
  thumbnail_url?: unknown;
  /** Seconds. */
  duration?: unknown;
  width?: number;
  height?: number;
  /** v1 has both, v2 only formats. */
  formats?: unknown;
  variants?: unknown;
}

interface FxArticle {
  title?: string;
  content?: { blocks?: Array<{ text?: unknown } | null> };
}

/** A post as fxtwitter's v2 (status, thread) and v1 (tweet) answers give it. */
interface FxStatus {
  id?: string | number;
  author?: { screen_name?: string; name?: string };
  created_at?: string;
  likes?: number;
  text?: string;
  is_note_tweet?: unknown;
  article?: FxArticle | null;
  media?: { photos?: FxPhoto[]; videos?: FxVideo[] } | null;
  quote?: FxStatus | null;
  /** v2 */
  replying_to?: { status?: string | null } | null;
  /** v1 */
  replying_to_status?: string | null;
}

export class FxTwitterError extends Error {}

function mediaOf(s: FxStatus): TweetMediaItem[] {
  const photos = (s.media?.photos || []).filter((p) => p?.url).map((p) => photoItem(String(p.url), p.width, p.height));
  const videos = (s.media?.videos || []).map((v) =>
    videoItem({ poster: v?.thumbnail_url, variants: v?.formats ?? v?.variants, seconds: v?.duration, width: v?.width, height: v?.height })
  );
  return [...photos, ...videos.filter((v) => v !== null)];
}

function textOf(s: FxStatus): { text: string; articleTitle: string | null; articleComplete: boolean } {
  const articleTitle = s.article?.title || null;
  const blocks = s.article?.content?.blocks;
  if (s.article && Array.isArray(blocks)) {
    const body = blocks.map((b) => (b?.text ? String(b.text) : '')).filter(Boolean);
    return {
      text: [articleTitle ? `# ${articleTitle}` : '', ...body].filter(Boolean).join('\n\n'),
      articleTitle,
      articleComplete: true,
    };
  }
  return { text: s.text || '', articleTitle, articleComplete: false };
}

function toPost(s: FxStatus, authorHint: string | null): FetchedTweetPost {
  const author = s.author?.screen_name || authorHint || '?';
  const id = String(s.id);
  const { text, articleTitle, articleComplete } = textOf(s);
  const isArticle = Boolean(s.article);
  const isNote = Boolean(s.is_note_tweet);
  return {
    id,
    author,
    authorName: s.author?.name,
    createdAt: s.created_at || null,
    sourceDate: parseSourceDate(s.created_at),
    favoriteCount: typeof s.likes === 'number' ? s.likes : null,
    text,
    isNote,
    isArticle,
    articleTitle,
    // fxtwitter gives a long post's whole text; an article only with its blocks.
    noteCompleted: isArticle ? articleComplete : isNote,
    parent: s.replying_to?.status || s.replying_to_status || null,
    url: postUrl(author, id),
    media: mediaOf(s),
  };
}

function toQuoted(q: FxStatus, quoteOf: string): FetchedQuotedPost {
  const p = toPost(q, null);
  return {
    id: p.id,
    author: p.author,
    createdAt: p.createdAt,
    favoriteCount: p.favoriteCount,
    text: p.text,
    isNote: p.isNote,
    isArticle: p.isArticle,
    articleTitle: p.articleTitle,
    quoteOf,
    url: p.url,
    media: p.media,
  };
}

async function getJson(run: XFetchRun, url: string): Promise<unknown> {
  if (run.isTimedOut()) throw new FxTwitterError('the fetch ran out of time');
  let res;
  try {
    res = await run.ports.http(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
      timeoutMs: run.budgetMs(REQUEST_TIMEOUT_MS),
      maxBytes: DEFAULT_FETCH_MAX_BYTES,
    });
  } catch (err) {
    throw new FxTwitterError(`request failed (${err instanceof Error ? err.message : String(err)})`);
  }
  if (!res.ok) throw new FxTwitterError(`HTTP ${res.status}`);
  try {
    return JSON.parse(decodeBufferText(res.buffer, res.headers.get('content-type') || ''));
  } catch {
    throw new FxTwitterError('the answer was not JSON');
  }
}

/**
 * v2: /2/thread/<id> (the author's self-thread) or /2/status/<id>. A post in
 * the thread that fxtwitter cannot show comes as a tombstone without an id,
 * and the thread it gives stops there: `unavailable` counts them.
 */
async function readV2(
  run: XFetchRun,
  postId: string,
  mode: 'thread' | 'post'
): Promise<{ statuses: FxStatus[]; unavailable: number }> {
  const data = (await getJson(run, `${FX_BASE}/2/${mode === 'thread' ? 'thread' : 'status'}/${postId}`)) as {
    status?: FxStatus | null;
    thread?: Array<(FxStatus & { type?: string }) | null> | null;
  } | null;
  const thread = data?.thread ?? [];
  const statuses = [...thread, data?.status].filter((s): s is FxStatus => Boolean(s?.id));
  if (!statuses.some((s) => String(s.id) === postId)) throw new FxTwitterError(`post ${postId} not in the answer`);
  const unavailable = thread.filter((s) => s && !s.id && s.type === 'tombstone').length;
  return { statuses, unavailable };
}

/** v1: /<user>/status/<id>, the one post. */
async function readV1(run: XFetchRun, postId: string, authorHint: string | null): Promise<FxStatus[]> {
  const data = (await getJson(run, `${FX_BASE}/${encodeURIComponent(authorHint || 'i')}/status/${postId}`)) as {
    tweet?: FxStatus | null;
  } | null;
  if (!data?.tweet?.id) throw new FxTwitterError(`post ${postId} not in the answer`);
  return [data.tweet];
}

/** The post or its self-thread via fxtwitter; throws FxTwitterError when neither API version answers. */
export async function fetchViaFxTwitter(
  run: XFetchRun,
  postId: string,
  authorHint: string | null,
  mode: 'thread' | 'post'
): Promise<XThreadResult> {
  const notes: string[] = [];
  let statuses: FxStatus[];
  let chainOk = true;
  try {
    const v2 = await readV2(run, postId, mode);
    statuses = v2.statuses;
    if (v2.unavailable > 0) {
      chainOk = false;
      notes.push(
        `fxtwitter could not show ${v2.unavailable} post(s) of the thread (deleted, protected or otherwise unavailable); the thread may go on past them.`
      );
    }
  } catch (v2Error) {
    try {
      statuses = await readV1(run, postId, authorHint);
    } catch (v1Error) {
      const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
      throw new FxTwitterError(`${why(v2Error)}; v1: ${why(v1Error)}`);
    }
    if (mode === 'thread') {
      chainOk = false;
      notes.push('fxtwitter returned the one post only, without the rest of the thread.');
    }
  }

  const byId = new Map<string, FxStatus>();
  for (const s of statuses) byId.set(String(s.id), s);
  const ordered = [...byId.values()].sort((a, b) => compareSnowflake(String(a.id), String(b.id)));
  const posts = ordered.map((s) => toPost(s, authorHint));
  const quoted = ordered.flatMap((s) => (s.quote?.id ? [toQuoted(s.quote, String(s.id))] : []));
  notes.push('read via api.fxtwitter.com (a third-party service, which sees which post was asked for).');

  return buildResult(run, { source: 'fxtwitter', startId: postId, posts, quoted, notes, chainOk });
}
