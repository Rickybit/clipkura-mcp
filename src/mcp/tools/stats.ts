/** Vault stats and tags. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpContext } from '../context.js';

export function registerStatsTools(server: McpServer, { repo }: McpContext): void {
  // 15. List tags & stats
  server.registerTool(
    'vault_list_tags',
    {
      title: 'List Tags & Stats',
      description: 'Returns vault summary stats and all tags sorted by item count.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        limit: z.number().int().min(1).max(500).optional(),
      },
    },
    async ({ limit }) => {
      const stats = repo.getStats();
      const tags = repo.listTags().slice(0, limit ?? 100);
      return {
        content: [{ type: 'text', text: JSON.stringify({ stats, tags }, null, 2) }],
      };
    }
  );
}
