import test from 'node:test';
import assert from 'node:assert/strict';
import { getEmbeddingConfig } from '../config.js';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { createApp } from '../server/app.js';
import { createTestConfig } from '../testing/golden.js';
import { createEmbeddingClient, EmbeddingApiError, type EmbedFn, normalize } from './client.js';
import { SemanticSearch } from './search.js';
import { buildEmbeddingText, hashEmbeddingText } from './text.js';
import { EmbeddingWorker, findPending } from './worker.js';

// --- A fake model ------------------------------------------------------------------
// Each dimension is a topic; a text points at the topics whose words it contains. A query can name a topic in words
// that no item uses ("指で打つ道具"), which is what AI search is for.
const TOPICS: string[][] = [
  ['キーボード', 'QMK', 'ZMK', '親指', '配列', '打つ道具', '打鍵'],
  ['菜園', '水やり', 'トマト', '苗', '植物', '育て'],
  ['献立', 'レシピ', '料理', '晩ごはん', '作り置き'],
];

function fakeVector(text: string): number[] {
  const v = TOPICS.map((words) => words.filter((w) => text.includes(w)).length);
  v.push(0.05); // everything is a little alike
  return v;
}

function fakeEmbed(model = 'fake-model'): EmbedFn & { calls: string[][] } {
  const calls: string[][] = [];
  const fn = (async (texts: string[]) => {
    calls.push(texts);
    return { model, vectors: texts.map((t) => normalize(fakeVector(t))) };
  }) as EmbedFn & { calls: string[][] };
  fn.calls = calls;
  return fn;
}

const CONFIG = {
  ...getEmbeddingConfig({ EMBED_ENABLED: 'true', EMBED_API_BASE_URL: 'https://embed.example/v1', EMBED_MODEL: 'fake-model' }),
  queryPrefix: 'Q: ',
  documentPrefix: 'D: ',
  batchSize: 2,
};

function vault() {
  const db = openDatabase(':memory:');
  const repo = new VaultRepository(db);
  const ids = {
    keyboard: repo.createItem({ kind: 'idea', title: '親指で押すキーの配列', body: 'QMK で親指キーを増やす', tags: ['自作'] }).id,
    split: repo.createItem({ kind: 'article', title: 'ZMK の無線化', body: '分割キーボードを無線にする', url: 'https://ex.com/zmk' }).id,
    garden: repo.createItem({ kind: 'article', title: 'ベランダ菜園', body: 'トマトの苗と水やり', url: 'https://ex.com/garden' }).id,
    menu: repo.createItem({ kind: 'idea', title: '一週間の献立', body: '作り置きのレシピ' }).id,
  };
  return { db, repo, ids };
}

/** Items of no topic: with them the vault is big enough for AI search to leave out what is not close. */
function addOtherItems(repo: VaultRepository): void {
  for (const title of ['旅行の持ち物', '映画の感想', '引っ越しの手続き', '確定申告のメモ', '写真の整理', '自転車の点検']) {
    repo.createItem({ kind: 'idea', title, body: '' });
  }
}

// --- Settings ----------------------------------------------------------------------

test('AI search is off unless turned on with an https endpoint; Ruri v3 gets its prefixes', () => {
  assert.equal(getEmbeddingConfig({}).enabled, false);
  assert.equal(getEmbeddingConfig({}).disabledReason, null);
  assert.equal(getEmbeddingConfig({ EMBED_ENABLED: 'true' }).disabledReason, 'missing EMBED_API_BASE_URL');
  const plain = getEmbeddingConfig({ EMBED_ENABLED: 'true', EMBED_API_BASE_URL: 'http://100.64.0.5:8000/v1' });
  assert.equal(plain.enabled, false);
  assert.match(plain.disabledReason ?? '', /EMBED_API_BASE_URL must use https/);

  const on = getEmbeddingConfig({ EMBED_ENABLED: 'true', EMBED_API_BASE_URL: 'https://embed.example.ts.net/v1/' });
  assert.equal(on.enabled, true);
  assert.equal(on.baseUrl, 'https://embed.example.ts.net/v1');
  assert.equal(on.model, 'cl-nagoya/ruri-v3-310m');
  assert.equal(on.queryPrefix, '検索クエリ: ');
  assert.equal(on.documentPrefix, '検索文書: ');

  const local = getEmbeddingConfig({ EMBED_ENABLED: 'true', EMBED_API_BASE_URL: 'http://127.0.0.1:11434/v1', EMBED_MODEL: 'bge-m3' });
  assert.equal(local.enabled, true);
  assert.equal(local.queryPrefix, '');
  const e5 = getEmbeddingConfig({ EMBED_MODEL: 'intfloat/multilingual-e5-large', EMBED_QUERY_PREFIX: '' });
  assert.equal(e5.queryPrefix, '', 'an empty prefix set on purpose stays empty');
  assert.equal(e5.documentPrefix, 'passage: ');
});

