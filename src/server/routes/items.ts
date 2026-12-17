/** Item CRUD, search and links between items. */
import type { Hono } from 'hono';
import { keywordInsteadOfSemantic } from '../../embedding/search.js';
import { saveItem } from '../../services/save-item.js';
import { updateItem } from '../../services/update-item.js';
import type { ItemKind, ItemStatus, LinkRelation } from '../../types.js';
import {
  CreateItemBodySchema,
  ItemKindSchema,
  ItemStatusSchema,
  LinkBodySchema,
  UpdateItemBodySchema,
} from '../../validation/schemas.js';
import { MAX_JSON_BODY_BYTES, parseBodyWithSchema, parsePositiveIntParam } from '../http.js';
import type { RouteContext } from './context.js';

export function registerItemsRoutes(app: Hono, { repo, deps }: RouteContext): void {
  // --- Items CRUD & Search ---------------------------------------------------
  app.get('/api/items', async (c) => {
    const query = c.req.query('q') || c.req.query('query') || undefined;
    const mode = c.req.query('mode') || 'keyword';
    if (mode !== 'keyword' && mode !== 'semantic') {
      return c.json({ error: `Invalid mode: ${mode} (keyword or semantic)` }, 400);
    }
    const rawKind = c.req.query('kind') || undefined;
    const rawStatus = c.req.query('status') || undefined;

    let kind: ItemKind | undefined;
    if (rawKind) {
      const parsedKind = ItemKindSchema.safeParse(rawKind);
      if (!parsedKind.success) return c.json({ error: `Invalid kind: ${rawKind}` }, 400);
      kind = parsedKind.data;
    }

    let status: ItemStatus | undefined;
    if (rawStatus) {
      const parsedStatus = ItemStatusSchema.safeParse(rawStatus);
      if (!parsedStatus.success) return c.json({ error: `Invalid status: ${rawStatus}` }, 400);
      status = parsedStatus.data;
    }

    const projectSlug = c.req.query('project') || undefined;
    const author = c.req.query('author') || undefined;
    const dateFrom = c.req.query('dateFrom') || undefined;
    const dateTo = c.req.query('dateTo') || undefined;
    const updatedSince = c.req.query('updatedSince') || undefined;
    const hasMemoRaw = c.req.query('hasMemo');
    const hasMemo = hasMemoRaw === 'true' || hasMemoRaw === '1' ? true : undefined;
    const tagsRaw = c.req.query('tags');
    const tags = tagsRaw
      ? tagsRaw
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : undefined;
    const rawSort = c.req.query('sort') || undefined;
    const allowedSorts = new Set(['relevance', 'newest', 'source_date', 'updated']);
    if (rawSort && !allowedSorts.has(rawSort)) {
      return c.json({ error: `Invalid sort: ${rawSort}` }, 400);
    }
    const sort = rawSort as 'relevance' | 'newest' | 'source_date' | 'updated' | undefined;

    const limit = Math.min(Math.max(Number.parseInt(c.req.query('limit') || '40', 10) || 40, 1), 200);
    const offset = Math.max(Number.parseInt(c.req.query('offset') || '0', 10) || 0, 0);

    const params = {
      query,
      kind,
      status,
      projectSlug,
      author,
      dateFrom,
      dateTo,
      updatedSince,
      hasMemo,
      tags,
      sort,
      limit,
      offset,
    };
    if (mode === 'semantic') {
      const result = deps.semantic
        ? await deps.semantic.search(params, c.req.raw.signal)
        : keywordInsteadOfSemantic(repo, params);
      return c.json(result);
    }
    return c.json(repo.searchItems(params));
  });

  app.get('/api/items/:id', (c) => {
    const id = parsePositiveIntParam(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid ID' }, 400);
    const detail = repo.getItemById(id);
    if (!detail) return c.json({ error: 'Not found' }, 404);
    return c.json(detail);
  });

  app.post('/api/items', async (c) => {
    const body = await parseBodyWithSchema(c, CreateItemBodySchema, MAX_JSON_BODY_BYTES);
    const outcome = saveItem(repo, body);
    deps.embeddingWorker?.nudge();

    if (outcome.status === 'duplicate_exists') {
      return c.json(
        { error: 'An item with this URL already exists', existingItem: outcome.existingItem },
        409
      );
    }

    return c.json(
      {
        item: outcome.item,
        pairedIdea: outcome.pairedIdea,
        ...(outcome.warnings.length > 0 ? { warnings: outcome.warnings } : {}),
      },
      201
    );
  });

  app.patch('/api/items/:id', async (c) => {
    const id = parsePositiveIntParam(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid ID' }, 400);

    const patch = await parseBodyWithSchema(c, UpdateItemBodySchema, MAX_JSON_BODY_BYTES);
    const outcome = updateItem(repo, id, patch);
    deps.embeddingWorker?.nudge();
    if (outcome.status === 'url_conflict') {
      return c.json(
        { error: 'An item with this URL already exists', existingItem: outcome.existingItem },
        409
      );
    }
    if (outcome.status === 'not_found') return c.json({ error: 'Not found' }, 404);
    return c.json(outcome.item);
  });

  app.delete('/api/items/:id', (c) => {
    const id = parsePositiveIntParam(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid ID' }, 400);
    const ok = repo.deleteItem(id);
    if (!ok) return c.json({ error: 'Not found' }, 404);
    return c.json({ ok: true });
  });

  // --- Item Links ------------------------------------------------------------
  app.post('/api/items/:id/links', async (c) => {
    const sourceId = parsePositiveIntParam(c.req.param('id'));
    if (sourceId === null) return c.json({ error: 'Invalid sourceId' }, 400);

    const body = await parseBodyWithSchema(c, LinkBodySchema, MAX_JSON_BODY_BYTES);
    if (sourceId === body.targetId) {
      return c.json({ error: 'Cannot link an item to itself' }, 400);
    }
    if (!repo.getItemById(sourceId) || !repo.getItemById(body.targetId)) {
      return c.json({ error: 'Source or target item not found' }, 404);
    }

    const links = repo.linkItems(
      sourceId,
      body.targetId,
      (body.relation ?? 'related') as LinkRelation,
      body.note ?? null
    );
    return c.json({ links });
  });

  app.delete('/api/items/:id/links/:targetId', (c) => {
    const sourceId = parsePositiveIntParam(c.req.param('id'));
    const targetId = parsePositiveIntParam(c.req.param('targetId'));
    if (sourceId === null || targetId === null) {
      return c.json({ error: 'Invalid sourceId or targetId' }, 400);
    }
    const ok = repo.unlinkItems(sourceId, targetId);
    return c.json({ ok });
  });
}
