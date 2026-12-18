/**
 * AI projects: the state of the one-time build, starting it, and making an AI project the user's.
 *
 * A build takes as long as one model call (up to ENRICH_TIMEOUT_SECONDS), so POST .../build starts it in the
 * background and the client polls GET. One build at a time per server; its state lives in memory, its results in the
 * database. Deleting an AI project, and taking an item out of one, go through the ordinary project routes, which
 * remember both so the AI does not undo them.
 */
import type { Hono } from 'hono';
import { AI_PROJECT_MIN_ITEMS } from '../../core/aiProjects.js';
import { createChatClient, type ChatFn } from '../../enrichment/client.js';
import {
  buildAiProjects,
  buildChatOptions,
  MIN_BUILD_CANDIDATES,
  NotEnoughItemsError,
} from '../../enrichment/aiProjectBuild.js';
import type { AiProjectBuildJob, AiProjectsState } from '../../types.js';
import type { RouteContext } from './context.js';

const MAX_ERROR_CHARS = 500;
/** How long the icons of new projects are waited for; a slower pick lands at the next round. */
const ICON_WAIT_MS = 30_000;

export function registerAiProjectRoutes(app: Hono, { repo, config, deps }: RouteContext): void {
  const enabled = config.enrichment.enabled;
  let chat: ChatFn | null = deps.chat ?? null;
  let job: AiProjectBuildJob = {
    status: 'idle',
    startedAt: null,
    finishedAt: null,
    error: null,
    candidateCount: null,
    created: null,
    assigned: null,
  };

  const state = (): AiProjectsState => ({
    enabled,
    disabledReason: enabled ? null : config.enrichment.disabledReason,
    job,
    minItems: AI_PROJECT_MIN_ITEMS,
  });

  app.get('/api/ai-projects', (c) => c.json(state()));

  app.post('/api/ai-projects/build', (c) => {
    if (!enabled) {
      return c.json({ error: 'AI enrichment is not enabled on this server (set ENRICH_ENABLED and the ENRICH_* settings)' }, 409);
    }
    if (job.status === 'running') return c.json({ error: 'A build is already in progress' }, 409);

    chat ??= createChatClient(config.enrichment);
    job = {
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      candidateCount: null,
      created: null,
      assigned: null,
    };
    const run = job;
    void buildAiProjects(repo, chat, { chat: buildChatOptions(config.enrichment) })
      .then((result) => {
        console.log(`[ai-projects] build read ${result.candidateCount} item(s), made ${result.created} project(s), put in ${result.assigned} item(s)`);
        job = { ...run, status: 'done', finishedAt: new Date().toISOString(), ...result };
        // The new projects get their icons now rather than at the next round.
        if (result.created > 0) void deps.embeddingWorker?.pickProjectIcons(ICON_WAIT_MS);
      })
      .catch((err: unknown) => {
        const error =
          err instanceof NotEnoughItemsError
            ? `読めるアイテムが ${err.count} 件しかありません（${MIN_BUILD_CANDIDATES} 件以上必要です）。`
            : (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_CHARS);
        console.error(`[ai-projects] build failed: ${error}`);
        job = { ...run, status: 'failed', finishedAt: new Date().toISOString(), error };
      });
    return c.json(state(), 202);
  });

  app.post('/api/projects/:slug/adopt', (c) => {
    const project = repo.projects.adoptProject(c.req.param('slug'));
    if (!project) return c.json({ error: 'No AI project with this slug' }, 404);
    return c.json(project);
  });
}
