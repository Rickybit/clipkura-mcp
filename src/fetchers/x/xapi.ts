/**
 * The X API v2 route (pay-per-use, X_API_BEARER_TOKEN). It reads the start
 * post with its author, photos, quotes and the post it replies to; in thread
 * mode it also searches the conversation for the author's own replies, so the
 * whole self-thread comes back. Every post read is billed by X ($0.005 each
 * at the time of writing, the same post once per UTC day).
 *
 * The token travels in the Authorization header only: it is never put in a
 * URL, a note or an error message.
 */
import { decodeBufferText } from '../ssrf.js';
import type { FetchedTweetPost, TweetLink, TweetMediaItem, XThreadResult } from '../types.js';
import { CLIENT_USER_AGENT, DEFAULT_FETCH_MAX_BYTES, REQUEST_TIMEOUT_MS, XAPI_SEARCH_MAX_RESULTS } from './constants.js';
import {
  photoItem,
  selfThread,
  shapePost,
  shapeQuoted,
  type InternalPost,
  type InternalQuoted,
} from './posts.js';
import { buildResult } from './result.js';
import type { XFetchRun } from './run.js';
import { videoItem } from './videos.js';

const API_BASE = 'https://api.x.com/2';

interface ApiUrl {
  url?: string;
  expanded_url?: string;
  unwound_url?: string;
}

interface ApiRef {
  type?: string;
  id?: string;
}

interface ApiLongText {
  text?: string;
  entities?: { urls?: ApiUrl[] };
}

/** A post in either naming: the long-standing one (note_tweet, referenced_tweets) or the newer one. */
interface ApiPost {
  id?: string;
  text?: string;
  author_id?: string;
  created_at?: string;
  conversation_id?: string;
  referenced_tweets?: ApiRef[];
  referenced_posts?: ApiRef[];
  entities?: { urls?: ApiUrl[] };
  attachments?: { media_keys?: string[] };
  public_metrics?: { like_count?: number; reply_count?: number };
  note_tweet?: ApiLongText;
  note_post?: ApiLongText;
  article?: { title?: string; preview_text?: string } | null;
}

interface ApiUser {
  id?: string;
  username?: string;
  name?: string;
}

interface ApiMedia {
  media_key?: string;
  type?: string;
  url?: string;
  width?: number;
  height?: number;
  /** Videos and animated GIFs. */
  preview_image_url?: string;
  duration_ms?: number;
  variants?: Array<{ url?: string; bit_rate?: number; content_type?: string }>;
}

interface ApiProblem {
  title?: string;
  detail?: string;
  message?: string;
  type?: string;
  parameters?: Record<string, unknown>;
}

interface ApiResponse {
  data?: ApiPost | ApiPost[];
  includes?: { users?: ApiUser[]; media?: ApiMedia[]; tweets?: ApiPost[]; posts?: ApiPost[] };
  errors?: ApiProblem[];
  meta?: { next_token?: string; result_count?: number };
  title?: string;
  detail?: string;
}

/**
 * The fields to ask for. X's docs and SDKs use the first set; its OpenAPI
 * file (v2.175) lists renamed ones. The first is tried, and the second once
 * if X rejects a field name.
 */
const NAMINGS = [
  {
    fieldsParam: 'tweet.fields',
    fields: 'created_at,author_id,conversation_id,referenced_tweets,entities,attachments,public_metrics,note_tweet,article',
    expansions: 'author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id',
  },
  {
    fieldsParam: 'post.fields',
    fields: 'created_at,conversation_id,entities,attachments,public_metrics,note_post,article',
    expansions: 'author_id,attachments.media_keys,referenced_posts',
  },
] as const;

export class XApiError extends Error {
  constructor(
    message: string,
    /** The post itself is gone or hidden (not a problem with the token or credits). */
    readonly unavailable = false
  ) {
    super(message);
  }
}

function clip(text: string, max = 200): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}

function problemText(body: ApiResponse | null): string {
  const first = body?.errors?.[0];
  const parts = [body?.title, body?.detail, first?.title, first?.detail ?? first?.message].filter(
    (p): p is string => typeof p === 'string' && p.length > 0
  );
  return clip([...new Set(parts)].join(': '));
}

function describeFailure(status: number, body: ApiResponse | null): string {
  const hint =
    status === 401
      ? 'the bearer token was not accepted'
      : status === 402
        ? 'no credits left'
        : status === 403
          ? 'access denied'
          : status === 429
            ? 'rate limited'
            : `HTTP ${status}`;
  const detail = problemText(body);
  return detail ? `${hint} (${status}: ${detail})` : `${hint} (${status})`;
}

/** A 400 that complains about field or expansion names, so the other naming may work. */
function isFieldNameRejection(status: number, body: ApiResponse | null): boolean {
  if (status !== 400 || !body) return false;
  return /fields|expansions/i.test(JSON.stringify(body.errors ?? []));
}

