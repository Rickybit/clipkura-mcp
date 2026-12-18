import type { AppConfig } from '../../config.js';
import type { VaultRepository } from '../../db/vault.js';
import type { EmbedFn } from '../../embedding/client.js';
import type { SemanticSearch } from '../../embedding/search.js';
import type { EmbeddingWorker } from '../../embedding/worker.js';
import type { ChatFn } from '../../enrichment/client.js';
import type { Recommender } from '../../recommend/service.js';
import type { CaptureDeps } from '../../services/capture.js';

/** Injectable dependencies (tests replace the network-facing ones). */
export interface AppDeps extends CaptureDeps {
  /** Chat client for the one-time build of AI projects; built from ENRICH_* when absent. */
  chat?: ChatFn;
  /** The server's recommender (shared with its daily schedule); routes make their own when absent. */
  recommender?: Recommender;
  /** Embeddings client for AI search; built from EMBED_* when absent (tests pass a fake). */
  embed?: EmbedFn;
  /** AI search, shared by the REST routes and /mcp; createApp makes one when EMBED_ENABLED is on. */
  semantic?: SemanticSearch | null;
  /** The server's vector maker, for its status and to run soon after a save. */
  embeddingWorker?: EmbeddingWorker | null;
}

/** What every route module gets from createApp. */
export interface RouteContext {
  repo: VaultRepository;
  config: AppConfig;
  deps: AppDeps;
}
