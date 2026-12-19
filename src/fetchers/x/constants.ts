/** Limits and request settings shared by the X fetch paths. */

/** For pbs.twimg.com photos and api.fxtwitter.com, which expect a browser. */
export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
/**
 * For the X API, oEmbed and t.co. t.co answers this with a plain redirect
 * (a browser gets an HTML page instead).
 */
export const CLIENT_USER_AGENT = 'ClipKura (+https://github.com/Rickybit/clipkura-mcp)';
export const REQUEST_TIMEOUT_MS = 10_000;
export const DEFAULT_TOTAL_TIMEOUT_MS = 25_000;
export const DEFAULT_FETCH_MAX_BYTES = 5 * 1024 * 1024;
export const MEDIA_MAX_FILES = 20;
export const MEDIA_MAX_BYTES = 20 * 1024 * 1024;
/** t.co links resolved per oEmbed post; the rest stay short. */
export const MAX_SHORT_LINKS = 10;
/** Posts one X API thread search may return (one page). */
export const XAPI_SEARCH_MAX_RESULTS = 100;
