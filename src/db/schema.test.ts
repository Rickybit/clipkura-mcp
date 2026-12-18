import test from 'node:test';
import assert from 'node:assert/strict';
import { assertFts5Available, openDatabase } from './schema.js';

test('the SQLite of a supported Node has FTS5', () => {
  const db = openDatabase(':memory:');
  assert.doesNotThrow(() => assertFts5Available(db));
  db.close();
});

test('a SQLite without FTS5 is refused with the Node versions that have it', () => {
  const withoutFts5 = { prepare: () => ({ get: () => ({ ok: 0 }) }) } as unknown as Parameters<
    typeof assertFts5Available
  >[0];
  assert.throws(
    () => assertFts5Available(withoutFts5),
    /has no FTS5, which ClipKura needs for search\. Use Node\.js 22\.16 or later on the 22 line, or 24 or later\./
  );
});

test('a shares table from before schema v10 takes search shares and keeps its rows', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { SCHEMA_VERSION, initializeSchema } = await import('./schema.js');
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE shares (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK (source_type IN ('project', 'tags')),
      source_label TEXT NOT NULL,
      item_count INTEGER NOT NULL,
      path TEXT NOT NULL,
      url TEXT NOT NULL,
      key TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'expired', 'revoked')),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      removed_at TEXT,
      last_error TEXT
    );
    INSERT INTO shares VALUES ('a1', 'タグ', 'tags', '#QMK', 3, 's/a1/index.html', 'https://x/s/a1/', 'k', 'active',
      '2026-12-10T00:00:00Z', '2026-12-17T00:00:00Z', NULL, NULL);
    PRAGMA user_version = 9;
  `);

  const init = initializeSchema(db);
  assert.equal(init.previousVersion, 9);
  assert.ok(SCHEMA_VERSION >= 10);
  const rows = db.prepare('SELECT id, source_type, source_label, status FROM shares').all();
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [{ id: 'a1', source_type: 'tags', source_label: '#QMK', status: 'active' }]);
  db.exec(`INSERT INTO shares VALUES ('b2', '配列', 'semantic', '配列', 1, 'p', 'u', 'k', 'active', 'c', 'e', NULL, NULL)`);
  assert.throws(() => db.exec(`INSERT INTO shares VALUES ('c3', 'x', 'everything', 'x', 1, 'p', 'u', 'k', 'active', 'c', 'e', NULL, NULL)`));
  const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'shares'").all() as Array<{ name: string }>;
  assert.ok(indexes.some((i) => i.name === 'idx_shares_status_expires'));

  // A second start leaves the widened table alone.
  initializeSchema(db);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM shares').get() as { n: number }).n, 2);
  db.close();
});

test('a projects table from before schema v11 gets icon columns; its projects have none yet and follow their name', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { initializeSchema } = await import('./schema.js');
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      goal TEXT NOT NULL DEFAULT '',
      constraints TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'planning', 'paused', 'done')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO projects (slug, name, created_at, updated_at) VALUES ('keyboard', '自作キーボード', 'c', 'u');
    PRAGMA user_version = 10;
  `);

  assert.equal(initializeSchema(db).previousVersion, 10);
  const row = db.prepare('SELECT slug, icon, icon_source FROM projects').get();
  assert.deepEqual(JSON.parse(JSON.stringify(row)), { slug: 'keyboard', icon: null, icon_source: 'auto' });
  assert.throws(() => db.exec("UPDATE projects SET icon_source = 'model'"));

  // A second start leaves the columns alone.
  db.exec("UPDATE projects SET icon = 'keyboard', icon_source = 'user'");
  initializeSchema(db);
  const again = db.prepare('SELECT icon, icon_source FROM projects').get();
  assert.deepEqual(JSON.parse(JSON.stringify(again)), { icon: 'keyboard', icon_source: 'user' });
  assert.ok((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version >= 11);
  db.close();
});

test('schema v12: projects get an origin, and waiting project suggestions and proposals are dropped', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { initializeSchema, SCHEMA_VERSION } = await import('./schema.js');
  const db = new DatabaseSync(':memory:');
  initializeSchema(db);
  // Back to v11: no origin column, and the AI still proposed projects.
  db.exec(`
    ALTER TABLE projects DROP COLUMN origin;
    INSERT INTO projects (slug, name, created_at, updated_at) VALUES ('keyboard', '自作キーボード', 'c', 'u');
    INSERT INTO items (kind, title, created_at, updated_at) VALUES ('idea', 'メモ', 'c', 'u');
    INSERT INTO enrichment_suggestions (item_id, kind, project_id, role, status, created_at)
      VALUES (1, 'project', 1, 'reference', 'pending', 'c'), (1, 'project', 1, 'reference', 'accepted', 'c');
    INSERT INTO enrichment_suggestions (item_id, kind, tag, status, created_at) VALUES (1, 'tag', 'qmk', 'pending', 'c');
    INSERT INTO project_proposals (name, slug, status, created_at)
      VALUES ('案1', 'a', 'pending', 'c'), ('案2', 'b', 'dismissed', 'c');
    PRAGMA user_version = 11;
  `);

  assert.equal(initializeSchema(db).previousVersion, 11);
  const project = db.prepare('SELECT slug, origin FROM projects').get();
  assert.deepEqual(JSON.parse(JSON.stringify(project)), { slug: 'keyboard', origin: 'user' });
  assert.throws(() => db.exec("UPDATE projects SET origin = 'robot'"));
  const suggestions = db.prepare('SELECT kind, status FROM enrichment_suggestions ORDER BY id').all();
  assert.deepEqual(JSON.parse(JSON.stringify(suggestions)), [
    { kind: 'project', status: 'accepted' },
    { kind: 'tag', status: 'pending' },
  ]);
  const proposals = db.prepare('SELECT name FROM project_proposals').all();
  assert.deepEqual(JSON.parse(JSON.stringify(proposals)), [{ name: '案2' }]);
  assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);

  // A second start changes nothing.
  db.exec("UPDATE projects SET origin = 'ai'");
  initializeSchema(db);
  assert.equal((db.prepare('SELECT origin FROM projects').get() as { origin: string }).origin, 'ai');
  db.close();
});
