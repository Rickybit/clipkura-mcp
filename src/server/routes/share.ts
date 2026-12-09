/** Sharing: a project or some tags as an HTML file, or as a time-limited link on GitHub Pages. */
import type { Hono } from 'hono';
import { z } from 'zod';
import { MAX_SHARE_TAGS, buildShareBundle } from '../../share/bundle.js';
import { createGitHubPublisher } from '../../share/github.js';
import {
  SHARE_LINK_DAYS,
  publishShareLink,
  revokeShareLink,
  shareLinksState,
  type ShareLinkDays,
} from '../../share/links.js';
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

const PublishRequestSchema = ShareRequestSchema.extend({
  days: z
    .number()
    .refine((d): d is ShareLinkDays => (SHARE_LINK_DAYS as readonly number[]).includes(d), {
      message: `days must be one of ${SHARE_LINK_DAYS.join(', ')}`,
    }),
});

export function registerShareRoutes(app: Hono, { repo, config }: RouteContext): void {
  const publisher = config.share.enabled ? createGitHubPublisher(config.share) : null;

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

  app.get('/api/shares', (c) => c.json(shareLinksState(repo, config.share)));

  /** Publishes an encrypted page and returns the link (key included). */
  app.post('/api/shares', async (c) => {
    if (!publisher) return c.json({ error: 'Share links are not enabled on this server' }, 409);
    const body = await parseBodyWithSchema(c, PublishRequestSchema);
    const result = await publishShareLink(repo, publisher, config.share, body.source, body.options ?? {}, body.days as ShareLinkDays);
    if (result.status === 'ok') return c.json({ share: result.share }, 201);
    if (result.status === 'not_found') return c.json({ error: result.message }, 404);
    if (result.status === 'publish_failed') return c.json({ error: result.message }, 502);
    return c.json({ error: result.message }, 422);
  });

  /** Takes a link down before its end date. */
  app.delete('/api/shares/:id', async (c) => {
    if (!publisher) return c.json({ error: 'Share links are not enabled on this server' }, 409);
    const id = c.req.param('id') ?? '';
    if (!/^[0-9a-f]{24}$/.test(id)) return c.json({ error: 'Invalid ID' }, 400);
    const result = await revokeShareLink(repo, publisher, id);
    if (result.status === 'not_found') return c.json({ error: 'Not found or already removed' }, 404);
    if (result.status === 'publish_failed') return c.json({ error: result.message }, 502);
    return c.json({ share: result.share });
  });
}
