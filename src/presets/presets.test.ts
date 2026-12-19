import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PACKAGE_ROOT, getConfig } from '../config.js';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { EXAMPLE_PRESETS, EXAMPLE_PRESETS_PATH } from '../testing/golden.js';
import { DEFAULT_PRESETS } from './defaults.js';
import { loadPresets, loadPresetsFile, parsePresets } from './load.js';
import { compilePresets, compileTagRules } from './match.js';

function withTmp<T>(fn: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'presets-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('no presets file means the built-in defaults: role rules but no starter projects', () => {
  const missing = path.join(os.tmpdir(), 'definitely-missing-presets.json');
  assert.equal(loadPresets(missing), DEFAULT_PRESETS);
  assert.deepEqual(DEFAULT_PRESETS.projects, []);
  assert.ok(DEFAULT_PRESETS.roleRules.length > 0);

  const db = openDatabase(':memory:');
  const repo = new VaultRepository(db);
  repo.createItem({ kind: 'tweet', title: 't', body: 'b', tags: ['自作キーボード'] });
  assert.equal(repo.bootstrapProjectsFromTags(), 0);
  assert.deepEqual(repo.listProjects(), []);
  db.close();
});

test('the committed example keeps the built-in role rules and holds the starter projects', () => {
  assert.deepEqual(EXAMPLE_PRESETS.roleRules, DEFAULT_PRESETS.roleRules);
  assert.equal(EXAMPLE_PRESETS.defaultRole, DEFAULT_PRESETS.defaultRole);
  assert.deepEqual(
    EXAMPLE_PRESETS.projects.map((p) => p.slug),
    ['keyboard', 'garden-log', 'recipe-bot', 'home-server', 'reading-notes', 'design-ui']
  );
});

test('a section left out of the file keeps its default; a section given replaces it', () => {
  const onlyProjects = parsePresets({ projects: [{ slug: 'p', name: 'P' }] });
  assert.deepEqual(onlyProjects.projects, [
    { slug: 'p', name: 'P', description: '', goal: '', constraints: '', matchTags: [] },
  ]);
  assert.equal(onlyProjects.roleRules, DEFAULT_PRESETS.roleRules);

  const onlyRules = parsePresets({ roleRules: [{ role: 'todo', tags: ['x'] }], defaultRole: 'idea' });
  assert.deepEqual(onlyRules.projects, []);
  const { inferRole } = compilePresets(onlyRules);
  assert.equal(inferRole({ kind: 'tweet', tags: ['X'], memo: null }), 'todo');
  // The built-in "idea kind -> idea" rule is gone; the default role catches it instead.
  assert.equal(inferRole({ kind: 'article', tags: ['ui'], memo: null }), 'idea');
});

test('role rules: first match wins; kinds, tags (any case) or memo each suffice', () => {
  const { inferRole } = compilePresets(DEFAULT_PRESETS);
  assert.equal(inferRole({ kind: 'idea', tags: ['UI'], memo: '後でやる' }), 'idea');
  assert.equal(inferRole({ kind: 'tweet', tags: ['DESIGN.MD', 'TTS'], memo: null }), 'ui_design');
  assert.equal(inferRole({ kind: 'tweet', tags: ['GGUF'], memo: '後でやる' }), 'model_tool');
  assert.equal(inferRole({ kind: 'article', tags: [], memo: 'あとでやる' }), 'todo');
  assert.equal(inferRole({ kind: 'article', tags: ['misc'], memo: null }), 'reference');
});

test('a presets file from disk creates its projects on bootstrap', () => {
  withTmp((dir) => {
    const file = path.join(dir, 'presets.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        projects: [{ slug: 'garden', name: '庭', matchTags: ['Garden'], matchMemo: { pattern: '^植' } }],
        roleRules: [{ role: 'todo', memo: { pattern: 'やる' } }],
      })
    );
    const db = openDatabase(':memory:');
    const repo = new VaultRepository(db, { presets: loadPresets(file) });
    const a = repo.createItem({ kind: 'idea', title: 'a', body: '', tags: ['garden'] });
    const b = repo.createItem({ kind: 'tweet', title: 'b', body: '', memo: '植える、あとでやる' });
    repo.createItem({ kind: 'tweet', title: 'c', body: '', memo: '花を植える' });
    assert.equal(repo.bootstrapProjectsFromTags(), 1);
    const project = repo.getProject('garden')!;
    assert.equal(project.name, '庭');
    assert.deepEqual(
      project.items.map((i) => [i.item.id, i.role]).sort(),
      [[a.id, 'reference'], [b.id, 'todo']].sort()
    );
    db.close();
  });
});

