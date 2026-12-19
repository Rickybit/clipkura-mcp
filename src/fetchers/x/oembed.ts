/**
 * X's official oEmbed (publish.x.com/oembed), the route that needs nothing:
 * no key, no account, no third party. It gives the text of one post, its
 * author and date, and nothing else: no photos, no thread, no quoted post,
 * and long posts cut short. Its t.co links are resolved one hop each (only
 * the Location header is read), so saved items keep the real URLs.
 */
import { decodeHtmlEntities } from '../../core/html.js';
import { decodeBufferText } from '../ssrf.js';
import type { FetchedTweetPost, TweetLink, XThreadResult } from '../types.js';
import { CLIENT_USER_AGENT, MAX_SHORT_LINKS, REQUEST_TIMEOUT_MS } from './constants.js';
import { expandLinks, postUrl } from './posts.js';
import { buildResult } from './result.js';
import type { XFetchRun } from './run.js';

const OEMBED_URL = 'https://publish.x.com/oembed';
const SHORT_LINK = /^https:\/\/t\.co\/\w+$/;
const PHOTO_LINK = /^(?:https?:\/\/)?pic\.(?:twitter|x)\.com\//i;
const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

export class OembedError extends Error {}

interface OembedAnswer {
  url?: string;
  author_name?: string;
  author_url?: string;
  html?: string;
}

/** "December 17, 2026" as 2026-12-17 (the embed shows the day only, in English with lang=en). */
export function parseEmbedDate(text: string): string | null {
  const m = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[1].toLowerCase());
  if (month < 0) return null;
  return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''));
}

/**
 * The post text from the embed's <p>: anchors become their visible text
 * (t.co links stay short for now), photo links are dropped and counted.
 */
export function parseEmbedHtml(html: string): {
  text: string;
  shortLinks: string[];
  photos: number;
  handle: string | null;
  date: string | null;
} {
  const para = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(html)?.[1] ?? '';
  const shortLinks: string[] = [];
  let photos = 0;
  const withAnchors = para.replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, (_all, inner: string, offset: number) => {
    const shown = stripTags(inner).trim();
    if (PHOTO_LINK.test(shown)) {
      photos += 1;
      return '';
    }
    if (SHORT_LINK.test(shown) && !shortLinks.includes(shown)) shortLinks.push(shown);
    // The embed drops the line break before a link at the end of a post ("back.<a>"): keep the link apart from the text.
    const glued = /^https?:\/\//i.test(shown) && offset > 0 && !/(?:\s|<br\s*\/?>)$/i.test(para.slice(0, offset));
    return glued ? ` ${shown}` : shown;
  });
  const text = stripTags(withAnchors).replace(/[ \t]+\n/g, '\n').trim();

  const tail = html.slice(html.toLowerCase().lastIndexOf('</p>') + 4);
  const handle = /\(@(\w{1,15})\)/.exec(stripTags(tail))?.[1] ?? null;
  const anchors = [...tail.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)];
  const date = anchors.length > 0 ? parseEmbedDate(stripTags(anchors[anchors.length - 1][1])) : null;
  return { text, shortLinks, photos, handle, date };
}

/** Where a t.co link points: one request, redirect not followed; null when it cannot be told. */
async function resolveShortLink(run: XFetchRun, shortUrl: string): Promise<string | null> {
  if (run.isTimedOut()) return null;
  try {
    const res = await run.ports.http(shortUrl, {
      headers: { 'user-agent': CLIENT_USER_AGENT },
      timeoutMs: run.budgetMs(REQUEST_TIMEOUT_MS),
      maxBytes: 64 * 1024,
      stopAtRedirect: true,
    });
    const location = res.headers.get('location');
    if (location) return new URL(location, shortUrl).toString();
    // A browser-style answer carries the target in a meta refresh instead.
    const body = decodeBufferText(res.buffer, res.headers.get('content-type') || '');
    const refresh = /http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=([^"'>\s]+)/i.exec(body)?.[1];
    return refresh ? decodeHtmlEntities(refresh) : null;
  } catch {
    return null;
  }
}

/** One post via oEmbed; throws OembedError when X does not embed it (deleted, protected, ...). */
export async function fetchViaOembed(
  run: XFetchRun,
  postId: string,
  authorHint: string | null,
  mode: 'thread' | 'post'
): Promise<XThreadResult> {
  if (run.isTimedOut()) throw new OembedError('the fetch ran out of time');
  const target = postUrl(authorHint || 'i', postId);
  const url = new URL(OEMBED_URL);
  url.searchParams.set('url', target);
  url.searchParams.set('omit_script', '1');
  url.searchParams.set('dnt', 'true');
  url.searchParams.set('lang', 'en');

  let answer: OembedAnswer | null = null;
  try {
    const res = await run.ports.http(url.toString(), {
      headers: { 'user-agent': CLIENT_USER_AGENT, accept: 'application/json' },
      timeoutMs: run.budgetMs(REQUEST_TIMEOUT_MS),
      maxBytes: 1024 * 1024,
    });
    if (!res.ok) throw new OembedError(`HTTP ${res.status}`);
    answer = JSON.parse(decodeBufferText(res.buffer, res.headers.get('content-type') || '')) as OembedAnswer;
  } catch (err) {
    if (err instanceof OembedError) throw err;
    throw new OembedError(`request failed (${err instanceof Error ? err.message : String(err)})`);
  }
  if (!answer?.html) throw new OembedError('the answer had no post');

  const parsed = parseEmbedHtml(answer.html);
  const links: TweetLink[] = [];
  for (const short of parsed.shortLinks.slice(0, MAX_SHORT_LINKS)) {
    const resolved = await resolveShortLink(run, short);
    if (resolved) links.push({ tco: short, url: resolved });
  }

  const authorFromUrl = /^https:\/\/(?:x|twitter)\.com\/(\w{1,15})\/?$/i.exec(answer.author_url ?? '')?.[1] ?? null;
  const author = parsed.handle || authorFromUrl || authorHint || '?';
  const text = expandLinks(parsed.text, links);
  // A long post is cut with an ellipsis; an article shows as a link to it.
  const isArticle = links.some((l) => /^https:\/\/(?:x|twitter)\.com\/i\/article\//i.test(l.url));
  const isNote = !isArticle && /…$/.test(parsed.text);

  const post: FetchedTweetPost = {
    id: postId,
    author,
    authorName: answer.author_name || undefined,
    createdAt: parsed.date,
    sourceDate: parsed.date,
    favoriteCount: null,
    text,
    isNote,
    isArticle,
    articleTitle: null,
    noteCompleted: false,
    parent: null,
    url: postUrl(author, postId),
    media: [],
  };

  const notes = [
    'read via X oEmbed (text only): photos, the rest of the thread and quoted posts are not included. Turn on fxtwitter or set an X API token to get them.',
  ];
  if (parsed.photos > 0) notes.push(`the post has ${parsed.photos} photo(s), which oEmbed does not include.`);
  if (isNote) notes.push('the post is long and oEmbed cut it short.');
  if (isArticle) notes.push('the post is an X article; oEmbed gives only the link to it.');
  if (parsed.shortLinks.length > links.length) {
    notes.push(`${parsed.shortLinks.length - links.length} t.co link(s) could not be resolved.`);
  }

  // In thread mode the rest of the thread is unknown here, so it is not called complete.
  return buildResult(run, {
    source: 'oembed',
    startId: postId,
    posts: [post],
    notes,
    chainOk: mode === 'post',
    photosLeftOut: parsed.photos,
  });
}
