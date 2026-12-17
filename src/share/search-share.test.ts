import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import type { SemanticSearch } from '../embedding/search.js';
import { createApp } from '../server/app.js';
import { createTestConfig } from '../testing/golden.js';
import type { SearchItemsParams, SearchItemsResult, ShareLink } from '../types.js';
import { buildShare, type ShareBundle, type ShareSearchDeps } from './bundle.js';
import type { SharePublisher } from './github.js';
import { publishShareLink } from './links.js';
import { renderShareHtml, shareFilename } from './render.js';

function setup() {
  const repo = new VaultRepository(openDatabase(':memory:'));
  repo.upsertProject({ slug: 'keyboard', name: '自作キーボード' });
  return repo;
}

function ok(result: Awaited<ReturnType<typeof buildShare>>): ShareBundle {
  assert.equal(result.status, 'ok', 'message' in result ? result.message : '');
  return (result as { bundle: ShareBundle }).bundle;
}

function titles(bundle: ShareBundle): string[] {
  return bundle.sections.flatMap((s) => s.items.map((i) => i.title));
}

/** AI search that answers with the given items in the given order, and remembers what it was asked. */
function fakeSemantic(repo: VaultRepository, ids: number[], used = true) {
  const asked: SearchItemsParams[] = [];
  const semantic: Pick<SemanticSearch, 'search'> = {
    async search(params): Promise<SearchItemsResult> {
      asked.push(params);
      if (!used) return { ...repo.searchItems(params), semantic: { used: false, reason: 'unavailable', message: 'down' } };
      const found = repo.getItemsByIds(ids);
      const items = ids.flatMap((id) => (found.get(id) ? [found.get(id)!] : []));
      return { items, total: items.length, semantic: { used: true, model: 'm', pending: 0 } };
    },
  };
  return { semantic, asked };
}

test('a keyword search share lists the hits newest saved first, without archived items', async () => {
  const repo = setup();
  repo.createItem({ kind: 'article', title: '配列の古い記事', body: 'トラックボール', createdAt: '2026-01-01T00:00:00.000Z' });
  repo.createItem({ kind: 'idea', title: '配列の新しい案', body: 'トラックボールを親指で', createdAt: '2026-03-01T00:00:00.000Z' });
  repo.createItem({ kind: 'article', title: '中くらい', body: 'トラックボール', createdAt: '2026-02-01T00:00:00.000Z' });
  repo.createItem({ kind: 'article', title: 'しまったもの', body: 'トラックボール', status: 'archived' });
  repo.createItem({ kind: 'article', title: '関係ない', body: '献立' });

  const bundle = ok(await buildShare(repo, { type: 'search', mode: 'keyword', query: ' トラックボール ' }));
  assert.equal(bundle.title, 'トラックボール');
  assert.deepEqual(bundle.source, { type: 'search', mode: 'keyword', query: 'トラックボール', tags: [], kind: null, project: null });
  assert.deepEqual(titles(bundle), ['配列の新しい案', '中くらい', '配列の古い記事']);
  assert.equal(bundle.itemCount, 3);
});

test('a keyword search share carries the filters and, like the screen, takes any word when no item has all', async () => {
  const repo = setup();
  repo.createItem({ kind: 'article', title: 'A', body: 'トラックボール', tags: ['QMK'], projectSlugs: ['keyboard'] });
  repo.createItem({ kind: 'article', title: 'B', body: 'ロータリーエンコーダ', tags: ['QMK'], projectSlugs: ['keyboard'] });
  repo.createItem({ kind: 'idea', title: 'C', body: 'トラックボール', tags: ['QMK'], projectSlugs: ['keyboard'] });
  repo.createItem({ kind: 'article', title: 'D', body: 'トラックボール', tags: ['ZMK'], projectSlugs: ['keyboard'] });

  const bundle = ok(
    await buildShare(repo, {
      type: 'search',
      mode: 'keyword',
      query: 'トラックボール ロータリーエンコーダ',
      tags: ['#QMK'],
      kind: 'article',
      projectSlug: 'keyboard',
    })
  );
  assert.deepEqual(titles(bundle).sort(), ['A', 'B']);
  assert.deepEqual(bundle.source, {
    type: 'search',
    mode: 'keyword',
    query: 'トラックボール ロータリーエンコーダ',
    tags: ['QMK'],
    kind: 'article',
    project: { slug: 'keyboard', name: '自作キーボード' },
  });
});

