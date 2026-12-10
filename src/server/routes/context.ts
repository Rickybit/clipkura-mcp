import type { AppConfig } from '../../config.js';
import type { VaultRepository } from '../../db/vault.js';
import type { ChatFn } from '../../enrichment/client.js';
import type { Recommender } from '../../recommend/service.js';
import type { CaptureDeps } from '../../services/capture.js';

/** Injectable dependencies (tests replace the network-facing ones). */
export interface AppDeps extends CaptureDeps {
  /** Chat client for project proposals; built from ENRICH_* when absent. */
  chat?: ChatFn;
  /** The server's recommender (shared with its daily schedule); routes make their own when absent. */
  recommender?: Recommender;
}

/** What every route module gets from createApp. */
export interface RouteContext {
  repo: VaultRepository;
  config: AppConfig;
  deps: AppDeps;
}
