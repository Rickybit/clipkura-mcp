import test from 'node:test';
import assert from 'node:assert/strict';
import { getEmbeddingConfig } from '../config.js';
import { PROJECT_ICON_NAMES, PROJECT_ICON_WORDS, type ProjectIconName } from '../core/projectIcons.js';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { createApp } from '../server/app.js';
import { createTestConfig } from '../testing/golden.js';
import { EmbeddingApiError, type EmbedFn, normalize } from './client.js';
import { chooseIcon, ProjectIconPicker } from './projectIcons.js';
import { EmbeddingWorker } from './worker.js';

// --- A fake model ------------------------------------------------------------------
// One dimension per icon. The words of an icon point straight at it; a project's name points at the icons NAMES gives
// it, closest first. Anything else is a little like everything.

const NAMES: Record<string, Partial<Record<ProjectIconName, number>>> = {
  自作キーボード: { keyboard: 1, 'circuit-board': 0.5 },
  分割キーボードの配列: { keyboard: 1, 'circuit-board': 0.8, terminal: 0.6 },
  キーボードの塗装: { keyboard: 1, palette: 0.3 },
  ベランダ菜園: { leaf: 1 },
  晩ごはんの献立: { utensils: 1 },
};

function vectorFor(text: string): Float32Array {
  const v = new Array<number>(PROJECT_ICON_NAMES.length).fill(0.01);
  const body = text.replace(/^T: /, '');
  const icon = PROJECT_ICON_NAMES.indexOf(
    (Object.keys(PROJECT_ICON_WORDS) as ProjectIconName[]).find((n) => PROJECT_ICON_WORDS[n] === body) as ProjectIconName
  );
  if (icon >= 0) v[icon] = 1;
  for (const [name, score] of Object.entries(NAMES[body] ?? {})) v[PROJECT_ICON_NAMES.indexOf(name as ProjectIconName)] = score;
  return normalize(v);
}

function fakeEmbed(options: { model?: string; failOn?: (text: string) => boolean } = {}): EmbedFn & { calls: string[][] } {
  const calls: string[][] = [];
  const fn = (async (texts: string[]) => {
    calls.push(texts);
    if (texts.some((t) => options.failOn?.(t))) throw new EmbeddingApiError('HTTP 503');
    return { model: options.model ?? 'fake-model', vectors: texts.map(vectorFor) };
  }) as EmbedFn & { calls: string[][] };
  fn.calls = calls;
  return fn;
}

const CONFIG = {
  ...getEmbeddingConfig({ EMBED_ENABLED: 'true', EMBED_API_BASE_URL: 'https://embed.example/v1', EMBED_MODEL: 'fake-model' }),
  documentPrefix: 'D: ',
  topicPrefix: 'T: ',
  batchSize: 16,
};

function vault() {
  const db = openDatabase(':memory:');
  return { db, repo: new VaultRepository(db) };
}

function iconOf(repo: VaultRepository, slug: string): { icon: string | null; iconSource: string } {
  const p = repo.projects.findProject(slug);
  assert.ok(p, `project ${slug}`);
  return { icon: p.icon, iconSource: p.iconSource };
}

// --- Choosing ------------------------------------------------------------------------

test('the closest icon wins, unless another project has it and one of the next two is free', () => {
  const icons = PROJECT_ICON_NAMES.map((n) => vectorFor(PROJECT_ICON_WORDS[n]));
  const name = vectorFor('分割キーボードの配列');
  assert.equal(chooseIcon(name, icons, new Set()), 'keyboard');
  assert.equal(chooseIcon(name, icons, new Set(['keyboard'])), 'circuit-board');
  assert.equal(chooseIcon(name, icons, new Set(['keyboard', 'circuit-board'])), 'terminal');
  // All three taken: the closest, even if it is shared.
  assert.equal(chooseIcon(name, icons, new Set(['keyboard', 'circuit-board', 'terminal'])), 'keyboard');
});

test('Ruri v3 and e5 get the prefix they were trained with for topics; EMBED_TOPIC_PREFIX overrides it', () => {
  const base = { EMBED_ENABLED: 'true', EMBED_API_BASE_URL: 'https://embed.example/v1' };
  assert.equal(getEmbeddingConfig(base).topicPrefix, 'トピック: ');
  assert.equal(getEmbeddingConfig({ ...base, EMBED_MODEL: 'intfloat/multilingual-e5-large' }).topicPrefix, 'query: ');
  assert.equal(getEmbeddingConfig({ ...base, EMBED_MODEL: 'nomic-embed-text' }).topicPrefix, '');
  assert.equal(getEmbeddingConfig({ ...base, EMBED_TOPIC_PREFIX: '' }).topicPrefix, '');
});

// --- Picking in the worker -----------------------------------------------------------

