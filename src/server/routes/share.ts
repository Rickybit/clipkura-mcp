/** Sharing: turn a project or some tags into a self-contained HTML page. */
import type { Hono } from 'hono';
import { z } from 'zod';
import { MAX_SHARE_TAGS, buildShareBundle } from '../../share/bundle.js';
import { renderShareHtml, shareFilename } from '../../share/render.js';
import { parseBodyWithSchema } from '../http.js';
import type { RouteContext } from './context.js';

const ShareRequestSchema = z.object({
  source: z.discriminatedUnion('type', [
    z.object({ type: z.literal('project'), slug: z.string().trim().min(1).max(200) }),
    z.object({ type: z.literal('tags'), tags: z.array(z.string().max(100)).min(1).max(MAX_SHARE_TAGS) }),
  ]),
  options: z
    .object({
      includeIdeaBody: z.boolean().optional(),
      includeImportedBody: z.boolean().optional(),
      includeMemo: z.boolean().optional(),
      title: z.string().max(200).optional(),
      note: z.string().max(2000).optional(),
    })
    .optional(),
});

export function registerShareRoutes(app: Hono, { repo }: RouteContext): void {
  /** Builds the page and returns it with its file name; nothing is stored or sent anywhere. */
  app.post('/api/share/render', async (c) => {
    const body = await parseBodyWithSchema(c, ShareRequestSchema);
    const result = buildShareBundle(repo, body.source, body.options ?? {});
    if (result.status === 'not_found') return c.json({ error: result.message }, 404);
    if (result.status !== 'ok') return c.json({ error: result.message }, 422);
    return c.json({
      filename: shareFilename(result.bundle),
      itemCount: result.bundle.itemCount,
      html: renderShareHtml(result.bundle),
    });
  });
}