test('an AI search share keeps the order of the AI search and leaves out archived items', async () => {
  const repo = setup();
  const far = repo.createItem({ kind: 'article', title: '少し遠い', body: 'x' });
  const close = repo.createItem({ kind: 'idea', title: 'いちばん近い', body: 'y' });
  const archived = repo.createItem({ kind: 'article', title: 'しまったもの', body: 'z', status: 'archived' });
  const { semantic, asked } = fakeSemantic(repo, [close.id, archived.id, far.id]);

  const bundle = ok(
    await buildShare(
      repo,
      { type: 'search', mode: 'semantic', query: '配列の話', tags: ['QMK'], hasMemo: true },
      { title: 'キーボードの配列' },
      { semantic }
    )
  );
  assert.deepEqual(titles(bundle), ['いちばん近い', '少し遠い']);
  assert.equal(bundle.title, 'キーボードの配列');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].query, '配列の話');
  assert.deepEqual(asked[0].tags, ['QMK']);
  assert.equal(asked[0].hasMemo, true);
  assert.equal(asked[0].limit, 200);
});

test('an AI search share is refused when AI search is off or its server does not answer', async () => {
  const repo = setup();
  repo.createItem({ kind: 'idea', title: '配列', body: '配列の話' });
  const source = { type: 'search', mode: 'semantic', query: '配列の話' } as const;
  const off = await buildShare(repo, source, {}, {});
  assert.equal(off.status, 'unavailable');
  const down = await buildShare(repo, source, {}, { semantic: fakeSemantic(repo, [], false).semantic });
  assert.equal(down.status, 'unavailable');
  assert.match((down as { message: string }).message, /AI 検索のサーバーにつながらない/);
});

test('search shares report empty queries, no hits, unknown projects and too many items', async () => {
  const repo = setup();
  assert.equal((await buildShare(repo, { type: 'search', mode: 'keyword', query: '  ' })).status, 'empty');
  assert.equal((await buildShare(repo, { type: 'search', mode: 'keyword', query: '見つからない語' })).status, 'empty');
  assert.equal(
    (await buildShare(repo, { type: 'search', mode: 'keyword', query: '配列', projectSlug: 'nope' })).status,
    'not_found'
  );
  for (let i = 0; i <= 300; i += 1) repo.createItem({ kind: 'idea', title: `配列 ${i}`, body: '' });
  const many = await buildShare(repo, { type: 'search', mode: 'keyword', query: '配列' });
  assert.equal(many.status, 'too_many');
  assert.match((many as { message: string }).message, /301 件、上限 300 件/);
});