// --- The client --------------------------------------------------------------------

test('the client sends the texts with the key, and returns unit vectors in the order given', async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return new Response(
      JSON.stringify({
        object: 'list',
        model: 'cl-nagoya/ruri-v3-310m',
        data: [
          { object: 'embedding', index: 1, embedding: [0, 2] },
          { object: 'embedding', index: 0, embedding: [3, 4] },
        ],
      }),
      { status: 200 }
    );
  }) as unknown as typeof fetch;
  const embed = createEmbeddingClient({ baseUrl: 'https://embed.example/v1', apiKey: 'k'.repeat(40), model: 'm', timeoutMs: 5000 }, fetchImpl);
  const res = await embed(['一つ目', '二つ目']);
  assert.equal(seen[0].url, 'https://embed.example/v1/embeddings');
  assert.equal((seen[0].init.headers as Record<string, string>).authorization, `Bearer ${'k'.repeat(40)}`);
  assert.equal(seen[0].init.redirect, 'error');
  assert.deepEqual(JSON.parse(String(seen[0].init.body)), { model: 'm', input: ['一つ目', '二つ目'], encoding_format: 'float' });
  assert.equal(res.model, 'cl-nagoya/ruri-v3-310m');
  assert.deepEqual([...res.vectors[0]].map((x) => Math.round(x * 100) / 100), [0.6, 0.8]);
  assert.deepEqual([...res.vectors[1]], [0, 1]);
});

test('client errors say what went wrong and never show the key', async () => {
  const key = 'secret-key-0123456789-0123456789';
  const answer = (status: number, body: unknown) =>
    createEmbeddingClient({ baseUrl: 'https://e/v1', apiKey: key, model: 'm', timeoutMs: 5000 }, (async () =>
      new Response(JSON.stringify(body), { status })) as unknown as typeof fetch);
  await assert.rejects(answer(401, { error: { message: `bad token ${key}` } })(['a']), (err: Error) => {
    assert.ok(err instanceof EmbeddingApiError);
    assert.equal(err.message, 'HTTP 401: bad token [redacted]');
    return true;
  });
  await assert.rejects(answer(200, { data: [] })(['a']), /expected 1 vectors, got 0/);
  await assert.rejects(answer(200, { data: [{ embedding: [1, 'x'] }] })(['a']), /malformed vector/);
  await assert.rejects(answer(200, { data: [{ embedding: [1, 2] }, { embedding: [1] }] })(['a', 'b']), /differ in length/);
  const down = createEmbeddingClient({ baseUrl: 'https://e/v1', apiKey: key, model: 'm', timeoutMs: 5000 }, (async () => {
    throw new TypeError(`fetch failed for ${key}`);
  }) as unknown as typeof fetch);
  await assert.rejects(down(['a']), /request failed: fetch failed for \[redacted\]/);
});

// --- What is sent ------------------------------------------------------------------

test('the text puts title, summary, memo and tags before the body, drops links and is cut to the limit', () => {
  const text = buildEmbeddingText(
    { id: 1, title: ' タイトル ', summary: '要約', memo: 'メモ', tags: ['A', 'B'], body: '本文 https://example.com/x の続き\n\n\n次の行' },
    200
  );
  assert.equal(text, 'タイトル\n要約\nメモ\nA B\n本文 の続き\n次の行');
  assert.equal(buildEmbeddingText({ id: 1, title: 'あ'.repeat(50), summary: null, memo: null, tags: [], body: 'い'.repeat(50) }, 60).length, 60);
  assert.notEqual(hashEmbeddingText('D: a'), hashEmbeddingText('Q: a'));
});

// --- Keeping the vectors up to date -----------------------------------------------

