/**
 * X post recommendations: today's picks, save or dismiss each one, start a
 * run, and manage what is searched (search terms and followed accounts).
 *
 * A run takes a while (a dozen searches spaced out, then one AI call), so
 * POST .../run starts it in the background and the client polls GET.
 */
import type { Hono } from 'hono';
import { xFetchOptions } from '../../config.js';
import { keywordsFromTags, resolveAccounts, STATE_KEYWORDS_AT, STATE_KEYWORDS_BY } from '../../recommend/run.js';
import { saveRecommendation } from '../../recommend/save.js';
import { Recommender } from '../../recommend/service.js';
import type { RecommendSourcesState } from '../../types.js';
import {
  RecommendSourceBodySchema,
  RunRecommendationsBodySchema,
  SaveRecommendationBodySchema,
} from '../../validation/schemas.js';
import { MAX_JSON_BODY_BYTES, parseBodyWithSchema, parsePositiveIntParam } from '../http.js';
import type { RouteContext } from './context.js';

export function registerRecommendationRoutes(app: Hono, { repo, config, deps }: RouteContext): void {
  const recommender = deps.recommender ?? new Recommender(repo, config);
  const disabled = () =>
    `Recommendations are not enabled on this server${
      config.recommend.disabledReason ? ` (${config.recommend.disabledReason})` : ' (set RECOMMEND_ENABLED=true)'
    }`;

  const sources = (): RecommendSourcesState => {
    // Before the first run there are no stored terms; show what a run without AI would search.
    let keywords = repo.recommendations.listSources('keyword').map((r) => ({
      id: r.id,
      value: r.value,
      origin: r.origin,
      enabled: r.enabled,
    }));
    if (keywords.length === 0 && !repo.recommendations.getState(STATE_KEYWORDS_AT) && !recommender.aiEnabled) {
      keywords = keywordsFromTags(repo.listTags(), []).map((value, i) => ({ id: -(i + 1), value, origin: 'auto', enabled: true }));
    }
    return {
      keywords,
      accounts: resolveAccounts(repo, config.recommend.authorMinItems),
      keywordsGeneratedAt:
        repo.recommendations.getState(STATE_KEYWORDS_BY) === 'ai' ? repo.recommendations.getState(STATE_KEYWORDS_AT) : null,
      authorMinItems: config.recommend.authorMinItems,
    };
  };

  app.get('/api/recommendations', (c) => c.json(recommender.state()));

  app.post('/api/recommendations/run', async (c) => {
    const body = await parseBodyWithSchema(c, RunRecommendationsBodySchema, MAX_JSON_BODY_BYTES);
    if (!recommender.enabled) return c.json({ error: disabled() }, 409);
    if (!recommender.runNow('manual', { regenerateKeywords: body.regenerateKeywords ?? false })) {
      return c.json({ error: 'A recommendation run is already in progress' }, 409);
    }
    return c.json(recommender.state(), 202);
  });

  app.post('/api/recommendations/:id/save', async (c) => {
    const id = parsePositiveIntParam(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid ID' }, 400);
    const body = await parseBodyWithSchema(c, SaveRecommendationBodySchema, MAX_JSON_BODY_BYTES);
    const outcome = await saveRecommendation(repo, id, {
      projectSlug: body.projectSlug ?? null,
      ...xFetchOptions(config),
      fetchTarget: deps.fetchTarget,
    });
    switch (outcome.status) {
      case 'not_found':
        return c.json({ error: 'Recommendation not found' }, 404);
      case 'already_decided':
        return c.json({ error: 'Recommendation was already saved or dismissed' }, 409);
      case 'unknown_project':
        return c.json({ error: `Project "${outcome.slug}" not found` }, 404);
      default:
        return c.json(
          { itemId: outcome.itemId, created: outcome.created, fetchError: outcome.fetchError, state: recommender.state() },
          outcome.created ? 201 : 200
        );
    }
  });

  app.post('/api/recommendations/:id/dismiss', (c) => {
    const id = parsePositiveIntParam(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid ID' }, 400);
    const outcome = repo.recommendations.dismiss(id);
    if (outcome === 'not_found') return c.json({ error: 'Recommendation not found' }, 404);
    if (outcome === 'already_decided') return c.json({ error: 'Recommendation was already saved or dismissed' }, 409);
    return c.json({ state: recommender.state() });
  });

  app.get('/api/recommendations/sources', (c) => c.json(sources()));

  // Add a search term or account (or switch an existing one back on).
  app.post('/api/recommendations/sources', async (c) => {
    const body = await parseBodyWithSchema(c, RecommendSourceBodySchema, MAX_JSON_BODY_BYTES);
    repo.recommendations.addManualSource(body.kind, body.value);
    return c.json(sources(), 201);
  });

  // Switch a source on or off (auto ones included).
  app.patch('/api/recommendations/sources', async (c) => {
    const body = await parseBodyWithSchema(c, RecommendSourceBodySchema, MAX_JSON_BODY_BYTES);
    if (body.enabled === undefined) return c.json({ error: 'enabled is required' }, 400);
    repo.recommendations.setSourceEnabled(body.kind, body.value, body.enabled);
    return c.json(sources());
  });

  // Remove a source the user added (auto ones can only be switched off).
  app.delete('/api/recommendations/sources', (c) => {
    const parsed = RecommendSourceBodySchema.safeParse({ kind: c.req.query('kind'), value: c.req.query('value') ?? '' });
    if (!parsed.success) return c.json({ error: 'kind and value are required' }, 400);
    if (!repo.recommendations.deleteManualSource(parsed.data.kind, parsed.data.value)) {
      return c.json({ error: 'Only sources you added can be removed; switch automatic ones off instead' }, 404);
    }
    return c.json(sources());
  });
}
