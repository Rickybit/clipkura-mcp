import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { VideoSaving } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PACKAGE_ROOT = path.resolve(__dirname, '..');

function loadDotEnv(): void {
  const envPath = path.resolve(PACKAGE_ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadDotEnv();

function parseBoolEnv(raw: string | undefined, defaultValue = false): boolean {
  if (!raw) return defaultValue;
  const v = raw.trim().toLowerCase();
  return v === 'true' || v === '1';
}

function parseCsvEnv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Optional AI enrichment: after an item is saved, the server sends its text to
 * an OpenAI-compatible Chat Completions API for a summary and project/tag
 * suggestions. Off unless ENRICH_ENABLED=true and the endpoint, key and model
 * are all set, because it sends vault content to a third party.
 */
export type EnrichmentProvider = 'sakura' | 'openai' | 'custom';

interface ProviderPreset {
  label: string;
  baseUrl: string;
  model: string;
  tokenParam: 'max_tokens' | 'max_completion_tokens';
  /** null: leave the provider's default. */
  temperature: number | null;
  /** Fields that make the model answer without thinking first (used for long answers); null: no known way. */
  noThinking: Record<string, string> | null;
}

/**
 * The two providers the docs and settings screen offer: only a key is needed.
 * Anything else OpenAI-compatible goes through `custom` (URL and model required).
 */
export const ENRICHMENT_PROVIDERS: Record<Exclude<EnrichmentProvider, 'custom'>, ProviderPreset> = {
  // Sakura AI Engine, the API behind sakura-subagent-mcp (same token).
  sakura: {
    label: 'さくらの AI Engine',
    baseUrl: 'https://api.ai.sakura.ad.jp/v1',
    model: 'preview/DeepSeek-V4.1-Flash-1017',
    tokenParam: 'max_tokens',
    temperature: 0.2,
    // Thinking is on by default and counts against max_tokens; the manual (chat-models) turns it off this way.
    noThinking: { reasoning_effort: 'none' },
  },
  // OpenAI documents max_tokens as deprecated and not usable with reasoning models.
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-6-luna',
    tokenParam: 'max_completion_tokens',
    temperature: null,
    noThinking: null,
  },
};

export interface EnrichmentConfig {
  enabled: boolean;
  /** Why enrichment is off although ENRICH_ENABLED=true (missing settings); null otherwise. */
  disabledReason: string | null;
  provider: EnrichmentProvider | null;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Name of the output-limit field in the request body. */
  tokenParam: 'max_tokens' | 'max_completion_tokens';
  temperature: number | null;
  /** From the provider preset: how to ask for an answer without thinking first (see ProviderPreset). */
  noThinking: Record<string, string> | null;
  /** Add the tags the model proposes right away instead of waiting for approval (ENRICH_AUTO_APPLY_TAGS, default on). */
  autoApplyTags: boolean;
  /** Also send each item's images, to get a description to search by (ENRICH_DESCRIBE_IMAGES, default off). */
  describeImages: boolean;
  pollIntervalMs: number;
  maxInputChars: number;
  maxTokens: number;
  timeoutMs: number;
}

function parseIntEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

/**
 * The endpoint must be https, or plain http on a loopback host (a local model
 * server such as Ollama). Anything else would send the API key in clear text.
 */
export function validateEnrichmentBaseUrl(raw: string, name = 'ENRICH_API_BASE_URL'): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `${name} is not a valid URL`;
  }
  if (url.username || url.password) return `${name} must not contain credentials`;
  if (url.protocol === 'https:') return null;
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (url.protocol === 'http:' && (host === '127.0.0.1' || host === 'localhost' || host === '::1')) return null;
  return `${name} must use https (plain http is allowed only for 127.0.0.1 / localhost)`;
}

