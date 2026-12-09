import type { AppConfig } from '../config.js';
import type { VaultRepository } from '../db/vault.js';
import type { CaptureDeps } from '../services/capture.js';

/** What every MCP tool/resource module gets from createVaultMcpServer. */
export interface McpContext {
  repo: VaultRepository;
  config: AppConfig;
  deps: CaptureDeps;
}
