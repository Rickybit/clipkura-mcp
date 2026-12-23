/** Images of saved posts and pages: queue status, re-fetching one item, and the backfill of older items. */
import type { Hono } from 'hono';
import { parsePositiveIntParam } from '../http.js';
import type { RouteContext } from './context.js';

export function registerImageRoutes(app: Hono, { repo, config }: RouteContext): void {
  const enabled = config.fetchImages;
  const routes = { xApi: Boolean(config.xApiBearerToken), fxtwitter: config.allowFxTwitterFallback };
  const stats = () => ({ ...repo.media.stats(enabled, routes), videos: config.videos });
  const disabled = { error: 'Image download is turned off on this server (FETCH_IMAGES=false)' };

  app.get('/api/images/status', (c) => c.json(stats()));

  /** Queues every item with a URL that has no images fetched yet, plus failed ones. */
  app.post('/api/images/backfill', (c) => {
    if (!enabled) return c.json(disabled, 409);
    const queued = repo.media.enqueueMissing(undefined, routes);
    return c.json({ queued, status: stats() }, 202);
  });

  app.get('/api/items/:id/images', (c) => {
    const id = parsePositiveIntParam(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid ID' }, 400);
    const item = repo.getItemById(id);
    if (!item) return c.json({ error: 'Not found' }, 404);
    return c.json({ enabled, ...(repo.media.getStatus(id) ?? { status: null, error: null }), images: item.images ?? [] });
  });

  /** Fetches the item's images again (e.g. after a failure, or when the post was edited). */
  app.post('/api/items/:id/images', (c) => {
    const id = parsePositiveIntParam(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid ID' }, 400);
    if (!enabled) return c.json(disabled, 409);
    const item = repo.getItemById(id);
    if (!item) return c.json({ error: 'Not found' }, 404);
    if (!repo.media.enqueue(id)) return c.json({ error: 'This item has no URL to take images from' }, 422);
    return c.json({ enabled, ...(repo.media.getStatus(id) ?? { status: null, error: null }), images: item.images ?? [] }, 202);
  });
}
