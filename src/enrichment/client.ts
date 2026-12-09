/**
 * Minimal client for an OpenAI-compatible Chat Completions endpoint
 * (Sakura AI Engine, OpenAI, a local Ollama, ...). One request, no streaming,
 * no tools: the model can only return text.
 */
import type { EnrichmentConfig } from '../config.js';

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

/** Sends messages and returns the assistant's text. Throws on any failure. */
export type ChatFn = (messages: ChatMessage[]) => Promise<string>;

export class EnrichmentApiError extends Error {}

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_ERROR_EXCERPT = 200;

/** Keeps the key out of anything that might end up in a log or the database. */
function redact(text: string, secret: string): string {
  return secret ? text.split(secret).join('[redacted]') : text;
}

export function createChatClient(
  config: Pick<EnrichmentConfig, 'baseUrl' | 'apiKey' | 'model' | 'maxTokens' | 'timeoutMs'> &
    Partial<Pick<EnrichmentConfig, 'tokenParam' | 'temperature'>>,
  fetchImpl: typeof fetch = fetch
): ChatFn {
  const endpoint = `${config.baseUrl}/chat/completions`;
  // Providers differ here: OpenAI wants max_completion_tokens, and some models
  // reject any temperature but their default, so it is only sent when set.
  const limits: Record<string, number> = { [config.tokenParam ?? 'max_tokens']: config.maxTokens };
  if (config.temperature !== undefined && config.temperature !== null) limits.temperature = config.temperature;

  return async (messages) => {
    let res: Response;
    try {
      res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          model: config.model,
          messages,
          ...limits,
          stream: false,
        }),
        // A redirect could carry the key to another host; the endpoint is fixed, so refuse.
        redirect: 'error',
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new EnrichmentApiError(redact(`request failed: ${reason}`, config.apiKey));
    }

    const text = await readCapped(res);
    if (!res.ok) {
      let detail = '';
      try {
        const parsed = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
        const msg = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? parsed.message;
        if (typeof msg === 'string') detail = msg;
      } catch {
        detail = text;
      }
      detail = redact(detail.replace(/\s+/g, ' ').trim().slice(0, MAX_ERROR_EXCERPT), config.apiKey);
      throw new EnrichmentApiError(`HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    }

    let body: {
      choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }>;
    };
    try {
      body = JSON.parse(text);
    } catch {
      throw new EnrichmentApiError('response is not JSON');
    }
    const choice = body.choices?.[0];
    const content = choice?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      if (choice?.finish_reason === 'length') {
        throw new EnrichmentApiError('the model ran out of tokens before answering (raise ENRICH_MAX_TOKENS)');
      }
      throw new EnrichmentApiError('response has no message content');
    }
    return content;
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
        throw new EnrichmentApiError('response too large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}
