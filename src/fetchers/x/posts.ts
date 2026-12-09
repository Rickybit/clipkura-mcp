/**
 * Posts as the fetcher tracks them while walking a thread (Internal*), how
 * they are read from syndication JSON, and how they are shaped for the result.
 */
import type { FetchedQuotedPost, FetchedTweetPost, TweetLink, TweetMediaItem } from '../types.js';
import type { SyndicationArticle, SyndicationPostJson, SyndicationTweet } from './syndication.js';

export interface InternalPost {
  id: string;
  author: string;
  authorName?: string;
  createdAt: string | null;
  favoriteCount: number | null;
  text: string;
  isNote: boolean;
  isArticle: boolean;
  articleTitle: string | null;
  articlePreview: string | null;
  fullText: string | null;
  parent: string | null;
  quotes: InternalQuoted[];
  links: TweetLink[];
  media: TweetMediaItem[];
}

export interface InternalQuoted {
  id: string;
  author: string;
  createdAt: string | null;
  favoriteCount: number | null;
  text: string;
  isNote: boolean;
  isArticle: boolean;
  articleTitle: string | null;
  articlePreview: string | null;
  fullText: string | null;
  links: TweetLink[];
  media: TweetMediaItem[];
  quoteOf?: string;
}

/** What long-form completion reads and fills in; posts and quotes both have it. */
export type LongformTarget = Pick<
  InternalPost,
  'id' | 'author' | 'text' | 'isNote' | 'isArticle' | 'articleTitle' | 'articlePreview' | 'fullText' | 'links'
>;