export function getEnrichmentConfig(env: NodeJS.ProcessEnv = process.env): EnrichmentConfig {
  const requested = parseBoolEnv(env.ENRICH_ENABLED, false);
  const providerRaw = env.ENRICH_PROVIDER?.trim().toLowerCase() || '';
  const baseUrlRaw = (env.ENRICH_API_BASE_URL?.trim() || '').replace(/\/+$/, '');
  const apiKey = env.ENRICH_API_KEY?.trim() || '';
  const modelRaw = env.ENRICH_MODEL?.trim() || '';

  // No provider but a URL: the generic form written before providers existed.
  const provider: EnrichmentProvider | null =
    providerRaw === 'sakura' || providerRaw === 'openai' || providerRaw === 'custom'
      ? providerRaw
      : !providerRaw && baseUrlRaw
        ? 'custom'
        : null;
  const preset = provider && provider !== 'custom' ? ENRICHMENT_PROVIDERS[provider] : null;
  const baseUrl = baseUrlRaw || preset?.baseUrl || '';
  const model = modelRaw || preset?.model || '';

  let disabledReason: string | null = null;
  if (requested) {
    if (providerRaw && !provider) {
      disabledReason = 'ENRICH_PROVIDER must be sakura, openai or custom';
    } else {
      const missing = [
        !provider && 'ENRICH_PROVIDER',
        !apiKey && 'ENRICH_API_KEY',
        provider === 'custom' && !baseUrl && 'ENRICH_API_BASE_URL',
        provider === 'custom' && !model && 'ENRICH_MODEL',
      ].filter(Boolean);
      disabledReason = missing.length > 0 ? `missing ${missing.join(', ')}` : validateEnrichmentBaseUrl(baseUrl);
    }
  }

  return {
    enabled: requested && disabledReason === null,
    disabledReason,
    provider,
    baseUrl,
    apiKey,
    model,
    tokenParam: preset?.tokenParam ?? 'max_tokens',
    temperature: preset ? preset.temperature : null,
    // Only for the preset's own model: another one may take other values (or none at all).
    noThinking: preset && model === preset.model ? preset.noThinking : null,
    autoApplyTags: parseBoolEnv(env.ENRICH_AUTO_APPLY_TAGS, true),
    describeImages: parseBoolEnv(env.ENRICH_DESCRIBE_IMAGES, false),
    pollIntervalMs: parseIntEnv(env.ENRICH_POLL_INTERVAL_SECONDS, 10, 2, 3600) * 1000,
    maxInputChars: parseIntEnv(env.ENRICH_MAX_INPUT_CHARS, 12000, 500, 200000),
    maxTokens: parseIntEnv(env.ENRICH_MAX_TOKENS, 8192, 256, 32000),
    timeoutMs: parseIntEnv(env.ENRICH_TIMEOUT_SECONDS, 180, 10, 600) * 1000,
  };
}

/** Settings for AI search: an OpenAI-compatible embeddings endpoint (EMBED_*). */
export interface EmbeddingConfig {
  enabled: boolean;
  /** Why AI search is off although EMBED_ENABLED=true (missing or bad settings); null otherwise. */
  disabledReason: string | null;
  /** Up to and including /v1, e.g. https://embed.example.ts.net/v1 */
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Put before a search query and before an item's text; what the model was trained with (Ruri v3: 検索クエリ: / 検索文書: ). */
  queryPrefix: string;
  documentPrefix: string;
  /** Put before both texts when one is sorted into a topic: a project's name and the words of each icon (Ruri v3: トピック: ). */
  topicPrefix: string;
  /** The longest item text sent (characters, prefix not counted). */
  maxInputChars: number;
  /** Items per request while the vault is being embedded. */
  batchSize: number;
  timeoutMs: number;
  pollIntervalMs: number;
}

export const DEFAULT_EMBED_MODEL = 'cl-nagoya/ruri-v3-310m';

/** The prefixes a model family was trained with; models without any get none. */
export function defaultEmbeddingPrefixes(model: string): { query: string; document: string; topic: string } {
  const m = model.toLowerCase();
  if (m.includes('ruri-v3')) return { query: '検索クエリ: ', document: '検索文書: ', topic: 'トピック: ' };
  if (m.includes('ruri')) return { query: 'クエリ: ', document: '文章: ', topic: '' };
  // e5 uses query: on both sides of a comparison that is not a search.
  if (m.includes('e5')) return { query: 'query: ', document: 'passage: ', topic: 'query: ' };
  return { query: '', document: '', topic: '' };
}

export function getEmbeddingConfig(env: NodeJS.ProcessEnv = process.env): EmbeddingConfig {
  const wanted = parseBoolEnv(env.EMBED_ENABLED, false);
  const baseUrl = (env.EMBED_API_BASE_URL?.trim() || '').replace(/\/+$/, '');
  const model = env.EMBED_MODEL?.trim() || DEFAULT_EMBED_MODEL;
  const prefixes = defaultEmbeddingPrefixes(model);
  let disabledReason: string | null = null;
  if (wanted) {
    disabledReason = baseUrl ? validateEnrichmentBaseUrl(baseUrl, 'EMBED_API_BASE_URL') : 'missing EMBED_API_BASE_URL';
  }
  return {
    enabled: wanted && disabledReason === null,
    disabledReason,
    baseUrl,
    apiKey: env.EMBED_API_KEY?.trim() || '',
    model,
    // An empty value set on purpose turns the prefix off, so only an unset one falls back to the model's.
    queryPrefix: env.EMBED_QUERY_PREFIX ?? prefixes.query,
    documentPrefix: env.EMBED_DOCUMENT_PREFIX ?? prefixes.document,
    topicPrefix: env.EMBED_TOPIC_PREFIX ?? prefixes.topic,
    maxInputChars: parseIntEnv(env.EMBED_MAX_INPUT_CHARS, 1500, 200, 8000),
    batchSize: parseIntEnv(env.EMBED_BATCH_SIZE, 16, 1, 64),
    timeoutMs: parseIntEnv(env.EMBED_TIMEOUT_MS, 30_000, 2_000, 300_000),
    pollIntervalMs: parseIntEnv(env.EMBED_POLL_INTERVAL_MS, 30_000, 1_000, 3_600_000),
  };
}

