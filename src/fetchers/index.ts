import { checkHttpUrl } from '../core/url.js';
import type { FetchedTarget, FetchXThreadOptions } from './types.js';
import { fetchWebPage } from './web.js';
import { fetchXThread, parseXStatusTarget } from './x-thread.js';

export type { FetchedTarget } from './types.js';

export async function fetchUrlSmart(target: string, options: FetchXThreadOptions = {}): Promise<FetchedTarget> {
  const trimmed = target.trim();
  if (!trimmed) {
    throw new Error('Target URL or X post ID is required');
  }

  const isBarePostId = /^\d{5,25}$/.test(trimmed);
  if (!isBarePostId) {
    const check = checkHttpUrl(trimmed);
    if (check.kind === 'invalid') {
      throw new Error(`Invalid target URL: ${target}`);
    }
    if (check.kind === 'unsupported_scheme') {
      throw new Error(`Blocked non-HTTP(S) URL protocol: ${check.protocol}`);
    }
  }

  const isX = parseXStatusTarget(trimmed) !== null;

  if (isX) {
    const xOptions: FetchXThreadOptions = {
      mode: options.mode,
      downloadMedia: options.downloadMedia,
      mediaDir: options.mediaDir,
      allowFxTwitterFallback: options.allowFxTwitterFallback,
      totalTimeoutMs: options.totalTimeoutMs,
    };
    const data = await fetchXThread(trimmed, xOptions);
    return { type: 'x_thread', data };
  }

  const data = await fetchWebPage(trimmed);
  return { type: 'web', data };
}

export { fetchXThread, parseXStatusTarget, isXUrl } from './x-thread.js';
export { fetchWebPage } from './web.js';
export { assertSafeUrl, decodeBufferText, isPrivateOrReservedIp, safeFetch } from './ssrf.js';
