/** AI enrichment of an item: read the summary and suggestions, re-run, accept or dismiss, undo an added tag. */
import type { Context, Hono } from 'hono';
import { parsePositiveIntParam } from '../http.js';
import type { RouteContext } from './context.js';

export function registerEnrichmentRoutes(app: Hono, { repo, config }: RouteContext): void {
  const enabled = config.enrichment.enabled;

  app.get('/api/enrichment/status', (c) => {
    return c.json(
      repo.enrichment.getQueueStats({
        enabled,
        provider: config.enrichment.provider,
        model: config.enrichment.model || null,
        disabledReason: config.enrichment.disabledReason,
        autoApplyTags: config.enrichment.autoApplyTags,
      })
    );
  });

  app.get('/api/items/:id/enrichment', (c) => {
    const id = parsePositiveIntParam(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid ID' }, 400);
    if (!repo.getItemById(id)) return c.json({ error: 'Not found' }, 404);
    return c.json(repo.enrichment.getEnrichment(id, enabled));
  });

  /** Queue (or re-queue) one item, e.g. to regenerate the summary after a failure. */
  app.post('/api/items/:id/enrichment', (c) => {
    const id = parsePositiveIntParam(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid ID' }, 400);
    if (!enabled) {
      return c.json({ error: 'AI enrichment is not enabled on this server (set ENRICH_ENABLED and the ENRICH_* settings)' }, 409);
    }
    if (!repo.getItemById(id)) return c.json({ error: 'Not found' }, 404);
    repo.enrichment.enqueue(id);
    return c.json(repo.enrichment.getEnrichment(id, enabled), 202);
  });

  const decide = (decision: 'accept' | 'dismiss') => (c: Context) => {
    const id = parsePositiveIntParam(c.req.param('id') ?? '');
    const suggestionId = parsePositiveIntParam(c.req.param('suggestionId') ?? '');
    if (id === null || suggestionId === null) return c.json({ error: 'Invalid ID' }, 400);
    const outcome = repo.enrichment.decideSuggestion(id, suggestionId, decision);
    if (outcome.status === 'not_found') return c.json({ error: 'Suggestion not found' }, 404);
    if (outcome.status === 'already_decided') return c.json({ error: 'Suggestion was already decided' }, 409);
    return c.json({ item: outcome.item, enrichment: repo.enrichment.getEnrichment(id, enabled) });
  };

  app.post('/api/items/:id/suggestions/:suggestionId/accept', decide('accept'));
  app.post('/api/items/:id/suggestions/:suggestionId/dismiss', decide('dismiss'));

  /** Take back a tag the AI added; it is not added to this item again. */
  app.post('/api/items/:id/suggestions/:suggestionId/revert', (c) => {
    const id = parsePositiveIntParam(c.req.param('id'));
    const suggestionId = parsePositiveIntParam(c.req.param('suggestionId'));
    if (id === null || suggestionId === null) return c.json({ error: 'Invalid ID' }, 400);
    const outcome = repo.enrichment.revertTag(id, suggestionId);
    if (outcome.status === 'not_found') return c.json({ error: 'Applied tag not found' }, 404);
    if (outcome.status === 'already_decided') return c.json({ error: 'The tag is not applied' }, 409);
    return c.json({ item: outcome.item, enrichment: repo.enrichment.getEnrichment(id, enabled) });
  });
}
