/** Descriptions of an item's images: the queue, the backfill, and writing, remaking or deleting one. */
import type { Context, Hono } from 'hono';
import { ImageDescriptionBodySchema } from '../../validation/schemas.js';
import { MAX_JSON_BODY_BYTES, parseBodyWithSchema, parsePositiveIntParam } from '../http.js';
import { imageDescriptionSettings } from '../../services/image-descriptions.js';
import type { RouteContext } from './context.js';

export function registerImageDescriptionRoutes(app: Hono, { repo, config, deps }: RouteContext): void {
  const settings = imageDescriptionSettings(config);
  const disabled = {
    error: 'Image descriptions are not enabled on this server (set ENRICH_ENABLED, the ENRICH_* settings and ENRICH_DESCRIBE_IMAGES)',
  };

  app.get('/api/image-descriptions/status', (c) => c.json(repo.imageDescriptions.stats(settings)));

  /** Queues every item whose images have no description yet, plus failed ones. */
  app.post('/api/image-descriptions/backfill', (c) => {
    if (!settings.enabled) return c.json(disabled, 409);
    const queued = repo.imageDescriptions.enqueueMissing();
    return c.json({ queued, status: repo.imageDescriptions.stats(settings) }, 202);
  });

  const itemId = (c: Context): number | Response => {
    const id = parsePositiveIntParam(c.req.param('id') ?? '');
    if (id === null) return c.json({ error: 'Invalid ID' }, 400);
    if (!repo.getItemById(id)) return c.json({ error: 'Not found' }, 404);
    return id;
  };

  app.get('/api/items/:id/image-description', (c) => {
    const id = itemId(c);
    if (typeof id !== 'number') return id;
    return c.json({ enabled: settings.enabled, description: repo.imageDescriptions.get(id) });
  });

  /** Makes the description (again), also for an item whose description was deleted or rewritten. */
  app.post('/api/items/:id/image-description', (c) => {
    const id = itemId(c);
    if (typeof id !== 'number') return id;
    if (!settings.enabled) return c.json(disabled, 409);
    if (!repo.imageDescriptions.enqueue(id)) return c.json({ error: 'This item has no images' }, 422);
    return c.json({ enabled: true, description: repo.imageDescriptions.get(id) }, 202);
  });

  /** Replaces the text with the user's own. */
  app.put('/api/items/:id/image-description', async (c) => {
    const id = itemId(c);
    if (typeof id !== 'number') return id;
    const body = await parseBodyWithSchema(c, ImageDescriptionBodySchema, MAX_JSON_BODY_BYTES);
    repo.imageDescriptions.setByUser(id, body.text);
    deps.embeddingWorker?.nudge();
    return c.json({ enabled: settings.enabled, description: repo.imageDescriptions.get(id) });
  });

  /** Deletes the text; none is made for this item again until asked for. */
  app.delete('/api/items/:id/image-description', (c) => {
    const id = itemId(c);
    if (typeof id !== 'number') return id;
    repo.imageDescriptions.exclude(id);
    deps.embeddingWorker?.nudge();
    return c.json({ enabled: settings.enabled, description: repo.imageDescriptions.get(id) });
  });
}
