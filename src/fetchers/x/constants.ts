/** Limits and request settings shared by the X fetch paths. */

export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
/** Self-reply continuation hops followed from the newest known post. */
export const MAX_HOPS = 12;
/** Tries per status page before giving up on continuations. */
export const PAGE_ATTEMPTS = 3;
export const SYND_TIMEOUT_MS = 10_000;
export const PAGE_TIMEOUT_MS = 20_000;
export const DEFAULT_TOTAL_TIMEOUT_MS = 25_000;
export const DEFAULT_FETCH_MAX_BYTES = 5 * 1024 * 1024;
export const MEDIA_MAX_FILES = 20;
export const MEDIA_MAX_BYTES = 20 * 1024 * 1024;
