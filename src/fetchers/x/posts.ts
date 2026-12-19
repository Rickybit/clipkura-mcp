/**
 * Posts as the X API route collects them (Internal*), how they are shaped for
 * the result, and helpers every route shares.
 */
import type { FetchedQuotedPost, FetchedTweetPost, TweetLink, TweetMediaItem } from '../types.js';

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
  /** The full text of a long post, when the source gave it. */
  fullText: string | null;
  parent: string | null;
  quotes: InternalQuoted[];
  links: TweetLink[];
  media: TweetMediaItem[];
}

export type InternalQuoted = Omit<InternalPost, 'authorName' | 'parent' | 'quotes'>;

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

export function photoItem(url: string, width?: unknown, height?: unknown): TweetMediaItem {
  return {
    type: 'photo',
    url,
    mediumUrl: withMediaSize(url, 'medium'),
    width: typeof width === 'number' ? width : undefined,
    height: typeof height === 'number' ? height : undefined,
  };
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
 * The start author's self-thread through startId: up through own replies to
 * the topmost own post, then every own post that hangs from it through own
 * replies only (side branches of self-replies too), oldest first. A post that
 * answers someone else, and everything under it, is left out.
 */
export function selfThread<T extends { id: string; author: string; parent: string | null }>(
  candidates: T[],
  startId: string
): T[] {
  const byId = new Map(candidates.map((p) => [p.id, p]));
  const start = byId.get(startId);
  if (!start) return [];
  let top: T = start;
  const seen = new Set<string>([start.id]);
  for (let up = start.parent ? byId.get(start.parent) : undefined; up && up.author === start.author && !seen.has(up.id); ) {
    seen.add(up.id);
    top = up;
    up = up.parent ? byId.get(up.parent) : undefined;
  }
  // A reply is always newer than its parent, so one pass from oldest to newest finds the whole tree.
  const inTree = new Set([top.id]);
  const out: T[] = [top];
  const own = [...byId.values()]
    .filter((p) => p.author === start.author && p.id !== top.id)
    .sort((a, b) => compareSnowflake(a.id, b.id));
  for (const p of own) {
    if (p.parent && inTree.has(p.parent)) {
      inTree.add(p.id);
      out.push(p);
    }
  }
  return out;
}
