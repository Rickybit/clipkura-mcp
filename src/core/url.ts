/**
 * URL helpers shared by the vault (dedupe, auto-linking) and the fetchers.
 * Pure functions: no DB access, no network.
 */

// --- http(s) URL checks ------------------------------------------------------

export type HttpUrlCheck =
  | { kind: 'empty' }
  | { kind: 'invalid'; input: string }
  | { kind: 'unsupported_scheme'; protocol: string }
  | { kind: 'ok'; url: URL };

/** Classifies a raw string as an http(s) URL. Callers decide how to report each case. */
export function checkHttpUrl(raw: string): HttpUrlCheck {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: 'empty' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { kind: 'invalid', input: trimmed };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { kind: 'unsupported_scheme', protocol: parsed.protocol };
  }
  return { kind: 'ok', url: parsed };
}

/** Throws on a malformed or non-http(s) URL. Empty input means "no URL" and passes. */
export function assertSafeHttpUrlSyntax(rawUrl: string): void {
  const check = checkHttpUrl(rawUrl);
  if (check.kind === 'invalid') {
    throw new Error(`Invalid URL syntax: "${check.input}"`);
  }
  if (check.kind === 'unsupported_scheme') {
    throw new Error(
      `Unsupported URL scheme "${check.protocol}" — only http: and https: URLs are allowed`
    );
  }
}

/** True only for a non-empty http(s) URL. */
export function isSafeHttpUrl(raw: string): boolean {
  return checkHttpUrl(raw).kind === 'ok';
}

// --- Canonical URLs & X status IDs (vault dedupe and auto-linking) ----------

const X_STATUS_URL_RE =
  /^https?:\/\/(?:www\.|mobile\.|m\.|api\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/((?:i\/web)|[^/]+)\/status(?:es)?\/(\d+)/i;

const TRACKING_PARAMS = new Set([
  's',
  't',
  'ref_src',
  'ref_url',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
]);

function unwrapPublishTwitterUrl(trimmed: string): string {
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.toLowerCase() === 'publish.twitter.com') {
      const embedded = parsed.searchParams.get('url');
      if (embedded && embedded.trim()) {
        return embedded.trim();
      }
    }
  } catch {
    // ignore parse failure here
  }
  return trimmed;
}

/**
 * The single X status-URL parser used by the vault and the fetcher.
 * Accepts x.com / twitter.com (www., mobile., m., api.), the fxtwitter /
 * vxtwitter / fixupx / fixvx mirrors, /i/web/status/<id>, and
 * publish.twitter.com embeds. `handle` is as written in the URL ("i/web" for
 * /i/web/status links).
 */
export function parseXStatusUrl(rawUrl: string | null | undefined): { handle: string; id: string } | null {
  if (!rawUrl) return null;
  const trimmed = unwrapPublishTwitterUrl(rawUrl.trim());
  if (!trimmed) return null;
  const match = trimmed.match(X_STATUS_URL_RE);
  return match ? { handle: match[1], id: match[2] } : null;
}

export function extractXStatusId(rawUrl: string | null | undefined): string | null {
  return parseXStatusUrl(rawUrl)?.id ?? null;
}

export function normalizeUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const rawTrimmed = rawUrl.trim();
  if (!rawTrimmed) return null;

  const trimmed = unwrapPublishTwitterUrl(rawTrimmed);

  const xMatch = trimmed.match(X_STATUS_URL_RE);
  if (xMatch) {
    const handle = xMatch[1].toLowerCase();
    const id = xMatch[2];
    return `https://x.com/${handle}/status/${id}`;
  }

  try {
    const parsed = new URL(trimmed);
    parsed.hostname = parsed.hostname.toLowerCase();
    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.hash = '';
    let result = parsed.toString();
    if (result.endsWith('/') && parsed.pathname !== '/') {
      result = result.slice(0, -1);
    }
    return result;
  } catch {
    return trimmed;
  }
}

// --- URLs mentioned in free text ---------------------------------------------

const URL_IN_TEXT_RE = /https?:\/\/[^\s)）\]】」』,、。"'<>]+/g;
const URL_TRAILING_PUNCT_RE = /[.,;:!?。、）\]」』]+$/;

/** URL-looking substrings, trailing punctuation stripped, in order (duplicates kept). */
export function findUrlCandidates(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(URL_IN_TEXT_RE)) {
    out.push(m[0].replace(URL_TRAILING_PUNCT_RE, ''));
  }
  return out;
}

/** Canonical (normalizeUrl) form of every URL mentioned in the text, deduplicated. */
export function extractUrlsFromText(text: string): string[] {
  const found = new Set<string>();
  for (const candidate of findUrlCandidates(text)) {
    const normalized = normalizeUrl(candidate);
    if (normalized) found.add(normalized);
  }
  return [...found];
}

// --- X fetch targets (fetcher) ------------------------------------------------

/**
 * What the X fetcher can start from: any URL parseXStatusUrl accepts, or a
 * bare numeric post ID. /i/web/status links carry no author, so authorHint is
 * null for them (the fetcher then uses x.com/i/status/<id>).
 */
export function parseXStatusTarget(input: string): { authorHint: string | null; postId: string } | null {
  const trimmed = input.trim();
  const parsed = parseXStatusUrl(trimmed);
  if (parsed) {
    const authorHint = parsed.handle.toLowerCase() === 'i/web' ? null : parsed.handle;
    return { authorHint, postId: parsed.id };
  }
  if (/^\d{5,25}$/.test(trimmed)) {
    return { authorHint: null, postId: trimmed };
  }
  return null;
}

export function isXUrl(url: string): boolean {
  return parseXStatusTarget(url) !== null && /^https?:\/\//i.test(url.trim());
}
