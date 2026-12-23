/** Downloaded media files (auth-protected, traversal-hardened), streamed from disk. */
import type { Hono } from 'hono';
import { mimeTypeFor, parseByteRange, resolveSafeChildFile } from '../static-files.js';
import type { RouteContext } from './context.js';

export function registerMediaRoutes(app: Hono, { config }: RouteContext): void {
  // --- Local Media Serving (Auth-Protected + Path-Traversal Hardened) --------
  app.get('/media/*', async (c) => {
    const rel = c.req.path.replace(/^\/media\//, '');
    const file = await resolveSafeChildFile(config.mediaDir, rel);
    if (file.status === 'forbidden') {
      return c.text('Forbidden', 403);
    }
    if (file.status === 'not_found') {
      return c.text('Not found', 404);
    }
    const headers = {
      'content-type': mimeTypeFor(file.filePath),
      'accept-ranges': 'bytes',
      'cache-control': config.apiToken ? 'private, max-age=86400' : 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
    };
    const range = parseByteRange(c.req.header('range'), file.size);
    if (range === 'unsatisfiable') {
      return c.body(null, 416, { 'content-range': `bytes */${file.size}` });
    }
    if (range) {
      return c.body(file.part(range.start, range.end), 206, {
        ...headers,
        'content-length': String(range.end - range.start + 1),
        'content-range': `bytes ${range.start}-${range.end}/${file.size}`,
      });
    }
    return c.body(file.stream, 200, { ...headers, 'content-length': String(file.size) });
  });
}
