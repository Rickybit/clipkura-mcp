import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { createApp } from '../server/app.js';
import { createTestConfig } from '../testing/golden.js';
import { IMPORTED_BODY_MAX_CHARS, MAX_SHARE_ITEMS, buildShareBundle, type ShareBundle } from './bundle.js';
import { renderShareHtml, shareFilename } from './render.js';

function setup() {
  const repo = new VaultRepository(openDatabase(':memory:'));
  repo.upsertProject({ slug: 'keyboard', name: '自作キーボード', description: 'QMK で作る', goal: '手に合う配列にする' });
  return repo;
}

function summarize(repo: VaultRepository, itemId: number, summary: string) {
  repo.enrichment.enqueue(itemId);
  assert.equal(repo.enrichment.claimNext()?.itemId, itemId);
  repo.enrichment.complete(itemId, { summary, model: 'm', projects: [], tags: [] });
}

function ok(result: ReturnType<typeof buildShareBundle>): ShareBundle {
  assert.equal(result.status, 'ok', 'message' in result ? result.message : '');
  return (result as { bundle: ShareBundle }).bundle;
}

test('a project share groups items by role and leaves out archived and superseded ones', () => {
  const repo = setup();
  const proj = (role: string, note: string | null = null) => [{ slug: 'keyboard', role: role as never, note }];
  const article = repo.createItem({
    kind: 'article',
    title: 'QMK のレイヤー',
    body: '他人の記事の本文',
    url: 'https://example.com/qmk',
    author: 'someone',
    memo: '私的なメモ',
    tags: ['QMK'],
    projectSlugs: proj('reference', '割り当てのメモ'),
  });
  const idea = repo.createItem({ kind: 'idea', title: '親指キーを増やす', body: '自分の考え', projectSlugs: proj('idea') });
  const oldDecision = repo.createItem({ kind: 'idea', title: '旧: 40%', body: 'x', projectSlugs: proj('decision') });
  const newDecision = repo.createItem({ kind: 'idea', title: '新: 60%', body: 'y', projectSlugs: proj('decision') });
  repo.linkItems(newDecision.id, oldDecision.id, 'supersedes');
  repo.createItem({ kind: 'idea', title: 'しまったもの', body: 'z', status: 'archived', projectSlugs: proj('idea') });
  summarize(repo, article.id, 'レイヤーの解説');

  const bundle = ok(buildShareBundle(repo, { type: 'project', slug: 'keyboard' }, {}, new Date('2026-12-09T03:00:00Z')));
  assert.equal(bundle.title, '自作キーボード');
  assert.deepEqual(bundle.source, {
    type: 'project',
    slug: 'keyboard',
    name: '自作キーボード',
    description: 'QMK で作る',
    goal: '手に合う配列にする',
  });
  assert.equal(bundle.itemCount, 3);
  assert.deepEqual(
    bundle.sections.map((s) => [s.label, s.items.map((i) => i.title)]),
    [
      ['決定事項', ['新: 60%']],
      ['アイデア', ['親指キーを増やす']],
      ['参考資料', ['QMK のレイヤー']],
    ]
  );
  const shared = bundle.sections[2].items[0];
  assert.equal(shared.summary, 'レイヤーの解説');
  assert.equal(shared.body, null, "someone else's text is not shared by default");
  assert.equal(shared.memo, null, 'memos are private by default');
  assert.equal(bundle.sections[1].items[0].body, '自分の考え', 'your own ideas are');
  assert.equal(idea.kind, 'idea');

  const all = ok(
    buildShareBundle(repo, { type: 'project', slug: 'keyboard' }, { includeImportedBody: true, includeMemo: true, includeIdeaBody: false, title: ' 共有用 ', note: ' よろしく ' })
  );
  assert.equal(all.title, '共有用');
  assert.equal(all.note, 'よろしく');
  assert.equal(all.sections[2].items[0].body, '他人の記事の本文');
  assert.equal(all.sections[2].items[0].memo, '私的なメモ\n\n割り当てのメモ');
  assert.equal(all.sections[1].items[0].body, null);
});

test('a tag share lists items with all the tags, newest first', () => {
  const repo = setup();
  repo.createItem({ kind: 'article', title: 'old', body: '', tags: ['QMK', 'layout'], sourceDate: '2025-01-01' });
  repo.createItem({ kind: 'article', title: 'new', body: '', tags: ['qmk', 'layout'], sourceDate: '2026-01-01' });
  repo.createItem({ kind: 'article', title: 'only one tag', body: '', tags: ['QMK'] });
  repo.createItem({ kind: 'article', title: 'archived', body: '', tags: ['QMK', 'layout'], status: 'archived' });

  const bundle = ok(buildShareBundle(repo, { type: 'tags', tags: ['#QMK', 'layout', 'qmk', ' '] }));
  assert.equal(bundle.title, '#QMK #layout');
  assert.deepEqual(bundle.source, { type: 'tags', tags: ['QMK', 'layout'] });
  assert.equal(bundle.sections.length, 1);
  assert.equal(bundle.sections[0].label, null);
  assert.deepEqual(bundle.sections[0].items.map((i) => i.title), ['new', 'old']);
});