test('the worker embeds every item in batches, then only what changed, and follows the model the server names', async () => {
  const { db, repo, ids } = vault();
  const embed = fakeEmbed();
  const logs: string[] = [];
  const worker = new EmbeddingWorker(repo, embed, CONFIG, (m) => logs.push(m));

  assert.deepEqual(worker.progress(), { embedded: 0, pending: 4, total: 4 });
  assert.deepEqual(await worker.runRound(), { status: 'done', embedded: 4 });
  // First one question for the model's name, then the items two at a time.
  assert.deepEqual(embed.calls.map((c) => c.length), [1, 2, 2]);
  assert.ok(embed.calls.flat().every((t) => t.startsWith('D: ')));
  assert.deepEqual(worker.progress(), { embedded: 4, pending: 0, total: 4 });
  assert.deepEqual(await worker.runRound(), { status: 'idle' });

  repo.updateItem(ids.menu, { memo: '晩ごはん用' });
  repo.createItem({ kind: 'idea', title: '新しいメモ', body: '苗を植える' });
  assert.equal(worker.progress().pending, 2);
  assert.deepEqual(await worker.runRound(), { status: 'done', embedded: 2 });

  // The server says it runs another model: every vector is made again under that name, once.
  const other = fakeEmbed('cl-nagoya/ruri-v3-130m');
  const switched = new EmbeddingWorker(repo, other, CONFIG, (m) => logs.push(m));
  assert.deepEqual(await switched.runRound(), { status: 'done', embedded: 5 });
  assert.equal(switched.status().model, 'cl-nagoya/ruri-v3-130m');
  assert.deepEqual(await switched.runRound(), { status: 'idle' });
  assert.ok(logs.some((l) => l.includes('the server answers with cl-nagoya/ruri-v3-130m')));
  db.close();
});

test('when the server is down, the worker keeps what it made, waits, and logs the failure once', async () => {
  const { db, repo } = vault();
  let answers = 2; // the question for the model's name and the first batch go through, then the server goes away
  const inner = fakeEmbed();
  const embed: EmbedFn = async (texts) => {
    if (answers <= 0) throw new EmbeddingApiError('request failed: connect ECONNREFUSED');
    answers -= 1;
    return inner(texts);
  };
  const logs: string[] = [];
  const worker = new EmbeddingWorker(repo, embed, CONFIG, (m) => logs.push(m));
  const outcome = await worker.runRound();
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.status === 'failed' && outcome.embedded, 2);
  assert.equal(worker.progress().pending, 2);
  assert.equal(worker.status().lastError, 'request failed: connect ECONNREFUSED');
  await worker.runRound();
  assert.equal(logs.filter((l) => l.includes('embedding failed')).length, 1);

  answers = 10;
  const back = await worker.runRound();
  assert.equal(back.status, 'done');
  assert.equal(worker.status().lastError, null);
  assert.ok(logs.some((l) => l.includes('answers again')));
  db.close();
});

// --- Searching ---------------------------------------------------------------------

test('AI search finds items by meaning, keeps the filters, and moves keyword hits up', async () => {
  const { db, repo, ids } = vault();
  const embed = fakeEmbed();
  const worker = new EmbeddingWorker(repo, embed, CONFIG, () => {});
  await worker.runRound();
  const search = new SemanticSearch(repo, embed, CONFIG);

  // With only a few items, every item is ranked, the closest first.
  const few = await search.search({ query: '指で打つ道具の話', limit: 10 });
  assert.equal(few.items.length, 4);
  assert.deepEqual(few.items.slice(0, 2).map((i) => i.id).sort(), [ids.keyboard, ids.split].sort());

  // No item contains these words, but two are about keyboards: those stand out, the rest are left out.
  addOtherItems(repo);
  await worker.runRound();
  const loose = await search.search({ query: '指で打つ道具の話', limit: 10 });
  assert.equal(loose.semantic?.used, true);
  assert.equal(loose.semantic?.model, 'fake-model');
  assert.equal(loose.semantic?.pending, 0);
  assert.deepEqual(loose.items.map((i) => i.id).sort(), [ids.keyboard, ids.split].sort());
  assert.ok((loose.items[0].score ?? 0) > 0.9);
  assert.deepEqual(embed.calls.at(-1), ['Q: 指で打つ道具の話']);

  // A filter still applies, and does not let in the items left out without it.
  const articles = await search.search({ query: '指で打つ道具の話', kind: 'article', limit: 10 });
  assert.deepEqual(articles.items.map((i) => i.id), [ids.split]);

  // Both keyboard items are as close in meaning; the one that also has the word comes first, with its snippet.
  const worded = await search.search({ query: 'ZMK 打つ道具', limit: 10 });
  assert.equal(worded.items[0].id, ids.split);
  assert.match(worded.items[0].snippet ?? '', /ZMK/);

  // Paging.
  const page = await search.search({ query: '指で打つ道具の話', limit: 1, offset: 1 });
  assert.equal(page.total, 2);
  assert.equal(page.items.length, 1);

  // Items without a vector yet are counted, and still found by their words.
  const fresh = repo.createItem({ kind: 'idea', title: 'トマトの水やり当番', body: '' });
  const garden = await search.search({ query: '植物を育てる', limit: 10 });
  assert.equal(garden.semantic?.pending, 1);
  assert.deepEqual(garden.items.map((i) => i.id), [ids.garden]);
  const byWord = await search.search({ query: '水やり', limit: 10 });
  assert.ok(byWord.items.some((i) => i.id === fresh.id));
  db.close();
});

