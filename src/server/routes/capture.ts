/** Fetching a URL for the capture flow. */
import type { Hono } from 'hono';
import { fetchForCapture } from '../../services/capture.js';
import { FetchBodySchema } from '../../validation/schemas.js';
import { MAX_JSON_BODY_BYTES, parseBodyWithSchema } from '../http.js';
import type { RouteContext } from './context.js';

export function registerCaptureRoutes(app: Hono, { repo, config, deps }: RouteContext): void {
  // --- Smart URL Fetcher (X-Thread + Web) ------------------------------------
  app.post('/api/fetch', async (c) => {
    const body = await parseBodyWithSchema(c, FetchBodySchema, MAX_JSON_BODY_BYTES);
    try {
      const result = await fetchForCapture(repo, body.url, {
        mode: body.mode ?? 'thread',
        downloadMedia: body.downloadMedia ?? false,
        allowFxTwitterFallback: body.allowFxTwitterFallback ?? config.allowFxTwitterFallback,
        mediaDir: config.mediaDir,
      }, deps.fetchTarget);
      return c.json(result);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        422
      );
    }
  });
}
