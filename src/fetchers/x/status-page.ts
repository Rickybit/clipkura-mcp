/**
 * x.com/<author>/status/<id> HTML: fetched without a login, it embeds the IDs
 * of visible replies and continuations, and long-form text (see longform.ts).
 */
import { decodeBufferText } from '../ssrf.js';
import { DEFAULT_FETCH_MAX_BYTES, USER_AGENT } from './constants.js';
import type { HttpPort } from './ports.js';
import { compareSnowflake } from './posts.js';

const REST_ID_RE = /\\?"rest_id\\?":\\?"(\d{15,20})\\?"/g;
const CONVERSATION_RE = /conversationthread-(\d{15,20})/g;
const FALLBACK_ID_RE =
  /(?:\/status(?:es)?\/|\\?"(?:id_str|tweet_id|in_reply_to_status_id_str)\\?":\\?")(\d{15,20})(?=["\\/?&#\s]|$)/g;

/** The page's HTML, or '' when it cannot be fetched or is not HTML. */
export async function fetchStatusPageHtml(
  http: HttpPort,
  postId: string,
  author: string,
  timeoutMs: number
): Promise<string> {
  const url = `https://x.com/${author}/status/${postId}`;
  try {
    const res = await http(url, {
      headers: {
        'user-agent': USER_AGENT,
        accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'accept-language': 'en',
      },
      timeoutMs: Math.max(1, timeoutMs),
      maxBytes: DEFAULT_FETCH_MAX_BYTES,
    });
    if (!res.ok) return '';
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct && !ct.includes('html')) return '';
    return decodeBufferText(res.buffer, ct);
  } catch {
    return '';
  }
}

function findMatches(html: string, re: RegExp): string[] {
  const out: string[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    out.push(m[1] ?? m[0]);
  }
  return out;
}

/** Post IDs on the page newer than minId and not yet known, oldest first. */
export function candidatesIn(html: string, known: Set<string>, minId: string): string[] {
  const primary = [...new Set([...findMatches(html, REST_ID_RE), ...findMatches(html, CONVERSATION_RE)])];
  const pool = primary.length > 0 ? primary : [...new Set(findMatches(html, FALLBACK_ID_RE))];
  return pool
    .filter((c) => compareSnowflake(c, minId) > 0 && !known.has(c))
    .sort(compareSnowflake);
}