/** Time (RFC 3339) a post ID was created, from its snowflake; null for pre-2010 IDs. */
export function snowflakeTime(id: string): string | null {
  if (!/^\d{15,20}$/.test(id)) return null;
  const ms = Number(BigInt(id) >> 22n) + 1288834974657;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

class Includes {
  readonly users = new Map<string, ApiUser>();
  readonly media = new Map<string, ApiMedia>();
  readonly posts = new Map<string, ApiPost>();

  add(res: ApiResponse): void {
    for (const u of res.includes?.users ?? []) if (u.id) this.users.set(u.id, u);
    for (const m of res.includes?.media ?? []) if (m.media_key) this.media.set(m.media_key, m);
    for (const p of [...(res.includes?.tweets ?? []), ...(res.includes?.posts ?? [])]) if (p.id) this.posts.set(p.id, p);
  }

  /** The author's handle; with the newer naming author_id may be missing, so a lone user is used. */
  handleOf(p: ApiPost): string {
    const byId = p.author_id ? this.users.get(p.author_id)?.username : undefined;
    if (byId) return byId;
    if (!p.author_id && this.users.size === 1) return [...this.users.values()][0].username || '?';
    return '?';
  }

  nameOf(p: ApiPost): string | undefined {
    return p.author_id ? this.users.get(p.author_id)?.name : undefined;
  }
}

function refsOf(p: ApiPost): ApiRef[] {
  return p.referenced_tweets ?? p.referenced_posts ?? [];
}

function linksOf(urls: ApiUrl[]): TweetLink[] {
  const out: TweetLink[] = [];
  for (const u of urls) {
    const target = u.expanded_url || u.unwound_url;
    if (u.url && target) out.push({ tco: u.url, url: target });
  }
  return out;
}

function mediaOf(p: ApiPost, inc: Includes): TweetMediaItem[] {
  const out: TweetMediaItem[] = [];
  for (const key of p.attachments?.media_keys ?? []) {
    const m = inc.media.get(key);
    if (m?.type === 'photo' && m.url) out.push(photoItem(m.url, m.width, m.height));
    if (m?.type === 'video' || m?.type === 'animated_gif') {
      const seconds = m.duration_ms ? m.duration_ms / 1000 : null;
      const video = videoItem({ poster: m.preview_image_url, variants: m.variants, seconds, width: m.width, height: m.height });
      if (video) out.push(video);
    }
  }
  return out;
}

function toQuoted(p: ApiPost, inc: Includes): InternalQuoted {
  const note = p.note_tweet ?? p.note_post;
  const article = p.article && Object.keys(p.article).length > 0 ? p.article : null;
  const articleText = article ? [article.title, article.preview_text].filter(Boolean).join('\n\n') : '';
  return {
    id: String(p.id),
    author: inc.handleOf(p),
    createdAt: p.created_at ?? null,
    favoriteCount: typeof p.public_metrics?.like_count === 'number' ? p.public_metrics.like_count : null,
    text: articleText || p.text || '',
    isNote: Boolean(note),
    isArticle: Boolean(article),
    articleTitle: article?.title ?? null,
    fullText: note?.text ?? null,
    links: linksOf([...(p.entities?.urls ?? []), ...(note?.entities?.urls ?? [])]),
    media: mediaOf(p, inc),
  };
}

function toInternal(p: ApiPost, inc: Includes): InternalPost {
  const refs = refsOf(p);
  const quotes: InternalQuoted[] = [];
  for (const r of refs) {
    if (r.type !== 'quoted' || !r.id) continue;
    const q = inc.posts.get(r.id);
    if (q) quotes.push(toQuoted(q, inc));
  }
  return {
    ...toQuoted(p, inc),
    authorName: inc.nameOf(p),
    parent: refs.find((r) => r.type === 'replied_to')?.id ?? null,
    quotes,
  };
}

class XApiClient {
  private naming = 0;
  /** Posts X billed for in this run (data plus included posts), for the note. */
  postReads = 0;

  constructor(
    private readonly run: XFetchRun,
    private readonly token: string
  ) {}

  async get(path: string, params: Record<string, string>): Promise<ApiResponse> {
    for (;;) {
      if (this.run.isTimedOut()) throw new XApiError('the fetch ran out of time');
      const n = NAMINGS[this.naming];
      const url = new URL(`${API_BASE}${path}`);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      url.searchParams.set(n.fieldsParam, n.fields);
      url.searchParams.set('expansions', n.expansions);
      url.searchParams.set('media.fields', 'url,width,height,type,preview_image_url,duration_ms,variants');
      url.searchParams.set('user.fields', 'username,name');

      let status: number;
      let body: ApiResponse | null = null;
      try {
        const res = await this.run.ports.http(url.toString(), {
          headers: {
            authorization: `Bearer ${this.token}`,
            'user-agent': CLIENT_USER_AGENT,
            accept: 'application/json',
          },
          timeoutMs: this.run.budgetMs(REQUEST_TIMEOUT_MS),
          maxBytes: DEFAULT_FETCH_MAX_BYTES,
        });
        status = res.status;
        try {
          body = JSON.parse(decodeBufferText(res.buffer, res.headers.get('content-type') || '')) as ApiResponse;
        } catch {
          body = null;
        }
        if (res.ok && body) {
          const data = body.data;
          this.postReads += (Array.isArray(data) ? data.length : data ? 1 : 0) + (body.includes?.tweets?.length ?? 0) + (body.includes?.posts?.length ?? 0);
          return body;
        }
      } catch (err) {
        throw new XApiError(`request failed (${err instanceof Error ? clip(err.message) : String(err)})`);
      }
      if (this.naming === 0 && isFieldNameRejection(status, body)) {
        this.naming = 1;
        continue;
      }
      throw new XApiError(describeFailure(status, body));
    }
  }
}

function single(res: ApiResponse, postId: string): ApiPost {
  const data = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!data?.id) {
    const detail = problemText(res);
    throw new XApiError(`post ${postId} is not available${detail ? ` (${detail})` : ''}`, true);
  }
  return data;
}

