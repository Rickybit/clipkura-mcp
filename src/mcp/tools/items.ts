/** Saving, updating, deleting, searching and reading items. */
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { keywordInsteadOfSemantic } from '../../embedding/search.js';
import { saveItem } from '../../services/save-item.js';
import { updateItem } from '../../services/update-item.js';
import type { ItemKind, ItemStatus } from '../../types.js';
import {
  ItemKindSchema,
  ItemStatusSchema,
  LinkRelationSchema,
  OptionalSafeHttpUrlSchema,
  PairedIdeaInputSchema,
  ProjectRoleSchema,
} from '../../validation/schemas.js';
import type { McpContext } from '../context.js';

/**
 * The videos of an item, for an agent that wants to see one: agents look at
 * frames, so they get where to take the file from, not the file.
 */
function videosForAgents(repo: McpContext['repo'], mediaDir: string, itemId: number) {
  return repo.media.storedImages(itemId).flatMap(({ video }) =>
    video
      ? [{ seconds: video.seconds, bestQualityUrl: video.bestUrl, savedCopyOnServer: video.file ? path.join(mediaDir, video.file) : null }]
      : []
  );
}

export function registerItemTools(server: McpServer, { repo, config, deps }: McpContext): void {
  // 2. Save item (+ optional paired idea, rawMetadata & incremental auto-linking)
  server.registerTool(
    'vault_save_item',
    {
      title: 'Save Item to Vault',
      description:
        'Saves a tweet, article, or idea into ClipKura. Supports deduplication by URL (and full upsert via updateIfUrlExists), rawMetadata persistence, tagging, assigning to projects, linking to related items, incremental URL auto-linking, and optionally creating a paired linked idea in one step.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        kind: ItemKindSchema.describe('Item type: tweet, article, or idea'),
        title: z.string().trim().min(1).describe('Concise, searchable title (Japanese preferred)'),
        body: z.string().describe('Detailed summary, technical specs, quotes, caveats, and URLs'),
        url: OptionalSafeHttpUrlSchema.describe('Source http(s) URL (null for standalone ideas)'),
        author: z.string().nullable().optional().describe('Author name or @handle'),
        memo: z
          .string()
          .nullable()
          .optional()
          .describe('Short personal action/context memo (e.g. "自作キーボードの参考に")'),
        sourceDate: z.string().nullable().optional().describe('Original publication date YYYY-MM-DD'),
        status: ItemStatusSchema.optional().describe('Status: inbox, active, reference, done, archived'),
        tags: z.array(z.string()).optional().describe('Tags for filtering and discovery'),
        rawMetadata: z
          .record(z.string(), z.unknown())
          .nullable()
          .optional()
          .describe('Structured metadata from vault_fetch_url (stars, diagnostics, externalLinks, etc.)'),
        projectSlugs: z
          .array(
            z.object({
              slug: z.string().trim().min(1),
              role: ProjectRoleSchema.optional(),
              note: z.string().nullable().optional(),
            })
          )
          .optional()
          .describe('Assign this item to one or more existing projects'),
        relatedItemIds: z
          .array(
            z.object({
              targetId: z.number().int().positive(),
              relation: LinkRelationSchema.optional(),
              note: z.string().nullable().optional(),
            })
          )
          .optional()
          .describe('Explicit links to existing vault items'),
        updateIfUrlExists: z
          .boolean()
          .optional()
          .describe(
            'If true and canonical URL already exists, update existing item (including kind, rawMetadata, projects, links, and pairedIdea) instead of returning duplicate_exists'
          ),
        pairedIdea: PairedIdeaInputSchema.optional().describe(
          'Optionally create a linked kind="idea" item inspired_by this saved item'
        ),
      },
    },
    async (args) => {
      try {
        const outcome = saveItem(repo, {
          kind: args.kind as ItemKind,
          title: args.title,
          body: args.body,
          url: args.url,
          author: args.author,
          memo: args.memo,
          sourceDate: args.sourceDate,
          status: args.status as ItemStatus | undefined,
          tags: args.tags,
          rawMetadata: args.rawMetadata,
          projectSlugs: args.projectSlugs,
          relatedItemIds: args.relatedItemIds,
          pairedIdea: args.pairedIdea,
          updateIfUrlExists: args.updateIfUrlExists,
        });

        if (outcome.status === 'duplicate_exists') {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    status: 'duplicate_exists',
                    message: `An item with this URL already exists (id=${outcome.existingItem.id}). Pass updateIfUrlExists=true or call vault_update_item to modify it.`,
                    existingItem: outcome.existingItem,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  status: outcome.status,
                  item: outcome.item,
                  pairedIdea: outcome.pairedIdea,
                  ...(outcome.warnings.length > 0 ? { warnings: outcome.warnings } : {}),
                },
                null,
                2
              ),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `Failed to save item: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    }
  );

  // 3. Update item
  server.registerTool(
    'vault_update_item',
    {
      title: 'Update Vault Item',
      description: 'Updates title, body, memo, tags, status, url, or rawMetadata of an existing vault item.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        id: z.number().int().positive(),
        kind: ItemKindSchema.optional(),
        title: z.string().trim().min(1).optional(),
        body: z.string().optional(),
        url: OptionalSafeHttpUrlSchema,
        author: z.string().nullable().optional(),
        memo: z.string().nullable().optional(),
        sourceDate: z.string().nullable().optional(),
        status: ItemStatusSchema.optional(),
        tags: z.array(z.string()).optional(),
        rawMetadata: z.record(z.string(), z.unknown()).nullable().optional(),
      },
    },
    async ({ id, ...patch }) => {
      try {
        const outcome = updateItem(repo, id, patch);
        if (outcome.status === 'url_conflict') {
          const dup = outcome.existingItem;
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: `Cannot update item #${id}: URL already belongs to item #${dup.id} (${dup.title}).`,
              },
            ],
          };
        }
        if (outcome.status === 'not_found') {
          return { isError: true, content: [{ type: 'text', text: `Item #${id} not found.` }] };
        }
        return {
          content: [{ type: 'text', text: JSON.stringify(outcome.item, null, 2) }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `Failed to update item #${id}: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    }
  );

  // 4. Delete item
  server.registerTool(
    'vault_delete_item',
    {
      title: 'Delete Vault Item',
      description: 'Permanently deletes an item from ClipKura along with its tag/project/link associations.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        id: z.number().int().positive().describe('Vault item ID to delete'),
      },
    },
    async ({ id }) => {
      const ok = repo.deleteItem(id);
      if (!ok) {
        return { isError: true, content: [{ type: 'text', text: `Item #${id} not found.` }] };
      }
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, deletedId: id }) }],
      };
    }
  );

  // 5. Search items
  server.registerTool(
    'vault_search',
    {
      title: 'Search Vault Items',
      description:
        'Full-text Japanese/English search across saved tweets, articles, and ideas with BM25 relevance ranking, match-centered FTS5 snippets, and filters by kind, tags, project, status, author, date range, or updatedSince. With mode "semantic" (AI search, when the server has it on), the query may be a loose description in plain words; items are ranked by closeness in meaning, with keyword hits moved up, and the result says if it fell back to keywords.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe('Search keywords (Japanese or English, space-separated); in semantic mode, a description in plain words'),
        mode: z
          .enum(['keyword', 'semantic'])
          .optional()
          .describe('keyword (default): full-text match. semantic: AI search by meaning (falls back to keyword when off or unreachable)'),
        kind: ItemKindSchema.optional(),
        status: ItemStatusSchema.optional(),
        tags: z.array(z.string()).optional().describe('Require all specified tags'),
        projectSlug: z.string().optional().describe('Filter items assigned to a specific project slug'),
        author: z.string().optional(),
        dateFrom: z.string().optional().describe('YYYY-MM-DD'),
        dateTo: z.string().optional().describe('YYYY-MM-DD'),
        updatedSince: z
          .string()
          .optional()
          .describe('ISO timestamp or YYYY-MM-DD lower bound for items updated at or after this time'),
        hasMemo: z.boolean().optional(),
        sort: z.enum(['relevance', 'newest', 'source_date', 'updated']).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async ({ mode, ...params }) => {
      const searchParams = { ...params, limit: params.limit ?? 20 };
      const result =
        mode === 'semantic'
          ? deps.semantic
            ? await deps.semantic.search(searchParams)
            : keywordInsteadOfSemantic(repo, searchParams)
          : repo.searchItems(searchParams);
      const compact = {
        ...(result.semantic ? { semantic: result.semantic } : {}),
        total: result.total,
        returned: result.items.length,
        items: result.items.map((i) => ({
          id: i.id,
          kind: i.kind,
          status: i.status,
          title: i.title,
          author: i.author,
          sourceDate: i.sourceDate,
          updatedAt: i.updatedAt,
          url: i.url,
          memo: i.memo,
          tags: i.tags,
          projects: i.projects?.map((p) => `${p.slug}:${p.role}`) ?? [],
          linkCount: i.linkCount ?? 0,
          ...(i.score !== undefined ? { score: i.score } : {}),
          snippet:
            i.snippet !== undefined
              ? i.snippet
              : i.body.length > 260
                ? `${i.body.slice(0, 260)}...`
                : i.body,
        })),
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(compact, null, 2) }],
      };
    }
  );

  // 6. Get full item detail
  server.registerTool(
    'vault_get_item',
    {
      title: 'Get Full Vault Item',
      description: 'Retrieves full body, metadata, project assignments, and linked items by item ID or URL. imageDescription, when present, says what the item\'s saved images show (written by an AI from the images, or by the user). videos, when present, lists the videos of the post: to look at one, download bestQualityUrl to a temporary folder, extract frames (e.g. with ffmpeg), and delete the download when done; if the post is gone from X, use savedCopyOnServer, a small copy on the machine ClipKura runs on (never delete that one).',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        id: z.number().int().positive().optional(),
        url: z.string().optional(),
      },
    },
    async ({ id, url }) => {
      let targetId = id;
      if (!targetId && url) {
        const found = repo.findByUrl(url);
        if (found) targetId = found.id;
      }
      if (!targetId) {
        return { isError: true, content: [{ type: 'text', text: 'Provide either id or a saved url.' }] };
      }
      const detail = repo.getItemById(targetId);
      if (!detail) {
        return { isError: true, content: [{ type: 'text', text: `Item #${targetId} not found.` }] };
      }
      const image = repo.imageDescriptions.get(targetId);
      const videos = videosForAgents(repo, config.mediaDir, targetId);
      const result = {
        ...detail,
        ...(image?.text ? { imageDescription: { text: image.text, writtenBy: image.edited ? 'user' : 'ai' } } : {}),
        ...(videos.length > 0 ? { videos } : {}),
      };
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }
  );
}
