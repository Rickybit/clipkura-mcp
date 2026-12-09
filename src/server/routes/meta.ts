/** Health, stats and tags. */
import type { Hono } from 'hono';
import { extractRequestToken, verifyApiToken } from '../middleware/security.js';
import type { RouteContext } from './context.js';

export function registerMetaRoutes(app: Hono, { repo, config }: RouteContext): void {
  // --- Health & Stats --------------------------------------------------------
  app.get('/api/health', (c) => {
    if (config.apiToken) {
      const authed = verifyApiToken(extractRequestToken(c), config.apiToken);
      if (!authed) {
        return c.json({ ok: true, authEnabled: true });
      }
    }
    return c.json({
      ok: true,
      name: 'clipkura',
      authEnabled: Boolean(config.apiToken),
      stats: repo.getStats(),
    });
  });

  app.get('/api/stats', (c) => {
    return c.json(repo.getStats());
  });

  app.get('/api/tags', (c) => {
    return c.json({ tags: repo.listTags() });
  });
}
