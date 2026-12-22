import { Hono } from 'hono';
import type { AppConfig } from '../config.js';
import type { VaultRepository } from '../db/vault.js';
import { createEmbeddingClient } from '../embedding/client.js';
import { SemanticSearch } from '../embedding/search.js';
import { handleError } from './http.js';
import { installSecurity } from './middleware/security.js';
import { registerBackupRoutes } from './routes/backup.js';
import { registerCaptureRoutes } from './routes/capture.js';
import { registerEmbeddingRoutes } from './routes/embeddings.js';
import { registerEnrichmentRoutes } from './routes/enrichment.js';
import { registerImageDescriptionRoutes } from './routes/imageDescriptions.js';
import { registerImageRoutes } from './routes/images.js';
import { registerShareRoutes } from './routes/share.js';
import type { AppDeps, RouteContext } from './routes/context.js';
import { registerItemsRoutes } from './routes/items.js';
import { registerMcpRoutes } from './routes/mcp.js';
import { registerMediaRoutes } from './routes/media.js';
import { registerMetaRoutes } from './routes/meta.js';
import { registerProjectsRoutes } from './routes/projects.js';
import { registerAiProjectRoutes } from './routes/aiProjects.js';
import { registerRecommendationRoutes } from './routes/recommendations.js';
import { registerWebRoutes } from './routes/web.js';

export { isLoopbackHost, verifyApiToken } from './middleware/security.js';

export function createApp(repo: VaultRepository, config: AppConfig, deps: AppDeps = {}): Hono {
  const app = new Hono();
  const semantic =
    deps.semantic !== undefined
      ? deps.semantic
      : config.embedding.enabled
        ? new SemanticSearch(repo, deps.embed ?? createEmbeddingClient(config.embedding), config.embedding)
        : null;
  const ctx: RouteContext = { repo, config, deps: { ...deps, semantic } };

  installSecurity(app, config);
  app.onError(handleError);

  // Order matters: the web UI catch-all must come last.
  registerMetaRoutes(app, ctx);
  registerItemsRoutes(app, ctx);
  registerEnrichmentRoutes(app, ctx);
  registerEmbeddingRoutes(app, ctx);
  registerImageRoutes(app, ctx);
  registerImageDescriptionRoutes(app, ctx);
  registerProjectsRoutes(app, ctx);
  registerAiProjectRoutes(app, ctx);
  registerRecommendationRoutes(app, ctx);
  registerShareRoutes(app, ctx);
  registerCaptureRoutes(app, ctx);
  registerBackupRoutes(app, ctx);
  registerMcpRoutes(app, ctx);
  registerMediaRoutes(app, ctx);
  registerWebRoutes(app, ctx);

  return app;
}
