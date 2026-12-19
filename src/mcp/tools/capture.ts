/** vault_fetch_url. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { xFetchOptions } from '../../config.js';
import { fetchForCapture } from '../../services/capture.js';
import { FetchTargetSchema } from '../../validation/schemas.js';
import type { McpContext } from '../context.js';

export function registerCaptureTools(server: McpServer, { repo, config, deps }: McpContext): void {
  // 1. Fetch URL (Upgraded X-Thread + GitHub / HF / Web with SSRF protection)
  server.registerTool(
    'vault_fetch_url',
    {
      title: 'Fetch X Post/Thread or Web URL',
      description:
        'Fetches an X (Twitter) post/thread OR a GitHub repo / Hugging Face model / general web page. For X it reads, in order, the official X API (when the server has X_API_BEARER_TOKEN: self-thread, quoted posts, photos, note tweets), api.fxtwitter.com (when allowed: the same plus X Article text), then X oEmbed (always available, text only); data.source and notes tell which one answered and what is missing. Also checks if the URL or any linked URLs already exist in the vault and returns structured rawMetadata ready for vault_save_item.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: {
        url: FetchTargetSchema.describe(
          'X status URL, numeric post ID, GitHub URL, Hugging Face URL, or any http(s) web URL'
        ),
        mode: z
          .enum(['thread', 'post'])
          .optional()
          .describe('For X URLs: "thread" (default, full thread + quotes + long-form) or "post" (fast single post)'),
        downloadMedia: z
          .boolean()
          .optional()
          .describe('For X URLs: download photo attachments locally (default false)'),
        allowFxTwitterFallback: z
          .boolean()
          .optional()
          .describe(
            'Allow the third-party api.fxtwitter.com (photos, the rest of the thread, quoted posts, long text) when there is no X API token or the X API fails; without it only X oEmbed (text only) is left. Defaults to the server config (ALLOW_FXTWITTER_FALLBACK, off by default)'
          ),
      },
    },
    async ({ url, mode, downloadMedia, allowFxTwitterFallback }) => {
      try {
        const result = await fetchForCapture(repo, url, {
          mode: mode ?? 'thread',
          downloadMedia: downloadMedia ?? false,
          ...xFetchOptions(config),
          allowFxTwitterFallback: allowFxTwitterFallback ?? config.allowFxTwitterFallback,
          fxtwitterDeclined: allowFxTwitterFallback === false && config.allowFxTwitterFallback,
          mediaDir: config.mediaDir,
        }, deps.fetchTarget);
        const { rawMetadata } = result;

        if (result.type === 'x_thread') {
          const summary = {
            type: 'x_thread',
            source: result.data.source,
            canonicalUrl: result.data.canonicalUrl,
            author: result.data.author ? `@${result.data.author}` : null,
            alreadySavedInVault: result.existingItem
              ? {
                  id: result.existingItem.id,
                  title: result.existingItem.title,
                  memo: result.existingItem.memo,
                }
              : null,
            linkedItemsAlreadyInVault: result.existingLinkedItems.map((i) => ({
              id: i.id,
              kind: i.kind,
              title: i.title,
              url: i.url,
            })),
            externalLinks: result.data.externalLinks,
            diagnostics: result.data.diagnostics,
            notes: result.data.notes,
            rawMetadata,
            suggestedDraft: result.data.suggestedDraft,
            digest: result.data.digest,
          };
          return {
            content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
          };
        }

        const summary = {
          type: 'web',
          source: result.data.source,
          url: result.data.url,
          title: result.data.title,
          author: result.data.author,
          sourceDate: result.data.sourceDate,
          alreadySavedInVault: result.existingItem
            ? {
                id: result.existingItem.id,
                title: result.existingItem.title,
                memo: result.existingItem.memo,
              }
            : null,
          linkedItemsAlreadyInVault: result.existingLinkedItems.map((i) => ({
            id: i.id,
            kind: i.kind,
            title: i.title,
            url: i.url,
          })),
          metadata: result.data.metadata,
          rawMetadata,
          externalLinks: result.data.externalLinks,
          suggestedDraft: result.data.suggestedDraft,
          content: result.data.content,
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `Failed to fetch URL: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    }
  );
}