test('an invalid presets file fails loudly with the path and every problem', () => {
  withTmp((dir) => {
    const file = path.join(dir, 'presets.json');
    const expectError = (content: string, ...patterns: RegExp[]) => {
      fs.writeFileSync(file, content);
      assert.throws(
        () => loadPresets(file),
        (err: Error) => {
          assert.ok(err.message.includes(file), err.message);
          for (const p of patterns) assert.match(err.message, p);
          return true;
        }
      );
    };
    expectError('{ "projects": [', /not valid JSON/);
    expectError('{ "project": [] }', /Unrecognized key.*project/);
    expectError(
      JSON.stringify({
        projects: [
          { slug: 'Bad Slug', name: 'x' },
          { slug: 'dup', name: 'a', matchMemo: { pattern: '(' } },
          { slug: 'dup', name: 'b', matchMemo: { pattern: 'x', flags: 'g' } },
        ],
      }),
      /projects\.0\.slug/,
      /projects\.1\.matchMemo.*invalid regular expression/,
      /projects\.2\.matchMemo\.flags/,
      /duplicate slug "dup"/
    );
    expectError(
      JSON.stringify({ roleRules: [{ role: 'boss', tags: ['x'] }, { role: 'todo' }], defaultRole: 'nope' }),
      /roleRules\.0\.role/,
      /roleRules\.1.*at least one of kinds, tags or memo/,
      /defaultRole/
    );
    expectError(
      JSON.stringify({ tweetTagRules: [{ tag: 'x' }, { tag: ' ', match: { pattern: '[' } }, { tag: 'y', match: 'y' }] }),
      /tweetTagRules\.0\.match/,
      /tweetTagRules\.1\.tag/,
      /tweetTagRules\.1\.match.*invalid regular expression/,
      /tweetTagRules\.2\.match/
    );
    assert.throws(() => loadPresetsFile(path.join(dir, 'missing.json')), /Cannot read presets file/);
  });
});

test('tweet tag rules: general topics built in, personal ones from the file, every match in rule order', () => {
  assert.deepEqual(
    DEFAULT_PRESETS.tweetTagRules.map((r) => r.tag),
    ['MCP', 'ローカルLLM', 'Rust']
  );
  assert.deepEqual(
    EXAMPLE_PRESETS.tweetTagRules.map((r) => r.tag),
    ['自作キーボード', 'ZMK', '家庭菜園', 'MCP', 'ローカルLLM', 'Rust']
  );
  const tagsFor = compileTagRules(EXAMPLE_PRESETS.tweetTagRules);
  assert.deepEqual(tagsFor('rust と mcp で ベランダ菜園 を見守る'), ['家庭菜園', 'MCP', 'Rust']);
  assert.deepEqual(tagsFor('a split keyboard on zmk, 分割キーボード, runs a GGUF model'), [
    '自作キーボード',
    'ZMK',
    'ローカルLLM',
  ]);
  assert.deepEqual(compileTagRules(DEFAULT_PRESETS.tweetTagRules)('分割キーボード と ZMK と llama.cpp'), ['ローカルLLM']);
  // Rust is a whole word: inside "trust" it is not the language.
  const defaults = compileTagRules(DEFAULT_PRESETS.tweetTagRules);
  assert.deepEqual(defaults('how to set up your repo so you can trust the work'), []);
  assert.deepEqual(defaults('Rustで書いた CLI'), ['Rust']);
  assert.deepEqual(tagsFor('a trusty planter'), []);
  // Two rules may add the same tag; it appears once.
  assert.deepEqual(
    compileTagRules([
      { tag: 'A', match: { pattern: 'x' } },
      { tag: 'A', match: { pattern: 'y' } },
    ])('xy'),
    ['A']
  );
  assert.equal(parsePresets({ tweetTagRules: [] }).tweetTagRules.length, 0);
  assert.equal(parsePresets({}).tweetTagRules, DEFAULT_PRESETS.tweetTagRules);
});

test('config: presetsPath defaults to data/presets.json and follows VAULT_PRESETS_PATH', () => {
  const prev = process.env.VAULT_PRESETS_PATH;
  try {
    delete process.env.VAULT_PRESETS_PATH;
    assert.equal(getConfig().presetsPath, path.resolve(PACKAGE_ROOT, 'data/presets.json'));
    process.env.VAULT_PRESETS_PATH = './config/my-presets.json';
    assert.equal(getConfig().presetsPath, path.resolve(PACKAGE_ROOT, 'config/my-presets.json'));
  } finally {
    if (prev !== undefined) process.env.VAULT_PRESETS_PATH = prev;
    else delete process.env.VAULT_PRESETS_PATH;
  }
  assert.ok(fs.existsSync(EXAMPLE_PRESETS_PATH));
});
