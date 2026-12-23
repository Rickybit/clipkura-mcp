import test from 'node:test';
import assert from 'node:assert/strict';
import { getEmbeddingConfig, getEnrichmentConfig, getShareConfig, getRecommendConfig, PACKAGE_ROOT, type AppConfig } from '../config.js';
import { createApp } from '../server/app.js';
import { EXAMPLE_PRESETS, EXAMPLE_PRESETS_PATH, loadSampleSeed } from '../testing/golden.js';
import type { LegacyExportJson } from '../types.js';
import { openDatabase } from './schema.js';
import { VaultRepository } from './vault.js';

const SEED_OPTIONS = { preserveIds: true, autoLink: true, bootstrapProjects: true };

function sampleVault() {
  const db = openDatabase(':memory:');
  const repo = new VaultRepository(db, { presets: EXAMPLE_PRESETS });
  repo.importBackup(loadSampleSeed({ asSample: true }), SEED_OPTIONS);
  return { db, repo };
}

function ownExport(items: LegacyExportJson['items']): LegacyExportJson {
  return { exportedAt: '2026-12-08', total: items.length, items, tags: [] };
}

test('the sample seed is marked as sample data', () => {
  const { db, repo } = sampleVault();
  const stats = repo.getStats();
  assert.equal(stats.totalItems, 41);
  assert.equal(stats.sampleItems, 41);
  assert.equal(stats.totalLinks, 14);
  assert.equal(stats.totalProjects, 6);
  db.close();
});

test('the first item of your own deletes the sample items, their tags, links and assignments, but not the projects', () => {
  const { db, repo } = sampleVault();

  const own = repo.createItem({
    kind: 'idea',
    title: '自分のメモ',
    body: '最初の自分のアイテム',
    tags: ['自分のタグ'],
    projectSlugs: [{ slug: 'keyboard', role: 'idea' }],
  });

  const stats = repo.getStats();
  assert.equal(stats.totalItems, 1);
  assert.equal(stats.sampleItems, 0);
  assert.equal(stats.totalLinks, 0);
  assert.equal(stats.totalProjects, 6);
  assert.deepEqual(repo.listTags(), [{ tag: '自分のタグ', count: 1 }]);
  assert.equal(repo.searchItems({ query: '家庭菜園' }).total, 0, 'the sample is gone from full-text search');
  assert.deepEqual(
    repo.getProject('keyboard')?.items.map((e) => e.item.id),
    [own.id]
  );
  assert.equal(repo.getItemById(own.id)?.title, '自分のメモ');

  // Later items do not touch anything else.
  repo.createItem({ kind: 'idea', title: '二つ目', body: '' });
  assert.equal(repo.getStats().totalItems, 2);
  db.close();
});

test('an own item that links to a sample item is kept; only the link goes', () => {
  const { db, repo } = sampleVault();
  const own = repo.createItem({ kind: 'idea', title: '参考にした', body: '', relatedItemIds: [1, 9] });
  const detail = repo.getItemById(own.id);
  assert.ok(detail);
  assert.deepEqual(detail.links, []);
  assert.equal(repo.getStats().totalItems, 1);
  db.close();
});

test('importing your own data replaces the sample first, so the own ids are kept', () => {
  const { db, repo } = sampleVault();
  const res = repo.importBackup(
    ownExport([
      { id: 1, kind: 'idea', title: '自分の1件目', body: '' },
      { id: 5, kind: 'article', title: '自分の記事', body: '', url: 'https://example.com/blog/watering-timing' },
    ])
  );
  assert.equal(res.imported, 2);
  assert.equal(res.skipped, 0, 'a URL that only the sample had is not a duplicate');
  const stats = repo.getStats();
  assert.equal(stats.totalItems, 2);
  assert.equal(stats.sampleItems, 0);
  assert.equal(repo.getItemById(1)?.title, '自分の1件目');
  assert.equal(repo.getItemById(5)?.title, '自分の記事');
  db.close();
});

test('an import without items keeps the sample', () => {
  const { db, repo } = sampleVault();
  repo.importBackup(ownExport([]));
  assert.equal(repo.getStats().sampleItems, 41);
  db.close();
});

test('the sample only goes into a vault without items of its own', () => {
  const db = openDatabase(':memory:');
  const repo = new VaultRepository(db, { presets: EXAMPLE_PRESETS });
  repo.createItem({ kind: 'idea', title: '自分のメモ', body: '' });

  assert.throws(
    () => repo.importBackup(loadSampleSeed({ asSample: true }), SEED_OPTIONS),
    /Sample data can only be loaded into a vault with no items of its own \(this one has 1\)/
  );
  const stats = repo.getStats();
  assert.equal(stats.totalItems, 1, 'nothing was imported');
  assert.equal(stats.totalProjects, 0);
  db.close();
});

test('loading the sample again into a sample vault changes nothing', () => {
  const { db, repo } = sampleVault();
  const res = repo.importBackup(loadSampleSeed({ asSample: true }), SEED_OPTIONS);
  assert.equal(res.imported, 0);
  assert.equal(res.skipped, 41);
  assert.equal(repo.getStats().sampleItems, 41);
  db.close();
});

test('REST: saving an item clears the sample, and importing the sample into an own vault is a 409', async () => {
  const { db, repo } = sampleVault();
  const config: AppConfig = {
    packageRoot: PACKAGE_ROOT,
    host: '127.0.0.1',
    port: 3847,
    dbPath: ':memory:',
    mediaDir: PACKAGE_ROOT,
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
  };
  const app = createApp(repo, config);
  try {
    const before = (await (await app.request('/api/stats')).json()) as { sampleItems: number };
    assert.equal(before.sampleItems, 41);

    const saved = await app.request('/api/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'idea', title: 'Web UI から追加', body: '' }),
    });
    assert.equal(saved.status, 201);
    const after = (await (await app.request('/api/stats')).json()) as { totalItems: number; sampleItems: number };
    assert.deepEqual([after.totalItems, after.sampleItems], [1, 0]);

    const reimport = await app.request('/api/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: loadSampleSeed({ asSample: true }), bootstrapProjects: true }),
    });
    assert.equal(reimport.status, 409);
    const body = (await reimport.json()) as { error: string };
    assert.match(body.error, /Sample data can only be loaded/);
  } finally {
    db.close();
  }
});
