/**
 * Minimal client for an OpenAI-compatible embeddings endpoint (POST {base}/embeddings):
 * ClipKura's own embedding server on a Jetson (embed-server/), a local Ollama, or a hosted API.
 */
import type { EmbeddingConfig } from '../config.js';

export interface EmbedResult {
  /** The model that made the vectors, as the server names it (the configured one when it does not say). */
  model: string;
  /** One unit-length vector per text, in the order the texts were given. */
  vectors: Float32Array[];
}

/** Turns texts into vectors. Throws EmbeddingApiError on any failure. */
export type EmbedFn = (texts: string[], options?: { signal?: AbortSignal; timeoutMs?: number }) => Promise<EmbedResult>;

export class EmbeddingApiError extends Error {}

const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
const MAX_ERROR_EXCERPT = 200;

/** Keeps the key out of anything that might end up in a log or a response. */
function redact(text: string, secret: string): string {
  return secret ? text.split(secret).join('[redacted]') : text;
}

/** Scales a vector to length 1, so that the dot product of two vectors is their cosine similarity. */
export function normalize(values: ArrayLike<number>): Float32Array {
  const out = Float32Array.from(values);
  let sum = 0;
  for (const v of out) sum += v * v;
  const norm = Math.sqrt(sum);
  if (norm > 0) for (let i = 0; i < out.length; i += 1) out[i] /= norm;
  return out;
}

export function createEmbeddingClient(
  config: Pick<EmbeddingConfig, 'baseUrl' | 'apiKey' | 'model' | 'timeoutMs'>,
  fetchImpl: typeof fetch = fetch
): EmbedFn {
  const endpoint = `${config.baseUrl}/embeddings`;

  return async (texts, options = {}) => {
    if (texts.length === 0) return { model: config.model, vectors: [] };
    const timeout = AbortSignal.timeout(options.timeoutMs ?? config.timeoutMs);
    const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
    if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;

    let res: Response;
    try {
      res = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: config.model, input: texts, encoding_format: 'float' }),
        // A redirect could carry the key to another host; the endpoint is fixed, so refuse.
        redirect: 'error',
        signal,
      });
    } catch (err) {
      if (options.signal?.aborted) throw err;
      const reason = timeout.aborted ? 'timed out' : err instanceof Error ? err.message : String(err);
      throw new EmbeddingApiError(redact(`request failed: ${reason}`, config.apiKey));
    }

    const text = await readCapped(res);
    if (!res.ok) {
      let detail = '';
      try {
        const parsed = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
        const msg = typeof parsed.error === 'string' ? parsed.error : (parsed.error?.message ?? parsed.message);
        if (typeof msg === 'string') detail = msg;
      } catch {
        detail = text;
      }
      detail = redact(detail.replace(/\s+/g, ' ').trim().slice(0, MAX_ERROR_EXCERPT), config.apiKey);
      throw new EmbeddingApiError(`HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    }

    let body: { model?: unknown; data?: Array<{ index?: unknown; embedding?: unknown }> };
    try {
      body = JSON.parse(text);
    } catch {
      throw new EmbeddingApiError('response is not JSON');
    }
    if (!Array.isArray(body.data) || body.data.length !== texts.length) {
      throw new EmbeddingApiError(`expected ${texts.length} vectors, got ${Array.isArray(body.data) ? body.data.length : 'none'}`);
    }
    const ordered = new Array<Float32Array | undefined>(texts.length);
    let dims = -1;
    body.data.forEach((entry, position) => {
      const index = typeof entry.index === 'number' ? entry.index : position;
      const values = entry.embedding;
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= texts.length ||
        ordered[index] ||
        !Array.isArray(values) ||
        values.length === 0 ||
        !values.every((v) => typeof v === 'number' && Number.isFinite(v))
      ) {
        throw new EmbeddingApiError('response has a malformed vector');
      }
      if (dims !== -1 && values.length !== dims) throw new EmbeddingApiError('response vectors differ in length');
      dims = values.length;
      ordered[index] = normalize(values as number[]);
    });
    const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : config.model;
    return { model, vectors: ordered as Float32Array[] };
  };
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new EmbeddingApiError('response too large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}