/**
 * Optional X post recommendations: once a day the server searches Yahoo!
 * リアルタイム検索 with terms made from the vault (tags, projects, frequent
 * authors), ranks what it finds by how close it is to the vault, and lets the
 * AI (when ENRICH_* is set up) pick a few with reasons. Off unless
 * RECOMMEND_ENABLED=true, because the search terms leave the machine.
 */
export interface RecommendConfig {
  enabled: boolean;
  /** Why it is off although RECOMMEND_ENABLED=true; null otherwise. */
  disabledReason: string | null;
  /** Daily run time, HH:MM in the server's local time. */
  time: string;
  hour: number;
  minute: number;
  /** Picks per batch, including the one explore pick. */
  count: number;
  /** Likes a post from a search term needs (posts by followed accounts need none). */
  minLikes: number;
  /** Vault posts an author needs before their account is followed automatically. */
  authorMinItems: number;
}

export function getRecommendConfig(env: NodeJS.ProcessEnv = process.env): RecommendConfig {
  const requested = parseBoolEnv(env.RECOMMEND_ENABLED, false);
  const rawTime = env.RECOMMEND_TIME?.trim() || '07:00';
  const m = /^(\d{1,2}):(\d{2})$/.exec(rawTime);
  const hour = m ? Number(m[1]) : NaN;
  const minute = m ? Number(m[2]) : NaN;
  const timeOk = Number.isInteger(hour) && hour >= 0 && hour <= 23 && Number.isInteger(minute) && minute >= 0 && minute <= 59;
  const disabledReason = requested && !timeOk ? 'RECOMMEND_TIME must look like 07:00' : null;
  return {
    enabled: requested && disabledReason === null,
    disabledReason,
    time: timeOk ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` : '07:00',
    hour: timeOk ? hour : 7,
    minute: timeOk ? minute : 0,
    count: parseIntEnv(env.RECOMMEND_COUNT, 5, 1, 20),
    minLikes: parseIntEnv(env.RECOMMEND_MIN_LIKES, 20, 0, 1_000_000),
    authorMinItems: parseIntEnv(env.RECOMMEND_AUTHOR_MIN_ITEMS, 3, 1, 1000),
  };
}

export interface ShareConfig {
  enabled: boolean;
  /** Why sharing is off although SHARE_ENABLED=true; null otherwise. */
  disabledReason: string | null;
  owner: string;
  repo: string;
  branch: string;
  token: string;
  /** Where the repository is served, ending in "/". */
  pagesUrl: string;
  /** Folder in the repository that holds the pages. */
  dir: string;
  /** GitHub REST API root; only tests point it elsewhere. */
  apiBaseUrl: string;
  cleanupIntervalMs: number;
}

const GITHUB_REPO_RE = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/;

export function getShareConfig(env: NodeJS.ProcessEnv = process.env): ShareConfig {
  const requested = parseBoolEnv(env.SHARE_ENABLED, false);
  const repoRaw = env.SHARE_GITHUB_REPO?.trim() || '';
  const token = env.SHARE_GITHUB_TOKEN?.trim() || '';
  const branch = env.SHARE_GITHUB_BRANCH?.trim() || 'main';
  const pagesRaw = env.SHARE_PAGES_URL?.trim() || '';

  const match = GITHUB_REPO_RE.exec(repoRaw);
  const owner = match?.[1] ?? '';
  const repo = match?.[2] ?? '';
  // A repository named <owner>.github.io is served at the root of that host.
  const defaultPages = !match
    ? ''
    : repo.toLowerCase() === `${owner.toLowerCase()}.github.io`
      ? `https://${owner.toLowerCase()}.github.io/`
      : `https://${owner.toLowerCase()}.github.io/${repo}/`;
  const pagesUrl = (pagesRaw || defaultPages).replace(/\/*$/, '/');

  let disabledReason: string | null = null;
  if (requested) {
    const missing = [!repoRaw && 'SHARE_GITHUB_REPO', !token && 'SHARE_GITHUB_TOKEN'].filter(Boolean);
    if (missing.length > 0) disabledReason = `missing ${missing.join(', ')}`;
    else if (!match) disabledReason = 'SHARE_GITHUB_REPO must look like owner/repository';
    else if (!/^[A-Za-z0-9._/-]{1,100}$/.test(branch)) disabledReason = 'SHARE_GITHUB_BRANCH is not a valid branch name';
    else if (!/^https:\/\/[^/\s]+\//.test(pagesUrl)) disabledReason = 'SHARE_PAGES_URL must be an https URL';
  }

  return {
    enabled: requested && disabledReason === null,
    disabledReason,
    owner,
    repo,
    branch,
    token,
    pagesUrl: match || pagesRaw ? pagesUrl : '',
    dir: 's',
    apiBaseUrl: 'https://api.github.com',
    cleanupIntervalMs: 10 * 60 * 1000,
  };
}

export interface AppConfig {
  packageRoot: string;
  host: string;
  port: number;
  dbPath: string;
  mediaDir: string;
  apiToken: string;
  allowedOrigins: string[];
  allowUnauthenticatedLan: boolean;
  allowFxTwitterFallback: boolean;
  /** X API bearer token (X_API_BEARER_TOKEN); empty means the X API is not used. Never sent to clients. */
  xApiBearerToken: string;
  /** Optional presets file (starter projects, role rules); absent means built-in defaults. */
  presetsPath: string;
  /** Download the images of saved posts and pages (FETCH_IMAGES, default on). */
  fetchImages: boolean;
  /** Also keep a small copy of the videos of X posts (FETCH_VIDEOS, default off), up to VIDEO_MAX_SECONDS long. */
  videos: VideoSaving;
  /** Flag brief decisions not reviewed for this many days (BRIEF_DECISION_STALE_DAYS, default 90, 0 = off). */
  briefDecisionStaleDays: number;
  enrichment: EnrichmentConfig;
  embedding: EmbeddingConfig;
  share: ShareConfig;
  recommend: RecommendConfig;
}

export function getConfig(): AppConfig {
  const host = process.env.HOST?.trim() || '127.0.0.1';
  const port = Number.parseInt(process.env.PORT || '3847', 10) || 3847;
  const rawDbPath = process.env.VAULT_DB_PATH?.trim() || './data/vault.db';
  const dbPath = rawDbPath === ':memory:' ? ':memory:' : path.resolve(PACKAGE_ROOT, rawDbPath);
  const mediaDir = path.resolve(PACKAGE_ROOT, process.env.MEDIA_DIR?.trim() || './data/media');
  const apiToken = process.env.VAULT_API_TOKEN?.trim() || '';
  const allowedOrigins = parseCsvEnv(process.env.ALLOWED_ORIGINS);
  const allowUnauthenticatedLan = parseBoolEnv(process.env.ALLOW_UNAUTHENTICATED_LAN, false);
  const allowFxTwitterFallback = parseBoolEnv(process.env.ALLOW_FXTWITTER_FALLBACK, false);
  const xApiBearerToken = process.env.X_API_BEARER_TOKEN?.trim() || '';
  const presetsPath = path.resolve(PACKAGE_ROOT, process.env.VAULT_PRESETS_PATH?.trim() || './data/presets.json');
  const fetchImages = parseBoolEnv(process.env.FETCH_IMAGES, true);
  const videos: VideoSaving = {
    enabled: fetchImages && parseBoolEnv(process.env.FETCH_VIDEOS, false),
    maxSeconds: parseIntEnv(process.env.VIDEO_MAX_SECONDS, 60, 1, 600),
  };
  const briefDecisionStaleDays = parseIntEnv(process.env.BRIEF_DECISION_STALE_DAYS, 90, 0, 3650);
  return {
    packageRoot: PACKAGE_ROOT,
    host,
    port,
    dbPath,
    mediaDir,
    apiToken,
    allowedOrigins,
    allowUnauthenticatedLan,
    allowFxTwitterFallback,
    xApiBearerToken,
    presetsPath,
    fetchImages,
    videos,
    briefDecisionStaleDays,
    enrichment: getEnrichmentConfig(),
    embedding: getEmbeddingConfig(),
    share: getShareConfig(),
    recommend: getRecommendConfig(),
  };
}

/** The X routes a fetch may use, as the server is set up (see fetchers/x-thread.ts). */
export function xFetchOptions(config: Pick<AppConfig, 'allowFxTwitterFallback' | 'xApiBearerToken'>): {
  allowFxTwitterFallback: boolean;
  xApiBearerToken?: string;
} {
  return {
    allowFxTwitterFallback: config.allowFxTwitterFallback,
    ...(config.xApiBearerToken ? { xApiBearerToken: config.xApiBearerToken } : {}),
  };
}
