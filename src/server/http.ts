/**
 * Request parsing and error mapping shared by the REST routes: size-limited
 * JSON bodies, Zod validation with readable issues, path/query parameters, and
 * the error handler that keeps raw SQLite errors and stack traces out of responses.
 */
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ZodError, type ZodTypeAny, type z } from 'zod';

export const MAX_JSON_BODY_BYTES = 1 * 1024 * 1024; // 1MB
export const MAX_IMPORT_BODY_BYTES = 15 * 1024 * 1024; // 15MB

export class HttpError extends Error {
  constructor(
    public readonly status: ContentfulStatusCode,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
  }
}

export async function readBodyBytesWithLimit(req: Request, maxBytes: number): Promise<Uint8Array> {
  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new HttpError(413, `Payload too large (limit: ${maxBytes} bytes)`);
    }
  }

  if (!req.body) {
    return new Uint8Array(0);
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new HttpError(413, `Payload too large (limit: ${maxBytes} bytes)`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function parseJsonWithLimit(c: Context, maxBytes = MAX_JSON_BODY_BYTES): Promise<unknown> {
  const bytes = await readBodyBytesWithLimit(c.req.raw, maxBytes);
  const text = new TextDecoder('utf-8').decode(bytes);
  if (!text.trim()) {
    throw new HttpError(400, 'Request body cannot be empty');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Malformed JSON payload');
  }
}

export async function parseBodyWithSchema<T extends ZodTypeAny>(
  c: Context,
  schema: T,
  maxBytes = MAX_JSON_BODY_BYTES
): Promise<z.infer<T>> {
  const raw = await parseJsonWithLimit(c, maxBytes);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({
      path: i.path.join('.') || 'body',
      message: i.message,
    }));
    const summary = issues.map((i) => `${i.path}: ${i.message}`).join('; ');
    throw new HttpError(400, `Validation error: ${summary}`, issues);
  }
  return parsed.data;
}

export function parsePositiveIntParam(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function parseOptionalBoolQuery(raw: string | undefined): boolean | undefined {
  if (raw === undefined || raw === '') return undefined;
  const v = raw.trim().toLowerCase();
  if (v === 'true' || v === '1') return true;
  if (v === 'false' || v === '0') return false;
  return undefined;
}

/** app.onError handler: known errors become 4xx JSON, anything else a bare 500. */
export function handleError(err: Error, c: Context): Response {
  if (err instanceof HttpError) {
    return c.json(
      { error: err.message, ...(err.details !== undefined ? { issues: err.details } : {}) },
      err.status
    );
  }
  if (err instanceof ZodError) {
    const issues = err.issues.map((i) => ({
      path: i.path.join('.') || 'body',
      message: i.message,
    }));
    return c.json({ error: 'Validation error', issues }, 400);
  }
  if (err instanceof SyntaxError) {
    return c.json({ error: 'Malformed JSON payload' }, 400);
  }

  const msg = err instanceof Error ? err.message : String(err);
  if (/UNIQUE constraint failed/i.test(msg)) {
    return c.json({ error: 'Resource conflict: duplicate entry' }, 409);
  }
  if (/FOREIGN KEY constraint failed/i.test(msg)) {
    return c.json({ error: 'Referenced resource not found' }, 400);
  }
  if (/Related target item #\d+ not found/i.test(msg)) {
    return c.json({ error: msg }, 404);
  }
  if (/Sample data can only be loaded/i.test(msg)) {
    return c.json({ error: msg }, 409);
  }
  if (/Invalid URL syntax|Unsupported URL scheme/i.test(msg)) {
    return c.json({ error: msg }, 400);
  }

  console.error('[ClipKura] Unhandled server error:', err);
  return c.json({ error: 'Internal server error' }, 500);
}
