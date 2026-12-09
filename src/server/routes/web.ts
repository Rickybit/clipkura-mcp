/** The built Vite bundle in web/dist, with SPA fallback. Registered last. */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Hono } from 'hono';
import { mimeTypeFor, resolveSafeChildFile } from '../static-files.js';
import type { RouteContext } from './context.js';

export function registerWebRoutes(app: Hono, { config }: RouteContext): void {
  // --- Static Web UI (built Vite bundle in web/dist) -------------------------
  const webDistDir = path.resolve(config.packageRoot, 'web/dist');
  app.get('*', async (c) => {
    if (c.req.path.startsWith('/api/') || c.req.path === '/mcp') {
      return c.json({ error: 'Not found' }, 404);
    }
    if (!(await pathExists(webDistDir))) {
      return c.html(
        `<!doctype html><html><body style="font-family:sans-serif;padding:2rem">
         <h1>ClipKura API is running</h1>
         <p>Web UI is not built yet. Run <code>npm run build:web</code> or <code>npm run dev:web</code>.</p>
         <p>API Health: <a href="/api/health">/api/health</a> | MCP Endpoint: <code>/mcp</code></p>
         </body></html>`
      );
    }
    const reqPath = c.req.path === '/' ? 'index.html' : c.req.path.replace(/^\/+/, '');
    const file = await resolveSafeChildFile(webDistDir, reqPath);
    if (file.status === 'forbidden') {
      return c.text('Forbidden', 403);
    }
    if (file.status === 'ok') {
      return c.body(file.stream, 200, {
        'content-type': mimeTypeFor(file.filePath),
        'content-length': String(file.size),
      });
    }
    // SPA fallback: unknown paths get the app shell.
    try {
      return c.html(await fs.readFile(path.join(webDistDir, 'index.html'), 'utf8'));
    } catch {
      return c.text('Not found', 404);
    }
  });
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