test('each round gives projects without an icon one from their name; the older project keeps the closer match', async () => {
  const { db, repo } = vault();
  repo.upsertProject({ slug: 'keyboard', name: '自作キーボード', description: '説明は送らない' });
  repo.upsertProject({ slug: 'split', name: '分割キーボードの配列' });
  repo.upsertProject({ slug: 'garden', name: 'ベランダ菜園' });
  assert.deepEqual(iconOf(repo, 'keyboard'), { icon: null, iconSource: 'auto' });

  const embed = fakeEmbed();
  const logs: string[] = [];
  const worker = new EmbeddingWorker(repo, embed, CONFIG, (m) => logs.push(m));
  assert.deepEqual(await worker.runRound(), { status: 'idle' });

  assert.deepEqual(iconOf(repo, 'keyboard'), { icon: 'keyboard', iconSource: 'auto' });
  assert.equal(iconOf(repo, 'split').icon, 'circuit-board');
  assert.equal(iconOf(repo, 'garden').icon, 'leaf');
  assert.ok(logs.some((l) => l.includes('picked the icon of 3 project(s)')));

  // Only the names were sent, with the topic prefix, and the icons' words once.
  const sent = embed.calls.flat().filter((t) => t !== 'D: 確認');
  assert.ok(sent.every((t) => t.startsWith('T: ')));
  assert.ok(!sent.some((t) => t.includes('説明は送らない')));
  assert.equal(sent.length, 3 + PROJECT_ICON_NAMES.length);

  // Nothing left to pick: no call at all.
  const before = embed.calls.length;
  await worker.runRound();
  assert.equal(embed.calls.length, before);
  db.close();
});

test('a new name gets a new icon, but an icon the user chose stays until they go back to automatic', async () => {
  const { db, repo } = vault();
  repo.upsertProject({ slug: 'p', name: '自作キーボード' });
  const worker = new EmbeddingWorker(repo, fakeEmbed(), CONFIG, () => {});
  await worker.runRound();
  assert.equal(iconOf(repo, 'p').icon, 'keyboard');

  // Saving without a new name keeps the icon.
  repo.upsertProject({ slug: 'p', name: '自作キーボード', goal: '静かな打鍵' });
  assert.equal(iconOf(repo, 'p').icon, 'keyboard');

  repo.upsertProject({ slug: 'p', name: '晩ごはんの献立' });
  assert.equal(iconOf(repo, 'p').icon, null);
  await worker.runRound();
  assert.equal(iconOf(repo, 'p').icon, 'utensils');

  repo.projects.setProjectIcon('p', 'coffee');
  repo.upsertProject({ slug: 'p', name: 'ベランダ菜園' });
  await worker.runRound();
  assert.deepEqual(iconOf(repo, 'p'), { icon: 'coffee', iconSource: 'user' });

  repo.projects.setProjectIcon('p', null);
  assert.deepEqual(iconOf(repo, 'p'), { icon: null, iconSource: 'auto' });
  await worker.runRound();
  assert.deepEqual(iconOf(repo, 'p'), { icon: 'leaf', iconSource: 'auto' });
  assert.equal(repo.projects.setProjectIcon('missing', 'leaf'), null);
  db.close();
});

test('an icon the user chose is left to them, and the next project avoids it', async () => {
  const { db, repo } = vault();
  repo.upsertProject({ slug: 'mine', name: '晩ごはんの献立' });
  repo.projects.setProjectIcon('mine', 'keyboard');
  repo.upsertProject({ slug: 'new', name: 'キーボードの塗装' });
  await new EmbeddingWorker(repo, fakeEmbed(), CONFIG, () => {}).runRound();
  assert.deepEqual(iconOf(repo, 'mine'), { icon: 'keyboard', iconSource: 'user' });
  assert.equal(iconOf(repo, 'new').icon, 'palette');
  db.close();
});

test("an AI project avoids the icons of the AI's other projects, not those of the user's", async () => {
  const { db, repo } = vault();
  repo.upsertProject({ slug: 'mine', name: '自作キーボード' });
  repo.aiProjects.create({ name: 'キーボードの塗装', slug: 'ai-paint', description: '' });
  repo.aiProjects.create({ name: '分割キーボードの配列', slug: 'ai-split', description: '' });
  await new EmbeddingWorker(repo, fakeEmbed(), CONFIG, () => {}).runRound();
  assert.equal(iconOf(repo, 'mine').icon, 'keyboard');
  // The first AI project may share the user's icon: it is listed under its own heading.
  assert.equal(iconOf(repo, 'ai-paint').icon, 'keyboard');
  assert.equal(iconOf(repo, 'ai-split').icon, 'circuit-board');
  db.close();
});

test('an icon no longer in the list counts as none, and a pick is not saved over a project that changed meanwhile', async () => {
  const { db, repo } = vault();
  const p = repo.upsertProject({ slug: 'p', name: 'ベランダ菜園' });
  db.prepare("UPDATE projects SET icon = 'tractor' WHERE id = ?").run(p.id);
  assert.equal(iconOf(repo, 'p').icon, null);
  await new EmbeddingWorker(repo, fakeEmbed(), CONFIG, () => {}).runRound();
  assert.equal(iconOf(repo, 'p').icon, 'leaf');

  // Read before the user chose an icon: the pick is dropped.
  repo.projects.setProjectIcon('p', null);
  const [read] = repo.projects.listProjectIcons();
  repo.projects.setProjectIcon('p', 'coffee');
  assert.equal(repo.projects.savePickedIcon(read.id, read.name, read.storedIcon, 'leaf'), false);
  assert.equal(iconOf(repo, 'p').icon, 'coffee');
  db.close();
});

