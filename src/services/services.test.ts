import test from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import type { FetchedTarget } from '../fetchers/index.js';
import type { WebFetchResult } from '../fetchers/web.js';
import type { XThreadResult } from '../fetchers/x-thread.js';
import { EXAMPLE_PRESETS } from '../testing/golden.js';
import { buildCaptureRawMetadata, fetchForCapture, type FetchTarget } from './capture.js';
import { saveItem } from './save-item.js';
import { updateItem } from './update-item.js';

function setup() {
  const db = openDatabase(':memory:');
  const repo = new VaultRepository(db);
  repo.upsertProject({ slug: 'p1', name: 'P1' });
  const a = repo.createItem({ kind: 'article', title: 'A', body: 'a', url: 'https://example.com/a', tags: ['orig'] });
  const b = repo.createItem({ kind: 'article', title: 'B', body: 'b', url: 'https://example.com/b' });
  return { db, repo, a, b };
}

/** Every row of every table the save/update pipelines write to. */
function snapshot(db: DatabaseSync): string {
  const tables = ['items', 'item_tags', 'tags', 'item_links', 'suppressed_links', 'projects', 'project_items'];
  return JSON.stringify(tables.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
}

test('saveItem with updateIfUrlExists leaves the item untouched when a related target is missing', () => {
  const { db, repo, a, b } = setup();
  const before = snapshot(db);

  assert.throws(
    () =>
      saveItem(repo, {
        kind: 'idea',
        title: 'half-applied?',
        body: 'changed',
        url: 'https://example.com/a',
        updateIfUrlExists: true,
        tags: ['changed'],
        rawMetadata: { changed: true },
        projectSlugs: [{ slug: 'p1', role: 'todo' }],
        relatedItemIds: [b.id, 987654],
      }),
    /Related target item #987654 not found/
  );

  // Before the fix the update, tags and project assignment were already committed here.
  assert.equal(snapshot(db), before);
  assert.equal(repo.getItemById(a.id)?.title, 'A');
  db.close();
});

test('saveItem saves nothing when creating the paired idea fails', (t) => {
  const { db, repo } = setup();
  const before = snapshot(db);
  const createItem = repo.createItem.bind(repo);
  t.mock.method(repo, 'createItem', (input: Parameters<VaultRepository['createItem']>[0]) => {
    if (input.kind === 'idea') throw new Error('paired idea failed');
    return createItem(input);
  });

  assert.throws(
    () =>
      saveItem(repo, {
        kind: 'article',
        title: 'New',
        body: 'see https://example.com/b',
        url: 'https://example.com/new',
        projectSlugs: ['p1'],
        pairedIdea: { title: 'Idea', body: '' },
      }),
    /paired idea failed/
  );

  assert.equal(repo.findByUrl('https://example.com/new'), null);
  assert.equal(snapshot(db), before);
  db.close();
});

test('saveItem still creates, links and pairs in the happy path', () => {
  const { db, repo, b } = setup();
  const outcome = saveItem(repo, {
    kind: 'article',
    title: 'New',
    body: 'see https://example.com/b',
    url: 'https://example.com/new',
    projectSlugs: ['p1', 'ghost'],
    pairedIdea: { title: 'Idea', body: '' },
  });
  assert.equal(outcome.status, 'created');
  if (outcome.status !== 'created') return;
  assert.deepEqual(outcome.warnings, ['Project "ghost" does not exist; project assignment skipped.']);
  assert.ok(outcome.item.links.some((l) => l.otherItem.id === b.id));
  assert.ok(outcome.pairedIdea);
  assert.equal(outcome.pairedIdea.kind, 'idea');
  db.close();
});

test('updateItem is all-or-nothing: a failure after the update rolls it back', (t) => {
  const { db, repo, a } = setup();
  const before = snapshot(db);
  t.mock.method(repo, 'autoLinkMentionedUrls', () => {
    throw new Error('auto-link failed');
  });

  assert.throws(() => updateItem(repo, a.id, { title: 'Changed', tags: ['changed'] }), /auto-link failed/);
  assert.equal(snapshot(db), before);
  db.close();
});

test('updateItem reports url conflicts and missing items without writing', () => {
  const { db, repo, a, b } = setup();
  const before = snapshot(db);
  const conflict = updateItem(repo, a.id, { url: ' https://example.com/b ' });
  assert.equal(conflict.status, 'url_conflict');
  assert.equal(conflict.status === 'url_conflict' && conflict.existingItem.id, b.id);
  assert.equal(updateItem(repo, 987654, { title: 'x' }).status, 'not_found');
  assert.equal(snapshot(db), before);
  db.close();
});

const webResult: WebFetchResult = {
  source: 'github',
  url: 'https://example.com/a',
  title: 'Repo',
  author: 'someone',
  sourceDate: '2026-01-01',
  description: null,
  content: 'readme',
  externalLinks: ['https://example.com/b', 'https://example.com/b', 'https://example.org/unknown'],
  metadata: { stars: 42, language: 'TypeScript' },
  suggestedDraft: {
    kind: 'article',
    title: 'Repo',
    body: 'readme',
    url: 'https://example.com/a',
    author: 'someone',
    sourceDate: '2026-01-01',
    tags: [],
  },
};

test('fetchForCapture matches the vault and returns the rawMetadata to save (web)', async () => {
  const { db, repo, a, b } = setup();
  const calls: string[] = [];
  const fetchTarget: FetchTarget = async (target) => {
    calls.push(target);
    return { type: 'web', data: webResult };
  };

  const result = await fetchForCapture(repo, 'https://example.com/a', {}, fetchTarget);
  assert.deepEqual(calls, ['https://example.com/a']);
  assert.equal(result.existingItem?.id, a.id);
  assert.deepEqual(
    result.existingLinkedItems.map((i) => i.id),
    [b.id]
  );
  assert.deepEqual(result.rawMetadata, {
    fetcher: 'web',
    source: 'github',
    stars: 42,
    language: 'TypeScript',
    externalLinks: webResult.externalLinks,
  });
  db.close();
});

test('fetchForCapture adds the presets\' tweet tags after the fetcher\'s own, for X posts only', async () => {
  const xResult = {
    source: 'syndication',
    canonicalUrl: 'https://x.com/u/status/1800000000000000001',
    posts: [],
    ancestors: [],
    quoted: [],
    notes: [],
    diagnostics: {},
    externalLinks: ['https://github.com/u/zmk-config'],
    suggestedDraft: {
      kind: 'tweet',
      title: '@u：分割キーボード で MCP',
      body: 'Rust で書いた',
      url: 'https://x.com/u/status/1800000000000000001',
      author: '@u',
      sourceDate: null,
      tags: ['GitHub'],
    },
  } as unknown as XThreadResult;
  const withWebTags = { ...webResult, suggestedDraft: { ...webResult.suggestedDraft, title: 'MCP in Rust' } };
  const fetchTarget: FetchTarget = async (target) =>
    target.includes('x.com') ? { type: 'x_thread', data: xResult } : { type: 'web', data: withWebTags };

  const tagsWith = async (repo: VaultRepository, target: string) =>
    (await fetchForCapture(repo, target, {}, fetchTarget)).data.suggestedDraft.tags;

  const db = openDatabase(':memory:');
  const builtIn = new VaultRepository(db);
  const personal = new VaultRepository(db, { presets: EXAMPLE_PRESETS });
  const xUrl = 'https://x.com/u/status/1800000000000000001';
  assert.deepEqual(await tagsWith(builtIn, xUrl), ['GitHub', 'MCP', 'Rust']);
  assert.deepEqual(await tagsWith(personal, xUrl), ['GitHub', '自作キーボード', 'ZMK', 'MCP', 'Rust']);
  assert.deepEqual(await tagsWith(personal, 'https://example.com/a'), []);
  assert.deepEqual(xResult.suggestedDraft.tags, ['GitHub'], 'the fetched result is not mutated');
  db.close();
});

test('buildCaptureRawMetadata summarizes X threads', () => {
  const data = {
    source: 'syndication',
    canonicalUrl: 'https://x.com/u/status/1234567890',
    posts: [{}, {}],
    ancestors: [{}],
    quoted: [],
    externalLinks: ['https://example.com/a'],
    diagnostics: { chainOk: true },
    notes: ['n'],
  } as unknown as XThreadResult;
  const fetched: FetchedTarget = { type: 'x_thread', data };
  assert.deepEqual(buildCaptureRawMetadata(fetched), {
    fetcher: 'x_thread',
    source: 'syndication',
    canonicalUrl: 'https://x.com/u/status/1234567890',
    postCount: 2,
    ancestorCount: 1,
    quoteCount: 0,
    externalLinks: ['https://example.com/a'],
    diagnostics: { chainOk: true },
    notes: ['n'],
  });
});