/**
 * The post (mode 'post') or its self-thread (mode 'thread') via the X API.
 * Throws XApiError when the start post cannot be read; a thread search that
 * fails only leaves a note.
 */
export async function fetchViaXApi(
  run: XFetchRun,
  startId: string,
  mode: 'thread' | 'post',
  token: string
): Promise<XThreadResult> {
  const client = new XApiClient(run, token);
  const inc = new Includes();
  const notes: string[] = [];
  let chainOk = true;

  const startRes = await client.get(`/tweets/${startId}`, {});
  inc.add(startRes);
  const startApi = single(startRes, startId);
  const start = toInternal(startApi, inc);
  const candidates = new Map<string, InternalPost>([[start.id, start]]);

  const conversationId = startApi.conversation_id || startId;
  const isLoneRoot = conversationId === startId && startApi.public_metrics?.reply_count === 0;
  if (mode === 'thread' && !isLoneRoot && start.author !== '?') {
    try {
      const params: Record<string, string> = {
        query: `conversation_id:${conversationId} from:${start.author}`,
        max_results: String(XAPI_SEARCH_MAX_RESULTS),
      };
      // Full-archive search only looks back 30 days unless told where to start.
      const since = snowflakeTime(conversationId);
      if (since) params.start_time = new Date(Date.parse(since) - 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      const found = await client.get('/tweets/search/all', params);
      inc.add(found);
      for (const p of Array.isArray(found.data) ? found.data : []) {
        if (p.id && !candidates.has(p.id)) candidates.set(p.id, toInternal(p, inc));
      }
      if (found.meta?.next_token) {
        chainOk = false;
        notes.push(`the thread has more than ${XAPI_SEARCH_MAX_RESULTS} posts by its author; only the first ${XAPI_SEARCH_MAX_RESULTS} were read.`);
      }
      // The root is read only when neither the search nor its includes gave it: each read is billed.
      const includedRoot = inc.posts.get(conversationId);
      if (includedRoot && !candidates.has(conversationId)) candidates.set(conversationId, toInternal(includedRoot, inc));
      if (conversationId !== startId && !candidates.has(conversationId)) {
        const rootRes = await client.get(`/tweets/${conversationId}`, {});
        inc.add(rootRes);
        const root = Array.isArray(rootRes.data) ? rootRes.data[0] : rootRes.data;
        if (root?.id) candidates.set(root.id, toInternal(root, inc));
      }
    } catch (err) {
      chainOk = false;
      notes.push(`X API: the rest of the thread could not be read (${err instanceof Error ? err.message : String(err)}); the start post is complete.`);
    }
  }

  // Posts known only as includes (the post replied to) can still be the thread's parent context.
  const known = (id: string): InternalPost | undefined => {
    const c = candidates.get(id);
    if (c) return c;
    const p = inc.posts.get(id);
    return p ? toInternal(p, inc) : undefined;
  };

  const thread = mode === 'thread' ? selfThread([...candidates.values()], startId) : [start];
  const top = thread[0] ?? start;
  const ancestors: FetchedTweetPost[] = [];
  const parent = top.parent ? known(top.parent) : undefined;
  if (parent && parent.author !== start.author) ancestors.push(shapePost(parent));
  if (top.parent && !parent && mode === 'thread') chainOk = false;

  const posts = thread.map(shapePost);
  const quoted = thread.flatMap((p) => p.quotes.map((q) => shapeQuoted(q, p.id)));
  if (thread.some((p) => p.isArticle)) {
    notes.push('the X API gives an article\'s title and preview only, not its full text.');
  }
  notes.push(`read via the X API (${client.postReads} post read(s) billed, the same post once per UTC day).`);

  return buildResult(run, { source: 'x_api', startId, posts, ancestors, quoted, notes, chainOk });
}