test('when the server fails, projects keep the first letter, the items still get vectors, and the worker waits', async () => {
  const { db, repo } = vault();
  repo.createItem({ kind: 'idea', title: 'メモ', body: '本文' });
  repo.upsertProject({ slug: 'p', name: 'ベランダ菜園' });
  const logs: string[] = [];
  const worker = new EmbeddingWorker(repo, fakeEmbed({ failOn: (t) => t.startsWith('T: ') }), CONFIG, (m) => logs.push(m));
  assert.deepEqual(await worker.runRound(), { status: 'done', embedded: 1 });
  assert.equal(iconOf(repo, 'p').icon, null);
  assert.equal(worker.status().lastError, 'HTTP 503');
  assert.ok(logs.some((l) => l.includes('embedding failed (HTTP 503); will retry')));

  // While it waits, a project saved in the app does not wait for the server.
  const started = Date.now();
  await worker.pickProjectIcons(4000);
  assert.ok(Date.now() - started < 1000);
  db.close();
});

test('vectors of two models are never compared', async () => {
  const { db, repo } = vault();
  repo.upsertProject({ slug: 'p', name: 'ベランダ菜園' });
  let calls = 0;
  const switching: EmbedFn = async (texts) => {
    calls += 1;
    return { model: calls === 1 ? 'model-a' : 'model-b', vectors: texts.map(vectorFor) };
  };
  const picker = new ProjectIconPicker(repo, switching, CONFIG);
  await assert.rejects(picker.pickMissing(), /the server changed models/);
  assert.equal(iconOf(repo, 'p').icon, null);
  db.close();
});

// --- In the app ----------------------------------------------------------------------

test('REST: a saved project comes back with its icon; the user can choose one or go back to automatic', async () => {
  const { db, repo } = vault();
  const embed = fakeEmbed();
  const embeddingWorker = new EmbeddingWorker(repo, embed, CONFIG, () => {});
  const app = createApp(repo, createTestConfig({ embedding: CONFIG }), { embed, embeddingWorker });
  const post = async (body: Record<string, unknown>) =>
    app.request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  const created = await post({ name: '自作キーボード', slug: 'kb' });
  assert.equal(created.status, 201);
  const first = (await created.json()) as { icon: string; iconSource: string };
  assert.deepEqual([first.icon, first.iconSource], ['keyboard', 'auto']);

  const chosen = (await (await post({ name: '自作キーボード', slug: 'kb', icon: 'music' })).json()) as { icon: string; iconSource: string };
  assert.deepEqual([chosen.icon, chosen.iconSource], ['music', 'user']);
  const listed = (await (await app.request('/api/projects')).json()) as { projects: Array<{ slug: string; icon: string }> };
  assert.equal(listed.projects.find((p) => p.slug === 'kb')?.icon, 'music');

  const back = (await (await post({ name: '自作キーボード', slug: 'kb', icon: null })).json()) as { icon: string; iconSource: string };
  assert.deepEqual([back.icon, back.iconSource], ['keyboard', 'auto']);

  assert.equal((await post({ name: '自作キーボード', slug: 'kb', icon: 'tractor' })).status, 400);
  db.close();
});

test('REST: without AI search a project is saved with no icon, and its mark keeps the first letter', async () => {
  const { db, repo } = vault();
  const app = createApp(repo, createTestConfig());
  const res = await app.request('/api/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'ベランダ菜園' }),
  });
  assert.equal(res.status, 201);
  assert.equal(((await res.json()) as { icon: unknown }).icon, null);
  db.close();
});

test('a backup keeps an icon the user chose; an icon picked from the name is picked again after a restore', async () => {
  const { db, repo } = vault();
  repo.upsertProject({ slug: 'mine', name: '晩ごはんの献立' });
  repo.projects.setProjectIcon('mine', 'coffee');
  repo.upsertProject({ slug: 'auto', name: 'ベランダ菜園' });
  await new EmbeddingWorker(repo, fakeEmbed(), CONFIG, () => {}).runRound();

  const backup = repo.exportFullJson();
  assert.equal(backup.projects.find((p) => p.slug === 'mine')?.icon, 'coffee');
  assert.equal(backup.projects.find((p) => p.slug === 'auto')?.icon, undefined);

  const restored = vault();
  restored.repo.importBackup(backup);
  assert.deepEqual(iconOf(restored.repo, 'mine'), { icon: 'coffee', iconSource: 'user' });
  assert.deepEqual(iconOf(restored.repo, 'auto'), { icon: null, iconSource: 'auto' });
  restored.db.close();
  db.close();
});
