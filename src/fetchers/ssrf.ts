import dns from 'node:dns/promises';
import net from 'node:net';

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function isPrivateOrReservedIpv4Octets(a: number, b: number, _c: number, _d: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / Tailscale
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  if (!net.isIPv4(ip)) return null;
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

function parseIpv6Groups(ip: string): number[] | null {
  if (!net.isIPv6(ip)) return null;
  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const parseSide = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4Octets(tok);
        if (!v4) return null;
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(tok)) return null;
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };

  if (halves.length === 1) {
    const groups = parseSide(halves[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSide(halves[0]);
  const right = parseSide(halves[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isPrivateOrReservedIp(ip: string): boolean {
  let clean = ip.trim();
  if (clean.startsWith('[') && clean.endsWith(']')) {
    clean = clean.slice(1, -1);
  }
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) {
    clean = clean.slice(0, zoneIdx);
  }

  const v4 = parseIpv4Octets(clean);
  if (v4) {
    return isPrivateOrReservedIpv4Octets(v4[0], v4[1], v4[2], v4[3]);
  }

  const g = parseIpv6Groups(clean);
  if (g) {
    const allZero0to4 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
    const allZero0to5 = allZero0to4 && g[5] === 0;

    // Unspecified (::)
    if (allZero0to5 && g[6] === 0 && g[7] === 0) return true;
    // Loopback (::1)
    if (allZero0to5 && g[6] === 0 && g[7] === 1) return true;

    // IPv4-mapped IPv6 (::ffff:0:0/96) — extract IPv4 and check it
    if (allZero0to4 && g[5] === 0xffff) {
      return isPrivateOrReservedIpv4Octets(
        (g[6] >> 8) & 0xff,
        g[6] & 0xff,
        (g[7] >> 8) & 0xff,
        g[7] & 0xff
      );
    }

    // Deprecated IPv4-compatible IPv6 (::/96)
    if (allZero0to5) {
      return isPrivateOrReservedIpv4Octets(
        (g[6] >> 8) & 0xff,
        g[6] & 0xff,
        (g[7] >> 8) & 0xff,
        g[7] & 0xff
      );
    }

    // Well-known NAT64 prefix (64:ff9b::/96)
    if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      return isPrivateOrReservedIpv4Octets(
        (g[6] >> 8) & 0xff,
        g[6] & 0xff,
        (g[7] >> 8) & 0xff,
        g[7] & 0xff
      );
    }

    // ULA (fc00::/7 — covers Tailscale fd7a:115c:a1e0::/48)
    if ((g[0] & 0xfe00) === 0xfc00) return true;
    // Link-local (fe80::/10)
    if ((g[0] & 0xffc0) === 0xfe80) return true;
    // Deprecated site-local (fec0::/10)
    if ((g[0] & 0xffc0) === 0xfec0) return true;
    // Multicast (ff00::/8)
    if ((g[0] & 0xff00) === 0xff00) return true;

    return false;
  }

  // Fail closed for unrecognized IP strings
  return true;
}

export async function assertSafeUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked non-HTTP(S) URL protocol: ${parsed.protocol}`);
  }

  let host = parsed.hostname.toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  const normalizedHost = host.replace(/\.+$/, '');
  if (!normalizedHost) {
    throw new Error('Blocked URL with empty hostname');
  }

  if (
    normalizedHost === 'localhost' ||
    normalizedHost.endsWith('.localhost') ||
    normalizedHost.endsWith('.local') ||
    normalizedHost.endsWith('.internal')
  ) {
    throw new Error(`Blocked forbidden hostname: ${normalizedHost}`);
  }

  if (net.isIP(normalizedHost) !== 0) {
    if (isPrivateOrReservedIp(normalizedHost)) {
      throw new Error(`Blocked private or reserved IP address: ${normalizedHost}`);
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(normalizedHost, { all: true, verbatim: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`DNS resolution failed for ${normalizedHost}: ${message}`);
  }

  if (!records || records.length === 0) {
    throw new Error(`DNS resolution returned no addresses for ${normalizedHost}`);
  }

  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error(`Blocked hostname ${normalizedHost} resolving to private/reserved IP ${rec.address}`);
    }
  }

  return parsed;
}

export interface SafeFetchOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
  /**
   * Return the first redirect itself (status and Location header, empty body)
   * instead of following it: for reading where a short link points without
   * fetching the page behind it.
   */
  stopAtRedirect?: boolean;
}

export interface SafeFetchResponse {
  ok: boolean;
  status: number;
  finalUrl: string;
  headers: Headers;
  buffer: Buffer;
}

export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {}
): Promise<SafeFetchResponse> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const deadline = Date.now() + timeoutMs;

  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafeUrl(currentUrl);

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new Error(`Request timed out after ${timeoutMs}ms`);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remainingMs);

    try {
      const res = await fetch(currentUrl, {
        method: 'GET',
        headers: options.headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (REDIRECT_STATUSES.has(res.status)) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!location || options.stopAtRedirect) {
          return {
            ok: res.ok,
            status: res.status,
            finalUrl: currentUrl,
            headers: res.headers,
            buffer: Buffer.alloc(0),
          };
        }
        if (hop >= maxRedirects) {
          throw new Error(`Too many redirects (max ${maxRedirects}) while fetching ${rawUrl}`);
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      const contentLengthHeader = res.headers.get('content-length');
      if (contentLengthHeader) {
        const declared = Number(contentLengthHeader);
        if (Number.isFinite(declared) && declared > maxBytes) {
          controller.abort();
          await res.body?.cancel().catch(() => {});
          throw new Error(`Response Content-Length (${declared}) exceeds limit of ${maxBytes} bytes`);
        }
      }

      let buffer: Buffer;
      if (!res.body) {
        buffer = Buffer.alloc(0);
      } else {
        const reader = res.body.getReader();
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            totalBytes += value.byteLength;
            if (totalBytes > maxBytes) {
              controller.abort();
              await reader.cancel().catch(() => {});
              throw new Error(`Response body exceeds limit of ${maxBytes} bytes`);
            }
            chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
          }
        } finally {
          reader.releaseLock();
        }
        buffer = Buffer.concat(chunks, totalBytes);
      }

      return {
        ok: res.ok,
        status: res.status,
        finalUrl: currentUrl,
        headers: res.headers,
        buffer,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(`Too many redirects (max ${maxRedirects}) while fetching ${rawUrl}`);
}

function normalizeCharsetLabel(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (!cleaned) return 'utf-8';
  if (['sjis', 'x-sjis', 'shift-jis', 'shift_jis', 'ms932', 'windows-31j', 'csshiftjis'].includes(cleaned)) {
    return 'shift_jis';
  }
  if (['eucjp', 'euc-jp', 'euc_jp', 'x-euc-jp'].includes(cleaned)) {
    return 'euc-jp';
  }
  if (['utf8', 'utf-8'].includes(cleaned)) {
    return 'utf-8';
  }
  return cleaned;
}

function detectCharset(buffer: Buffer, contentType: string): string {
  // Check BOM first
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return 'utf-8';
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return 'utf-16le';
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return 'utf-16be';
  }

  // Check Content-Type header
  const ctMatch = contentType.match(/charset\s*=\s*["']?([a-zA-Z0-9._-]+)/i);
  if (ctMatch?.[1]) {
    return normalizeCharsetLabel(ctMatch[1]);
  }

  // Sniff HTML <meta charset=...> or <meta http-equiv="content-type" content="...; charset=...">
  const head = buffer.subarray(0, 4096).toString('latin1');
  const metaCharset = head.match(/<meta\b[^>]*\bcharset\s*=\s*["']?\s*([a-zA-Z0-9._-]+)/i);
  if (metaCharset?.[1]) {
    return normalizeCharsetLabel(metaCharset[1]);
  }

  const xmlEnc = head.match(/<\?xml\b[^>]*\bencoding\s*=\s*["']([a-zA-Z0-9._-]+)["']/i);
  if (xmlEnc?.[1]) {
    return normalizeCharsetLabel(xmlEnc[1]);
  }

  return 'utf-8';
}

export function decodeBufferText(buffer: Buffer, contentType: string): string {
  const label = detectCharset(buffer, contentType);
  try {
    return new TextDecoder(label, { fatal: false }).decode(buffer);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  }
}