/** Orders post IDs (snowflakes) numerically without BigInt. */
export function compareSnowflake(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function parseSourceDate(createdAt: string | null | undefined): string | null {
  if (!createdAt) return null;
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

export function withMediaSize(rawUrl: string, size: 'small' | 'medium'): string {
  try {
    const u = new URL(rawUrl);
    u.searchParams.set('name', size);
    return u.toString();
  } catch {
    return rawUrl;
  }
}

export function postUrl(author: string, id: string): string {
  return `https://x.com/${author}/status/${id}`;
}

function linksOf(j: SyndicationPostJson | null | undefined): TweetLink[] {
  const out: TweetLink[] = [];
  const entities: NonNullable<SyndicationPostJson['entities']> = j?.entities ?? {};
  const combined = [
    ...(Array.isArray(entities.urls) ? entities.urls : []),
    ...(Array.isArray(entities.media) ? entities.media : []),
  ];
  for (const e of combined) {
    if (!e || typeof e !== 'object') continue;
    const expanded = e.expanded_url || e.media_url_https;
    if (e.url && expanded) {
      out.push({ tco: String(e.url), url: String(expanded) });
    }
  }
  return out;
}

function photosOf(j: SyndicationPostJson | null | undefined): TweetMediaItem[] {
  const out: TweetMediaItem[] = [];
  const mediaDetails = j?.mediaDetails;
  const details = Array.isArray(mediaDetails) ? mediaDetails : [];
  for (const m of details) {
    if (!m || typeof m !== 'object' || m.type !== 'photo') continue;
    const url = m.media_url_https;
    if (!url) continue;
    const urlStr = String(url);
    out.push({
      type: 'photo',
      url: urlStr,
      mediumUrl: withMediaSize(urlStr, 'medium'),
      width: typeof m.original_info?.width === 'number' ? m.original_info.width : undefined,
      height: typeof m.original_info?.height === 'number' ? m.original_info.height : undefined,
    });
  }
  return out;
}

/** Replaces t.co short links in text with their targets, longest first. */
export function expandLinks(text: string, links: TweetLink[]): string {
  let out = text;
  const sorted = [...links].sort((a, b) => b.tco.length - a.tco.length);
  for (const link of sorted) {
    if (out.includes(link.tco)) {
      out = out.split(link.tco).join(link.url);
    }
  }
  return out;
}

function hasArticle(article: SyndicationArticle): boolean {
  return Boolean(article && Object.keys(article).length > 0);
}

/**
 * A quoted post as embedded in its quoting post's JSON (text may be
 * truncated). Callers check quoted.id_str first.
 */
export function quotedFromJson(quoted: SyndicationPostJson): InternalQuoted {
  const qArticle: SyndicationArticle = quoted.article ?? {};
  return {
    id: String(quoted.id_str),
    author: quoted.user?.screen_name || '?',
    createdAt: quoted.created_at ?? null,
    favoriteCount: typeof quoted.favorite_count === 'number' ? quoted.favorite_count : null,
    text: quoted.text || '',
    isNote: 'note_tweet' in quoted,
    isArticle: hasArticle(qArticle),
    articleTitle: qArticle.title ?? null,
    articlePreview: qArticle.preview_text ?? null,
    fullText: null,
    links: linksOf(quoted),
    media: photosOf(quoted),
  };
}

export function toInternalPost(j: SyndicationTweet): InternalPost {
  const quoted = j?.quoted_tweet;
  const quotes: InternalQuoted[] = [];
  if (quoted?.id_str) {
    quotes.push(quotedFromJson(quoted));
  }
  const article: SyndicationArticle = j?.article ?? {};
  return {
    id: String(j.id_str),
    author: j.user?.screen_name || '?',
    authorName: j.user?.name || undefined,
    createdAt: j.created_at ?? null,
    favoriteCount: typeof j.favorite_count === 'number' ? j.favorite_count : null,
    text: j.text || '',
    isNote: 'note_tweet' in j,
    isArticle: hasArticle(article),
    articleTitle: article.title ?? null,
    articlePreview: article.preview_text ?? null,
    fullText: null,
    parent: j.in_reply_to_status_id_str || null,
    quotes,
    links: linksOf(j),
    media: photosOf(j),
  };
}

/** Overwrites a quote with what its own syndication fetch returned. */
export function refreshQuoted(q: InternalQuoted, j: SyndicationTweet): void {
  const qArticle: SyndicationArticle = j.article ?? {};
  q.author = j.user?.screen_name || q.author;
  q.createdAt = j.created_at ?? q.createdAt;
  q.text = j.text || q.text;
  q.links = linksOf(j);
  q.media = photosOf(j);
  q.isNote = 'note_tweet' in j;
  q.isArticle = hasArticle(qArticle);
  q.articleTitle = qArticle.title ?? q.articleTitle;
  q.articlePreview = qArticle.preview_text ?? q.articlePreview;
  if (typeof j.favorite_count === 'number') {
    q.favoriteCount = j.favorite_count;
  }
}

export function shapePost(p: InternalPost): FetchedTweetPost {
  return {
    id: p.id,
    author: p.author,
    authorName: p.authorName,
    createdAt: p.createdAt,
    sourceDate: parseSourceDate(p.createdAt),
    favoriteCount: p.favoriteCount,
    text: expandLinks(p.fullText || p.text, p.links),
    isNote: p.isNote,
    isArticle: p.isArticle,
    articleTitle: p.articleTitle,
    noteCompleted: Boolean(p.fullText),
    parent: p.parent,
    url: postUrl(p.author, p.id),
    media: p.media,
  };
}

export function shapeQuoted(q: InternalQuoted, quoteOf: string): FetchedQuotedPost {
  return {
    id: q.id,
    author: q.author,
    createdAt: q.createdAt,
    favoriteCount: q.favoriteCount,
    text: expandLinks(q.fullText || q.text, q.links),
    isNote: q.isNote,
    isArticle: q.isArticle,
    articleTitle: q.articleTitle,
    quoteOf,
    url: postUrl(q.author, q.id),
    media: q.media,
  };
}

/**
 * Splits the posts found walking up from startId: the start author's own
 * chain up to where another author takes over is the thread (posts); the
 * rest is the conversation it replies to (ancestors). Both sorted oldest first.
 */
export function partitionUpwalkChain<T extends { id: string; author: string; parent: string | null }>(
  walked: T[],
  startId: string
): { posts: T[]; ancestors: T[] } {
  const sorted = [...walked].sort((a, b) => compareSnowflake(a.id, b.id));
  const byId = new Map(sorted.map((p) => [p.id, p]));
  const startPost = byId.get(startId);
  if (!startPost) {
    const rootAuthor = sorted[0]?.author;
    return {
      posts: sorted.filter((p) => p.author === rootAuthor),
      ancestors: sorted.filter((p) => p.author !== rootAuthor),
    };
  }
  const primaryAuthor = startPost.author;
  const primaryIds = new Set<string>();
  let cur: T | undefined = startPost;
  while (cur && cur.author === primaryAuthor && !primaryIds.has(cur.id)) {
    primaryIds.add(cur.id);
    cur = cur.parent ? byId.get(cur.parent) : undefined;
  }
  return {
    posts: sorted.filter((p) => primaryIds.has(p.id)),
    ancestors: sorted.filter((p) => !primaryIds.has(p.id)),
  };
}
