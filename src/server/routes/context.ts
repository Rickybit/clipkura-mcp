import type { AppConfig } from '../../config.js';
import type { VaultRepository } from '../../db/vault.js';
import type { CaptureDeps } from '../../services/capture.js';

/** What every route module gets from createApp. */
export interface RouteContext {
  repo: VaultRepository;
  config: AppConfig;
  deps: CaptureDeps;
}
