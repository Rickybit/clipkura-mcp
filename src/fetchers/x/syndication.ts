/**
 * cdn.syndication.twimg.com: the JSON X serves for embedded posts, one post
 * per request. The types describe the fields this fetcher reads; the JSON is
 * not validated beyond the checks in fetchSyndication.
 */
import { decodeBufferText } from '../ssrf.js';
import { DEFAULT_FETCH_MAX_BYTES, USER_AGENT } from './constants.js';
import type { HttpPort } from './ports.js';

export interface SyndicationEntity {
  url?: string;
  expanded_url?: string;
  media_url_https?: string;
}

export interface SyndicationMediaDetail {
  type?: string;
  media_url_https?: string;
  original_info?: { width?: number; height?: number };
}

export interface SyndicationArticle {
  title?: string;
  preview_text?: string;
}

/** A post as embedded in another one (quoted_tweet). */
export interface SyndicationQuotedTweet {
  id_str?: string;
  text?: string;
  created_at?: string;
  favorite_count?: number;
  note_tweet?: unknown;
  article?: SyndicationArticle;
  user?: { screen_name?: string; name?: string };
  entities?: { urls?: SyndicationEntity[]; media?: SyndicationEntity[] };
  mediaDetails?: SyndicationMediaDetail[];
}

export interface SyndicationTweet extends SyndicationQuotedTweet {
  id_str: string;
  __typename?: string;
  in_reply_to_status_id_str?: string;
  quoted_tweet?: SyndicationQuotedTweet;
}

/** Any post-shaped JSON: a full post or the quoted copy inside one. */
export type SyndicationPostJson = SyndicationQuotedTweet;

export interface SyndicationError {
  __status: number | 'empty' | 'tombstone';
  tombstoneText?: string;
}

export type SyndicationResult = SyndicationTweet | SyndicationError | null;

/** True when fetchSyndication returned a post (not null or an error marker). */
export function isSyndicationTweet(result: SyndicationResult): result is SyndicationTweet {
  return !(!result || '__status' in result);
}

interface SyndicationPayload {
  __typename?: string;
  id_str?: unknown;
  tombstone?: { text?: { text?: string } };
}

function computeSyndicationToken(postId: string): string {
  const num = Number(postId);
  if (!Number.isFinite(num) || num <= 0) return '0';
  return ((num / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '') || '0';
}

/** Fetches one post: tries the computed token, then token=0. */
export async function fetchSyndication(
  http: HttpPort,
  postId: string,
  timeoutMs: number
): Promise<SyndicationResult> {
  const tokens = [computeSyndicationToken(postId), '0'];
  const uniqueTokens = [...new Set(tokens)];
  let lastResult: SyndicationResult = null;

  for (const token of uniqueTokens) {
    const url = `https://cdn.syndication.twimg.com/tweet-result?id=${postId}&lang=en&token=${encodeURIComponent(token)}`;
    try {
      const res = await http(url, {
        headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
        timeoutMs: Math.max(1, timeoutMs),
        maxBytes: DEFAULT_FETCH_MAX_BYTES,
      });
      if (!res.ok) {
        lastResult = { __status: res.status };
        continue;
      }
      const text = decodeBufferText(res.buffer, res.headers.get('content-type') || '');
      if (text.length <= 2) {
        lastResult = { __status: 'empty' };
        continue;
      }
      const data = JSON.parse(text) as SyndicationPayload | null;
      if (data && data.__typename === 'TweetTombstone') {
        return {
          __status: 'tombstone',
          tombstoneText: data.tombstone?.text?.text,
        };
      }
      if (!data || typeof data.id_str !== 'string' || !/^\d+$/.test(data.id_str)) {
        lastResult = null;
        continue;
      }
      return data as SyndicationTweet;
    } catch {
      lastResult = null;
    }
  }
  return lastResult;
}