test('AI search falls back to keywords, and says why, when the server does not answer', async () => {
  const { db, repo, ids } = vault();
  const search = new SemanticSearch(repo, async () => {
    throw new EmbeddingApiError('request failed: timed out');
  }, CONFIG);
  const res = await search.search({ query: '献立', limit: 10 });
  assert.deepEqual(res.semantic, { used: false, reason: 'unavailable', message: 'request failed: timed out' });
  assert.deepEqual(res.items.map((i) => i.id), [ids.menu]);
  const empty = await search.search({ query: '  ', limit: 10 });
  assert.equal(empty.semantic?.used, false);
  assert.equal(empty.total, 4);
  db.close();
});

// --- REST and MCP ------------------------------------------------------------------

test('REST: mode=semantic searches by meaning when on, says it is off when not, and reports progress', async () => {
  const { db, repo, ids } = vault();
  addOtherItems(repo);
  const embed = fakeEmbed();
  await new EmbeddingWorker(repo, embed, CONFIG, () => {}).runRound();
  repo.createItem({ kind: 'idea', title: 'まだベクトルのないメモ', body: '' });

  const on = createApp(repo, createTestConfig({ embedding: CONFIG }), { embed });
  const res = await on.request(`/api/items?mode=semantic&q=${encodeURIComponent('指で打つ道具')}`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { items: Array<{ id: number }>; semantic: { used: boolean; pending: number } };
  assert.equal(body.semantic.used, true);
  assert.equal(body.semantic.pending, 1);
  assert.deepEqual(body.items.map((i) => i.id).sort(), [ids.keyboard, ids.split].sort());
  assert.equal((await on.request('/api/items?mode=meaning&q=x')).status, 400);
  const status = (await (await on.request('/api/embeddings/status')).json()) as Record<string, unknown>;
  assert.deepEqual(
    { enabled: status.enabled, model: status.model, embedded: status.embedded, pending: status.pending, total: status.total },
    { enabled: true, model: 'fake-model', embedded: 10, pending: 1, total: 11 }
  );

  const off = createApp(repo, createTestConfig());
  const offRes = (await (await off.request('/api/items?mode=semantic&q=献立')).json()) as {
    items: Array<{ id: number }>;
    semantic: unknown;
  };
  assert.deepEqual(offRes.semantic, { used: false, reason: 'disabled' });
  assert.deepEqual(offRes.items.map((i) => i.id), [ids.menu]);
  assert.equal(((await (await off.request('/api/embeddings/status')).json()) as { enabled: boolean }).enabled, false);
  db.close();
});

test('MCP: vault_search with mode semantic', async () => {
  const { db, repo, ids } = vault();
  addOtherItems(repo);
  const embed = fakeEmbed();
  await new EmbeddingWorker(repo, embed, CONFIG, () => {}).runRound();
  const app = createApp(repo, createTestConfig({ embedding: CONFIG }), { embed });
  const res = await app.request('/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'vault_search', arguments: { query: '植物を育てる', mode: 'semantic' } },
    }),
  });
  assert.equal(res.status, 200);
  const rpc = (await res.json()) as { result: { content: Array<{ text: string }> } };
  const out = JSON.parse(rpc.result.content[0].text) as { semantic: { used: boolean }; items: Array<{ id: number }> };
  assert.equal(out.semantic.used, true);
  assert.deepEqual(out.items.map((i) => i.id), [ids.garden]);
  db.close();
});

test('findPending skips items with nothing to embed', () => {
  const { db, repo } = vault();
  const { pending, total } = findPending(repo, CONFIG, 'fake-model');
  assert.equal(total, 4);
  assert.equal(pending.length, 4);
  assert.ok(pending.every((p) => p.text.startsWith('D: ') && p.hash.length === 32));
  db.close();
});
