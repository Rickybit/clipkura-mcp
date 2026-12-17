import type { AppConfig } from '../config.js';
import type { VaultRepository } from '../db/vault.js';
import type { SemanticSearch } from '../embedding/search.js';
import type { CaptureDeps } from '../services/capture.js';

/** What createVaultMcpServer may be given besides the vault: fetchers, and AI search when it is on. */
export interface McpDeps extends CaptureDeps {
  semantic?: SemanticSearch | null;
}

/** What every MCP tool/resource module gets from createVaultMcpServer. */
export interface McpContext {
  repo: VaultRepository;
  config: AppConfig;
  deps: McpDeps;
}
