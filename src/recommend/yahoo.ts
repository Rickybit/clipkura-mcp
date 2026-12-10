/**
 * Search X posts through Yahoo! リアルタイム検索, without a login or API key.
 *
 * This is the JSON endpoint the search page itself calls; it is not a public,
 * documented API and may change without notice. It returns at most 40 posts a
 * request, by newest or by "話題順" (popular, roughly the last 24 hours), and
 * accepts `since`/`until` in Unix seconds and `ID:<screen name>` (joinable
 * with OR) to search accounts. Counts are likes, reposts, quotes and replies;
 * there are no bookmark counts. Every request goes through safeFetch.
 */
import { safeFetch, type SafeFetchOptions, type SafeFetchResponse } from '../fetchers/ssrf.js';

export const YAHOO_REALTIME_ENDPOINT = 'https://search.yahoo.co.jp/realtime/api/v1/pagination';
/** The most posts one request returns (more is rejected). */
export const YAHOO_MAX_RESULTS = 40;
/** Accounts joined into one `ID:a OR ID:b` query (tested with 20). */
export const ACCOUNTS_PER_QUERY = 15;

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_TEXT_CHARS = 2000;
const SCREEN_NAME_RE = /^[A-Za-z0-9_]{1,15}$/;
const POST_ID_RE = /^\d{5,25}$/;

/** One post as the recommender sees it. */
export interface XPostCandidate {
  postId: string;
  url: string;
  author: string;
  authorName: string | null;
  text: string;
  quotedText: string | null;
  postedAt: string;
  likes: number;
  reposts: number;
  quotes: number;
  replies: number;
  mediaCount: number;
  isReply: boolean;
}

export interface YahooSearchOptions {
  sort: 'popular' | 'recent';
  /** Unix seconds. */
  since?: number;
  until?: number;
}

export type YahooHttp = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResponse>;
export type YahooSearchFn = (query: string, options: YahooSearchOptions) => Promise<XPostCandidate[]>;

export class YahooSearchError extends Error {}

export function buildYahooSearchUrl(query: string, options: YahooSearchOptions): string {
  const params = new URLSearchParams({ p: query, results: String(YAHOO_MAX_RESULTS) });
  if (options.sort === 'popular') params.set('md', 'h');
  if (options.since !== undefined) params.set('since', String(Math.floor(options.since)));
  if (options.until !== undefined) params.set('until', String(Math.floor(options.until)));
  return `${YAHOO_REALTIME_ENDPOINT}?${params.toString()}`;
}

/** `ID:a OR ID:b ...` for valid screen names; null when none is valid. */
export function buildAccountQuery(handles: string[]): string | null {
  const valid = handles.map((h) => h.replace(/^@/, '').trim()).filter((h) => SCREEN_NAME_RE.test(h));
  return valid.length > 0 ? valid.map((h) => `ID:${h}`).join(' OR ') : null;
}

export function isValidScreenName(handle: string): boolean {
  return SCREEN_NAME_RE.test(handle.replace(/^@/, ''));
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * The post text as written: Yahoo marks the matched words with tab-delimited
 * START/END, and t.co links are expanded where Yahoo gives the target (links
 * to the post's own photos and videos are dropped).
 */
export function cleanYahooText(raw: unknown, urls: unknown, media: unknown): string {
  let text = str(raw).replace(/\tSTART\t|\tEND\t/g, '');
  if (Array.isArray(urls)) {
    for (const u of urls as Array<Record<string, unknown>>) {
      const short = str(u?.url);
      const expanded = str(u?.expandedUrl);
      if (short && /^https?:\/\//.test(expanded)) text = text.split(short).join(expanded);
    }
  }
  if (Array.isArray(media)) {
    for (const m of media as Array<Record<string, unknown>>) {
      const short = str((m?.item as Record<string, unknown> | undefined)?.url);
      if (short) text = text.split(short).join('');
    }
  }
  return text
    .replace(/\t/g, ' ')
    .replace(/[ 　]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT_CHARS);
}

/** Turns one entry of the response into a candidate; null when it lacks an id, author or date. */
export function parseYahooEntry(entry: unknown): XPostCandidate | null {
  if (!entry || typeof entry !== 'object') return null;
  const e = entry as Record<string, unknown>;
  const postId = str(e.id);
  const author = str(e.screenName);
  const createdAt = num(e.createdAt);
  if (!POST_ID_RE.test(postId) || !SCREEN_NAME_RE.test(author) || createdAt === 0) return null;

  let quotedText: string | null = null;
  const q = e.quotedTweet as Record<string, unknown> | undefined;
  if (q && typeof q === 'object') {
    const qAuthor = str(q.screenName);
    const qText = cleanYahooText(q.displayTextBody ?? q.displayText, q.urls, q.media);
    if (qText) quotedText = `${SCREEN_NAME_RE.test(qAuthor) ? `@${qAuthor}: ` : ''}${qText}`.slice(0, MAX_TEXT_CHARS);
  }

  return {
    postId,
    url: `https://x.com/${author}/status/${postId}`,
    author,
    authorName: str(e.name).trim().slice(0, 100) || null,
    text: cleanYahooText(e.displayTextBody ?? e.displayText, e.urls, e.media),
    quotedText,
    postedAt: new Date(createdAt * 1000).toISOString(),
    likes: num(e.likesCount),
    reposts: num(e.rtCount),
    quotes: num(e.qtCount),
    replies: num(e.replyCount),
    mediaCount: Array.isArray(e.media) ? e.media.length : 0,
    isReply: str(e.inReplyTo).trim() !== '',
  };
}

export function parseYahooResponse(body: unknown): XPostCandidate[] {
  const entries = (body as { timeline?: { entry?: unknown } } | null)?.timeline?.entry;
  if (!Array.isArray(entries)) throw new YahooSearchError('unexpected response (no timeline.entry)');
  const out: XPostCandidate[] = [];
  for (const entry of entries) {
    const parsed = parseYahooEntry(entry);
    if (parsed) out.push(parsed);
  }
  return out;
}

export function createYahooSearch(http: YahooHttp = safeFetch): YahooSearchFn {
  return async (query, options) => {
    const url = buildYahooSearchUrl(query, options);
    const res = await http(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json', 'accept-language': 'ja,en;q=0.8' },
      timeoutMs: 20_000,
      maxRedirects: 2,
      maxBytes: MAX_RESPONSE_BYTES,
    });
    if (!res.ok) throw new YahooSearchError(`Yahoo! リアルタイム検索 returned HTTP ${res.status}`);
    let body: unknown;
    try {
      body = JSON.parse(res.buffer.toString('utf8'));
    } catch {
      throw new YahooSearchError('Yahoo! リアルタイム検索 did not return JSON');
    }
    return parseYahooResponse(body);
  };
}
