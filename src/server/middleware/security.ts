/**
 * Request gatekeeping for /api/*, /mcp and /media/*: Host validation (DNS
 * rebinding), strict Origin/CORS, and constant-time token auth. Registered
 * before any route so every surface gets the same checks.
 */
import crypto from 'node:crypto';
import type { Context, Hono } from 'hono';
import type { AppConfig } from '../../config.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

function isTailscaleOrPrivateIpv4(hostname: string): { tailscale: boolean; privateLan: boolean } {
  const m = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return { tailscale: false, privateLan: false };
  const octets = m.slice(1).map((v) => Number.parseInt(v, 10));
  if (octets.some((o) => o < 0 || o > 255)) return { tailscale: false, privateLan: false };
  const [a, b] = octets;
  const tailscale = a === 100 && b >= 64 && b <= 127;
  const privateLan =
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168);
  return { tailscale, privateLan };
}

function isTrustedSameOriginHost(hostname: string, config: AppConfig): boolean {
  const h = hostname.trim().toLowerCase();
  if (isLoopbackHost(h)) return true;
  if (h.endsWith('.ts.net')) return true;
  const ipFlags = isTailscaleOrPrivateIpv4(h);
  if (ipFlags.tailscale) return true;
  if (!isLoopbackHost(config.host)) {
    if (ipFlags.privateLan) return true;
    const cfgHost = config.host.trim().toLowerCase();
    if (cfgHost !== '0.0.0.0' && cfgHost !== '::' && h === cfgHost) return true;
  }
  return false;
}

function extractHostnameFromHostHeader(rawHost: string): string | null {
  const trimmed = rawHost.trim();
  if (!trimmed || /[\s/?#@\\]/.test(trimmed)) return null;
  try {
    const parsed = new URL(`http://${trimmed}`);
    if (parsed.username || parsed.password || parsed.pathname !== '/') return null;
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isSameOriginTrusted(normalizedOrigin: string, c: Context, config: AppConfig): boolean {
  let originUrl: URL;
  try {
    originUrl = new URL(normalizedOrigin);
  } catch {
    return false;
  }
  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
    return false;
  }
  let reqHost = (c.req.header('host') || '').trim().toLowerCase();
  if (!reqHost) {
    try {
      reqHost = new URL(c.req.url).host.toLowerCase();
    } catch {
      return false;
    }
  }
  if (originUrl.host.toLowerCase() !== reqHost) {
    return false;
  }
  return isTrustedSameOriginHost(originUrl.hostname, config);
}

export function verifyApiToken(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function extractRequestToken(c: Context): string {
  const auth = c.req.header('authorization') || '';
  const bearerMatch = auth.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch) {
    return bearerMatch[1].trim();
  }
  return (c.req.header('x-vault-token') || '').trim();
}

/** Installs Host, Origin/CORS and auth middleware, in that order. */
export function installSecurity(app: Hono, config: AppConfig): void {
  const allowedOriginSet = new Set(
    (config.allowedOrigins ?? [])
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter((o) => o.length > 0 && o !== '*')
  );

  const allowedOriginHostnames = new Set<string>();
  for (const origin of allowedOriginSet) {
    try {
      allowedOriginHostnames.add(new URL(origin).hostname.toLowerCase());
    } catch {
      // ignore malformed origin entries
    }
  }

  // --- Unconditional Host Validation (DNS Rebinding Protection) --------------
  // Protects /api/*, /mcp, and /media/* even when no Origin header is sent (e.g. same-origin GET)
  app.use('*', async (c, next) => {
    const reqPath = c.req.path;
    const isProtectedSurface =
      reqPath.startsWith('/api/') || reqPath === '/mcp' || reqPath.startsWith('/media/');
    if (!isProtectedSurface) {
      return next();
    }

    let rawHost = (c.req.header('host') || '').trim();
    if (!rawHost) {
      try {
        rawHost = new URL(c.req.url).host;
      } catch {
        return c.json({ error: 'Host not allowed' }, 403);
      }
    }

    const reqHostname = extractHostnameFromHostHeader(rawHost);
    if (
      !reqHostname ||
      (!isTrustedSameOriginHost(reqHostname, config) && !allowedOriginHostnames.has(reqHostname))
    ) {
      return c.json({ error: 'Host not allowed' }, 403);
    }

    return next();
  });

  // --- Strict Origin / CORS Protection ---------------------------------------
  app.use('*', async (c, next) => {
    const originHeader = c.req.header('origin')?.trim();
    if (!originHeader) {
      return next();
    }

    const normalizedOrigin = originHeader.replace(/\/+$/, '');
    const inAllowedList = allowedOriginSet.has(normalizedOrigin);

    if (inAllowedList) {
      c.header('Access-Control-Allow-Origin', originHeader);
      c.header('Vary', 'Origin');
      c.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      c.header(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Vault-Token, Accept, Mcp-Session-Id'
      );
      if (c.req.method === 'OPTIONS') {
        return c.body(null, 204);
      }
      return next();
    }

    if (isSameOriginTrusted(normalizedOrigin, c, config)) {
      if (c.req.method === 'OPTIONS') {
        return c.body(null, 204);
      }
      return next();
    }

    // Disallowed cross-origin or untrusted DNS-rebinding origin: never reflect ACAO
    if (
      c.req.method === 'OPTIONS' ||
      c.req.path === '/mcp' ||
      STATE_CHANGING_METHODS.has(c.req.method)
    ) {
      return c.json({ error: 'Origin not allowed' }, 403);
    }

    return next();
  });

  // --- Constant-Time Auth Covering /api/*, /mcp, and /media/* ----------------
  if (config.apiToken) {
    const requireAuth = async (c: Context, next: () => Promise<void>) => {
      const provided = extractRequestToken(c);
      if (!verifyApiToken(provided, config.apiToken)) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
      return next();
    };

    app.use('/api/*', async (c, next) => {
      if (c.req.path === '/api/health') return next();
      return requireAuth(c, next);
    });
    app.use('/mcp', requireAuth);
    app.use('/media/*', requireAuth);
  }
}
