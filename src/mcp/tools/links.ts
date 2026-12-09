/** Linking and unlinking items. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { LinkRelation } from '../../types.js';
import { LinkRelationSchema } from '../../validation/schemas.js';
import type { McpContext } from '../context.js';

export function registerLinkTools(server: McpServer, { repo }: McpContext): void {
  // 7. Link two items
  server.registerTool(
    'vault_link_items',
    {
      title: 'Link Two Vault Items',
      description:
        'Creates a typed relationship between two existing items (e.g. an idea inspired_by a tweet, or a decision supersedes an earlier item).',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        sourceId: z.number().int().positive(),
        targetId: z.number().int().positive(),
        relation: LinkRelationSchema.optional().describe('Default: related'),
        note: z.string().nullable().optional(),
      },
    },
    async ({ sourceId, targetId, relation, note }) => {
      if (sourceId === targetId) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Cannot link an item to itself.' }],
        };
      }
      const source = repo.getItemById(sourceId);
      const target = repo.getItemById(targetId);
      if (!source || !target) {
        const missing = [!source ? `#${sourceId}` : null, !target ? `#${targetId}` : null]
          .filter(Boolean)
          .join(', ');
        return {
          isError: true,
          content: [{ type: 'text', text: `Cannot link items: missing item(s) ${missing}.` }],
        };
      }
      const links = repo.linkItems(sourceId, targetId, (relation ?? 'related') as LinkRelation, note ?? null);
      return { content: [{ type: 'text', text: JSON.stringify({ sourceId, targetId, links }, null, 2) }] };
    }
  );

  // 8. Unlink two items (with permanent auto-link suppression)
  server.registerTool(
    'vault_unlink_items',
    {
      title: 'Unlink Two Vault Items',
      description:
        'Removes a link between two items and records bidirectional suppression so auto-linking will not resurrect it.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        sourceId: z.number().int().positive(),
        targetId: z.number().int().positive(),
        relation: LinkRelationSchema.optional().describe(
          'Optional specific relation to delete; omit to remove all links between the two items'
        ),
      },
    },
    async ({ sourceId, targetId, relation }) => {
      const ok = repo.unlinkItems(sourceId, targetId, relation as LinkRelation | undefined);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ ok, sourceId, targetId, relation: relation ?? 'all', suppressedAutoLink: true }),
          },
        ],
      };
    }
  );
}
