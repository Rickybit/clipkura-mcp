import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AppConfig } from '../config.js';
import type { VaultRepository } from '../db/vault.js';
import type { CaptureDeps } from '../services/capture.js';
import type { McpContext } from './context.js';
import { registerPrompts } from './prompts.js';
import { registerResources } from './resources.js';
import { registerCaptureTools } from './tools/capture.js';
import { registerItemTools } from './tools/items.js';
import { registerLinkTools } from './tools/links.js';
import { registerProjectTools } from './tools/projects.js';
import { registerStatsTools } from './tools/stats.js';

export function createVaultMcpServer(
  repo: VaultRepository,
  config: AppConfig,
  deps: CaptureDeps = {}
): McpServer {
  const server = new McpServer({
    name: 'clipkura',
    version: '0.2.1',
  });
  const ctx: McpContext = { repo, config, deps };

  // Registration order is the order clients list tools in.
  registerCaptureTools(server, ctx);
  registerItemTools(server, ctx);
  registerLinkTools(server, ctx);
  registerProjectTools(server, ctx);
  registerStatsTools(server, ctx);
  registerResources(server, ctx);
  registerPrompts(server);

  return server;
}
