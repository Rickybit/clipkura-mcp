import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  /** Optional presets file (starter projects, role rules); absent means built-in defaults. */
  presetsPath: string;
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
  const presetsPath = path.resolve(PACKAGE_ROOT, process.env.VAULT_PRESETS_PATH?.trim() || './data/presets.json');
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
    presetsPath,
  };
}
