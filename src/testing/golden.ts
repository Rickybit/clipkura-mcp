/**
 * Golden (characterization) test helpers.
 *
 * Golden files pin today's observable output so refactors can prove they did
 * not change behavior. When a change IS intended, regenerate with
 * `npm run test:update-golden` and review the result in `git diff`.
 *
 * Determinism notes:
 * - Call freezeClock() before creating data: items imported from the legacy
 *   seed get `updated_at = now`, which appears in briefs and breaks ties in
 *   ranking. Under a frozen clock every timestamp is identical, so ties fall
 *   back to item id.
 * - Japanese segmentation (Intl.Segmenter / ICU) and FTS5 bm25 come from the
 *   Node runtime, so the brief and search goldens are tied to the Node major
 *   version they were generated with (GOLDEN_NODE_MAJOR) and are skipped on
 *   other majors. Regenerate after a Node upgrade, review the diff and bump
 *   GOLDEN_NODE_MAJOR.
 *
 * This directory is excluded from the server build (see tsconfig.json).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getEmbeddingConfig, getEnrichmentConfig, getShareConfig, getRecommendConfig, PACKAGE_ROOT, type AppConfig } from '../config.js';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import type { LegacyExportJson } from '../types.js';
import { loadPresetsFile } from '../presets/load.js';

const UPDATE_GOLDEN = process.env.UPDATE_GOLDEN === '1';

function isCiEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.CI?.trim().toLowerCase();
  return Boolean(raw && raw !== '0' && raw !== 'false');
}

/**
 * The Node major version the runtime-dependent goldens (briefs and search)
 * were generated with. CI runs them on this major and the rest of the suite
 * on every supported one (.github/workflows/ci.yml).
 */
export const GOLDEN_NODE_MAJOR = 26;

/**
 * Pass as `{ skip: runtimeGoldenSkip() }` to tests whose goldens depend on
 * ICU segmentation or bm25: false on GOLDEN_NODE_MAJOR, a skip reason on any
 * other major. Regenerating on another major is refused, so the goldens and
 * GOLDEN_NODE_MAJOR cannot drift apart.
 */
export function runtimeGoldenSkip(): string | false {
  const major = Number(process.versions.node.split('.')[0]);
  if (major === GOLDEN_NODE_MAJOR) return false;
  if (UPDATE_GOLDEN) {
    throw new Error(
      `The brief and search goldens belong to Node ${GOLDEN_NODE_MAJOR}, but this is Node ${major}. ` +
        'Set GOLDEN_NODE_MAJOR in src/testing/golden.ts (and the CI matrix) to this major before regenerating them.'
    );
  }
  return `the brief and search goldens were generated with Node ${GOLDEN_NODE_MAJOR}; this is Node ${major}`;
}

/** The instant every golden test runs at. */
export const GOLDEN_NOW = '2026-01-15T09:00:00.000Z';

export function freezeClock(t: TestContext, iso: string = GOLDEN_NOW): void {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(iso) });
}

/** Resolves `<dir of the calling test file>/__golden__/<name>`. */
export function goldenPath(importMetaUrl: string, name: string): string {
  return path.join(path.dirname(fileURLToPath(importMetaUrl)), '__golden__', name);
}

export function assertGolden(filePath: string, actual: string): void {
  const text = actual.endsWith('\n') ? actual : `${actual}\n`;
  const rel = path.relative(PACKAGE_ROOT, filePath);

  if (UPDATE_GOLDEN) {
    if (isCiEnv()) {
      throw new Error('Refusing to update golden files in CI (unset UPDATE_GOLDEN).');
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text, 'utf8');
    return;
  }
  if (!fs.existsSync(filePath)) {
    assert.fail(`Golden file missing: ${rel}. Run \`npm run test:update-golden\` and review the diff.`);
  }
  const expected = fs.readFileSync(filePath, 'utf8');
  assert.equal(
    text,
    expected,
    `Output differs from golden ${rel}. If intended, run \`npm run test:update-golden\` and review \`git diff\`.`
  );
}

export function toGoldenJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Tests run on the committed example presets, not on the local (gitignored)
 * data/presets.json, so they behave the same on every machine.
 */
export const EXAMPLE_PRESETS_PATH = path.resolve(PACKAGE_ROOT, 'data/presets.example.json');
export const EXAMPLE_PRESETS = loadPresetsFile(EXAMPLE_PRESETS_PATH);

/** The committed sample vault (fictional items), the same one `npm run seed` loads by default. */
export const SAMPLE_SEED_PATH = path.resolve(PACKAGE_ROOT, 'data/seed/sample-export.json');

/**
 * Tests use the sample as an ordinary vault: by default its sample marker is
 * dropped, so items a test adds do not delete it. Pass { asSample: true } to
 * load it the way `npm run seed` does.
 */
export function loadSampleSeed(options: { asSample?: boolean } = {}): LegacyExportJson {
  const data = JSON.parse(fs.readFileSync(SAMPLE_SEED_PATH, 'utf8')) as LegacyExportJson;
  if (!options.asSample) delete data.sample;
  return data;
}

/**
 * In-memory vault loaded from the sample seed the way `npm run seed` does it
 * (ids preserved, URLs auto-linked, preset projects), minus the sample marker.
 * Freeze the clock first.
 */
export function createSeededRepo(): { repo: VaultRepository; close: () => void } {
  const db = openDatabase(':memory:');
  const repo = new VaultRepository(db, { presets: EXAMPLE_PRESETS });
  const seed = loadSampleSeed();
  repo.importBackup(seed, { preserveIds: true, autoLink: true, bootstrapProjects: true });
  return { repo, close: () => db.close() };
}

export function createTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    packageRoot: PACKAGE_ROOT,
    host: '127.0.0.1',
    port: 3847,
    dbPath: ':memory:',
    mediaDir: path.join(PACKAGE_ROOT, 'data/media'),
    apiToken: '',
    allowedOrigins: [],
    allowUnauthenticatedLan: false,
    allowFxTwitterFallback: false,
    xApiBearerToken: '',
    presetsPath: EXAMPLE_PRESETS_PATH,
    fetchImages: false,
    videos: { enabled: false, maxSeconds: 60 },
    briefDecisionStaleDays: 90,
    enrichment: getEnrichmentConfig({}),
    embedding: getEmbeddingConfig({}),
    share: getShareConfig({}),
    recommend: getRecommendConfig({}),
    ...overrides,
  };
}
