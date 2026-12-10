/**
 * Project proposals: ask the AI for new projects built from the vault's items,
 * then accept (create the project and assign the items) or dismiss each one.
 *
 * A run takes as long as one model call (up to ENRICH_TIMEOUT_SECONDS), so
 * POST .../generate starts it in the background and the client polls GET.
 * One run at a time per server; its state lives in memory, its results in
 * the database.
 */
import type { Hono } from 'hono';
import { createChatClient, type ChatFn } from '../../enrichment/client.js';
import { generateProjectProposals, MIN_PROPOSAL_CANDIDATES, NotEnoughItemsError } from '../../enrichment/proposals.js';
import type { ProjectProposalJob, ProjectProposalsState } from '../../types.js';
import { AcceptProposalBodySchema, GenerateProposalsBodySchema } from '../../validation/schemas.js';
import { MAX_JSON_BODY_BYTES, parseBodyWithSchema, parsePositiveIntParam } from '../http.js';
import type { RouteContext } from './context.js';

const MAX_ERROR_CHARS = 500;

export function registerProposalRoutes(app: Hono, { repo, config, deps }: RouteContext): void {
  const enabled = config.enrichment.enabled;
  let chat: ChatFn | null = deps.chat ?? null;
  let job: ProjectProposalJob = {
    status: 'idle',
    scope: null,
    startedAt: null,
    finishedAt: null,
    error: null,
    candidateCount: null,
    proposed: null,
  };

  const state = (): ProjectProposalsState => ({
    enabled,
    disabledReason: enabled ? null : config.enrichment.disabledReason,
    job,
    proposals: repo.proposals.listPending(),
    unassignedCount: repo.proposals.countUnassigned(),
  });

  app.get('/api/project-proposals', (c) => c.json(state()));

  app.post('/api/project-proposals/generate', async (c) => {
    const body = await parseBodyWithSchema(c, GenerateProposalsBodySchema, MAX_JSON_BODY_BYTES);
    if (!enabled) {
      return c.json({ error: 'AI enrichment is not enabled on this server (set ENRICH_ENABLED and the ENRICH_* settings)' }, 409);
    }
    if (job.status === 'running') return c.json({ error: 'A proposal run is already in progress' }, 409);

    const scope = body.scope ?? 'unassigned';
    chat ??= createChatClient(config.enrichment);
    job = {
      status: 'running',
      scope,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      candidateCount: null,
      proposed: null,
    };
    const run = job;
    void generateProjectProposals(repo, chat, { model: config.enrichment.model, scope })
      .then((result) => {
        job = {
          ...run,
          status: 'done',
          finishedAt: new Date().toISOString(),
          candidateCount: result.candidateCount,
          proposed: result.proposals.length,
        };
      })
      .catch((err: unknown) => {
        const error =
          err instanceof NotEnoughItemsError
            ? `読めるアイテムが ${err.count} 件しかありません（${MIN_PROPOSAL_CANDIDATES} 件以上必要です）。`
            : (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_CHARS);
        console.error(`[proposals] run failed: ${error}`);
        job = { ...run, status: 'failed', finishedAt: new Date().toISOString(), error };
      });
    return c.json(state(), 202);
  });

  app.post('/api/project-proposals/:id/accept', async (c) => {
    const id = parsePositiveIntParam(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid ID' }, 400);
    const body = await parseBodyWithSchema(c, AcceptProposalBodySchema, MAX_JSON_BODY_BYTES);
    const outcome = repo.proposals.accept(id, body);
    switch (outcome.status) {
      case 'not_found':
        return c.json({ error: 'Proposal not found' }, 404);
      case 'already_decided':
        return c.json({ error: 'Proposal was already decided' }, 409);
      case 'slug_taken':
        return c.json({ error: `A project with slug "${outcome.slug}" already exists` }, 409);
      case 'no_items':
        return c.json({ error: 'None of the chosen items exist any more' }, 400);
      default:
        return c.json({ project: outcome.project, assigned: outcome.assigned, state: state() }, 201);
    }
  });

  app.post('/api/project-proposals/:id/dismiss', (c) => {
    const id = parsePositiveIntParam(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid ID' }, 400);
    const outcome = repo.proposals.dismiss(id);
    if (outcome === 'not_found') return c.json({ error: 'Proposal not found' }, 404);
    if (outcome === 'already_decided') return c.json({ error: 'Proposal was already decided' }, 409);
    return c.json({ state: state() });
  });
}