test('the page of a search share says what was searched, how it was narrowed and how it is ordered', () => {
  const base = {
    version: 1 as const,
    note: null,
    generatedAt: '2026-12-17T03:00:00.000Z',
    itemCount: 2,
    sections: [],
  };
  const ai: ShareBundle = {
    ...base,
    title: 'キーボードの配列',
    source: {
      type: 'search',
      mode: 'semantic',
      query: '配列の話',
      tags: ['QMK'],
      kind: 'article',
      project: { slug: 'keyboard', name: '自作キーボード' },
    },
  };
  const html = renderShareHtml(ai);
  assert.match(html, /<div class="eyebrow">AI 検索<\/div>/);
  assert.match(html, /<span class="label">検索語<\/span>配列の話/);
  assert.match(html, /<span class="label">絞り込み<\/span>記事 · プロジェクト「自作キーボード」/);
  assert.match(html, /<span class="tag">#QMK<\/span>/);
  assert.match(html, /2 件 · 意味の近い順 · 2026\/12\/17 作成/);

  const keyword: ShareBundle = {
    ...base,
    title: '配列',
    source: { type: 'search', mode: 'keyword', query: '配列', tags: [], kind: null, project: null },
  };
  const plain = renderShareHtml(keyword);
  assert.match(plain, /<div class="eyebrow">キーワード検索<\/div>/);
  assert.doesNotMatch(plain, /検索語|絞り込み/, 'a title that is the search words needs no line of its own');
  assert.match(plain, /2 件 · 登録が新しい順 · 2026\/12\/17 作成/);

  assert.equal(shareFilename(keyword), 'clipkura-share-search-20261217.html');
  assert.equal(
    shareFilename({ ...keyword, source: { ...keyword.source, query: 'ZMK GGUF' } as ShareBundle['source'] }),
    'clipkura-share-zmk-gguf-20261217.html'
  );
});

test('a published search share is recorded as a keyword or AI search share', async () => {
  const repo = setup();
  const item = repo.createItem({ kind: 'idea', title: '親指キー', body: 'トラックボール', tags: ['QMK'] });
  const files = new Map<string, string>();
  const pub: SharePublisher = {
    async put(path, content) {
      files.set(path, content);
    },
    async remove(path) {
      return files.delete(path) ? 'deleted' : 'missing';
    },
  };
  const pages = { pagesUrl: 'https://someone.github.io/clipkura-share/', dir: 's' };
  const now = new Date('2026-12-17T00:00:00.000Z');
  const deps: ShareSearchDeps = { semantic: fakeSemantic(repo, [item.id]).semantic };

  const keyword = await publishShareLink(repo, pub, pages, { type: 'search', mode: 'keyword', query: 'トラックボール', tags: ['QMK'] }, {}, 7, now, deps);
  const ai = await publishShareLink(repo, pub, pages, { type: 'search', mode: 'semantic', query: '親指で動かす' }, {}, 1, now, deps);
  const k = (keyword as { share: ShareLink }).share;
  const a = (ai as { share: ShareLink }).share;
  assert.equal(k.sourceType, 'keyword');
  assert.equal(k.sourceLabel, 'トラックボール #QMK');
  assert.equal(k.title, 'トラックボール');
  assert.equal(a.sourceType, 'semantic');
  assert.equal(a.sourceLabel, '親指で動かす');
  assert.equal(files.size, 2);
  assert.deepEqual(repo.shares.list().map((s) => s.sourceType).sort(), ['keyword', 'semantic']);
});

test('REST: render a search share, keyword or AI', async () => {
  const repo = setup();
  const item = repo.createItem({ kind: 'idea', title: '親指キー', body: 'トラックボール' });
  const post = (app: ReturnType<typeof createApp>, body: unknown) =>
    app.request('/api/share/render', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const withoutAi = createApp(repo, createTestConfig(), { semantic: null });
  const res = await post(withoutAi, { source: { type: 'search', mode: 'keyword', query: 'トラックボール' } });
  assert.equal(res.status, 200);
  const json = (await res.json()) as { itemCount: number; html: string };
  assert.equal(json.itemCount, 1);
  assert.match(json.html, /キーワード検索/);
  assert.equal((await post(withoutAi, { source: { type: 'search', mode: 'semantic', query: '親指' } })).status, 503);
  assert.equal((await post(withoutAi, { source: { type: 'search', mode: 'keyword', query: '' } })).status, 400);
  assert.equal((await post(withoutAi, { source: { type: 'search', mode: 'fuzzy', query: 'x' } })).status, 400);
  assert.equal((await post(withoutAi, { source: { type: 'search', mode: 'keyword', query: 'x', kind: 'video' } })).status, 400);

  const withAi = createApp(repo, createTestConfig(), {
    semantic: fakeSemantic(repo, [item.id]).semantic as unknown as SemanticSearch,
  });
  const aiRes = await post(withAi, { source: { type: 'search', mode: 'semantic', query: '親指で動かす' } });
  assert.equal(aiRes.status, 200);
  assert.match(((await aiRes.json()) as { html: string }).html, /意味の近い順/);
});
