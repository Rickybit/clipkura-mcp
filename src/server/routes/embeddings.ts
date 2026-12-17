/** AI search: whether it is on, which model, and how many items have their vector yet. */
import type { Hono } from 'hono';
import { findPending } from '../../embedding/worker.js';
import type { EmbeddingStatus } from '../../types.js';
import type { RouteContext } from './context.js';

export function registerEmbeddingRoutes(app: Hono, { repo, config, deps }: RouteContext): void {
  app.get('/api/embeddings/status', (c) => {
    const { enabled, disabledReason } = config.embedding;
    if (!enabled) {
      const off: EmbeddingStatus = { enabled, disabledReason, model: null, embedded: 0, pending: 0, total: 0, lastError: null, lastSuccessAt: null };
      return c.json(off);
    }
    const worker = deps.embeddingWorker ?? null;
    const status = worker?.status() ?? { model: config.embedding.model, lastError: null, lastSuccessAt: null };
    const progress = worker
      ? worker.progress()
      : (() => {
          const { pending, total } = findPending(repo, config.embedding, status.model);
          return { embedded: total - pending.length, pending: pending.length, total };
        })();
    const on: EmbeddingStatus = { enabled, disabledReason: null, ...status, ...progress };
    return c.json(on);
  });
}