test('shares report missing projects, empty selections and too many items', () => {
  const repo = setup();
  assert.equal(buildShareBundle(repo, { type: 'project', slug: 'nope' }).status, 'not_found');
  assert.equal(buildShareBundle(repo, { type: 'project', slug: 'keyboard' }).status, 'empty');
  assert.equal(buildShareBundle(repo, { type: 'tags', tags: ['none'] }).status, 'empty');
  assert.equal(buildShareBundle(repo, { type: 'tags', tags: [' ', '#'] }).status, 'empty');
  for (let i = 0; i <= MAX_SHARE_ITEMS; i += 1) repo.createItem({ kind: 'idea', title: `i${i}`, body: '', tags: ['many'] });
  assert.equal(buildShareBundle(repo, { type: 'tags', tags: ['many'] }).status, 'too_many');
});

test('long fetched bodies are cut', () => {
  const repo = setup();
  repo.createItem({
    kind: 'article',
    title: 'long',
    body: 'あ'.repeat(IMPORTED_BODY_MAX_CHARS + 10),
    url: 'https://example.com/long',
    tags: ['t'],
  });
  const bundle = ok(buildShareBundle(repo, { type: 'tags', tags: ['t'] }, { includeImportedBody: true }));
  const item = bundle.sections[0].items[0];
  assert.equal(item.bodyTruncated, true);
  assert.equal(item.body, `${'あ'.repeat(IMPORTED_BODY_MAX_CHARS)}…`);
});

test('the page escapes everything, runs no script and asks not to be indexed', () => {
  const bundle: ShareBundle = {
    version: 1,
    title: '<script>alert(1)</script>',
    note: '"quoted" & <b>bold</b>',
    source: { type: 'tags', tags: ['<img src=x onerror=alert(1)>'] },
    generatedAt: '2026-12-09T03:00:00.000Z',
    itemCount: 2,
    sections: [
      {
        role: null,
        label: null,
        items: [
          {
            kind: 'article',
            title: '</h3><script>steal()</script>',
            url: 'https://example.com/a?x="><script>',
            author: '<i>me</i>',
            sourceDate: '2026-01-02',
            summary: '<style>body{display:none}</style>',
            tags: ['"><svg onload=alert(1)>'],
            body: '<iframe src=//evil>',
            bodyTruncated: true,
            memo: null,
          },
          {
            kind: 'idea',
            title: 'plain idea',
            url: null,
            author: null,
            sourceDate: null,
            summary: null,
            tags: [],
            body: 'short own text',
            bodyTruncated: false,
            memo: 'メモ <u>',
          },
        ],
      },
    ],
  };
  const html = renderShareHtml(bundle, { expiresAt: '2026-12-16T03:00:00.000Z' });
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<iframe|<img|<svg|<style>body|<b>|<i>|<u>/i);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /href="https:\/\/example\.com\/a\?x=&quot;&gt;&lt;script&gt;"/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.match(html, /name="robots" content="noindex, nofollow, noarchive"/);
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.match(html, /2 件 · 2026\/12\/09 作成 · 2026\/12\/16 まで公開/);
  assert.match(html, /要約（AI）/);
  assert.match(html, /<details class="body"><summary>本文（抜粋）<\/summary>/);
  assert.match(html, /<div class="body"><div class="text">short own text<\/div><\/div>/, 'short own ideas show open');
  assert.match(html, /続きは元のページで/);
  // Only one style element: the page's own.
  assert.equal(html.match(/<style>/g)?.length, 1);
});

test('file names are ASCII', () => {
  const base = { version: 1 as const, title: 't', note: null, generatedAt: '2026-12-09T03:00:00Z', itemCount: 1, sections: [] };
  assert.equal(
    shareFilename({ ...base, source: { type: 'project', slug: 'keyboard', name: 'k', description: null, goal: null } }),
    'clipkura-share-keyboard-20261209.html'
  );
  assert.equal(shareFilename({ ...base, source: { type: 'tags', tags: ['QMK', 'キーボード'] } }), 'clipkura-share-qmk-20261209.html');
  assert.equal(shareFilename({ ...base, source: { type: 'tags', tags: ['自作'] } }), 'clipkura-share-tags-20261209.html');
});

test('REST: render a share page', async () => {
  const repo = setup();
  repo.createItem({ kind: 'idea', title: '共有するアイデア', body: '本文', tags: ['share'], projectSlugs: ['keyboard'] });
  const app = createApp(repo, createTestConfig());
  const post = (body: unknown) =>
    app.request('/api/share/render', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const res = await post({ source: { type: 'project', slug: 'keyboard' }, options: { note: 'どうぞ' } });
  assert.equal(res.status, 200);
  const json = (await res.json()) as { filename: string; itemCount: number; html: string };
  assert.equal(json.itemCount, 1);
  assert.match(json.filename, /^clipkura-share-keyboard-\d{8}\.html$/);
  assert.match(json.html, /共有するアイデア/);
  assert.match(json.html, /どうぞ/);

  assert.equal((await post({ source: { type: 'tags', tags: ['share'] } })).status, 200);
  assert.equal((await post({ source: { type: 'project', slug: 'nope' } })).status, 404);
  assert.equal((await post({ source: { type: 'tags', tags: ['none'] } })).status, 422);
  assert.equal((await post({ source: { type: 'tags', tags: [] } })).status, 400);
  assert.equal((await post({ source: { type: 'everything' } })).status, 400);
});
