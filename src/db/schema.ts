import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA_VERSION = 13;

export interface SchemaInitResult {
  previousVersion: number;
  schemaVersion: number;
  ftsRebuilt: boolean;
}

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  try {
    assertFts5Available(db);
  } catch (err) {
    db.close();
    throw err;
  }
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initializeSchema(db);
  return db;
}

/**
 * Search needs SQLite's FTS5, which node:sqlite only ships with from Node
 * 22.16 (22.x) and 24.0. Older Node versions fail here with a clear message
 * instead of "no such module: fts5" halfway through creating the schema.
 */
export function assertFts5Available(db: Pick<DatabaseSync, 'prepare'>): void {
  const row = db.prepare("SELECT sqlite_compileoption_used('ENABLE_FTS5') AS ok").get() as { ok?: unknown } | undefined;
  if (Number(row?.ok) !== 1) {
    throw new Error(
      `The SQLite built into Node.js ${process.version} has no FTS5, which ClipKura needs for search. ` +
        'Use Node.js 22.16 or later on the 22 line, or 24 or later.'
    );
  }
}

function populateFtsFromItems(db: DatabaseSync): void {
  db.exec(`
    DELETE FROM items_fts;
    INSERT INTO items_fts (rowid, title, body, memo, tags_text, author, url, image_text)
    SELECT
      i.id,
      i.title,
      i.body,
      COALESCE(i.memo, ''),
      COALESCE(
        (
          SELECT GROUP_CONCAT(t.name, ' ')
          FROM item_tags it
          JOIN tags t ON t.id = it.tag_id
          WHERE it.item_id = i.id
        ),
        ''
      ),
      COALESCE(i.author, ''),
      COALESCE(i.url, ''),
      COALESCE((SELECT d.description FROM item_image_descriptions d WHERE d.item_id = i.id), '')
    FROM items i;
  `);
}

/**
 * The shares table. A share comes from a project, some tags, or (schema v10) a keyword or AI search; the CHECK lists
 * them, so a new kind of share means rebuilding the table (widenShareSourceTypes).
 */
function sharesTableSql(name: string, ifNotExists = ''): string {
  return `CREATE TABLE ${ifNotExists} ${name} (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK (source_type IN ('project', 'tags', 'keyword', 'semantic')),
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
    );`;
}

const SHARE_COLUMNS =
  'id, title, source_type, source_label, item_count, path, url, key, status, created_at, expires_at, removed_at, last_error';

/** Schema v10: a shares table made before searches could be shared gets the wider CHECK; its rows stay as they are. */
function widenShareSourceTypes(db: DatabaseSync): void {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'shares'").get() as
    | { sql: string }
    | undefined;
  if (!row || row.sql.includes("'semantic'")) return;
  db.exec('BEGIN');
  try {
    db.exec(sharesTableSql('shares_v10'));
    db.exec(`INSERT INTO shares_v10 (${SHARE_COLUMNS}) SELECT ${SHARE_COLUMNS} FROM shares`);
    db.exec('DROP TABLE shares');
    db.exec('ALTER TABLE shares_v10 RENAME TO shares');
    db.exec('CREATE INDEX IF NOT EXISTS idx_shares_status_expires ON shares(status, expires_at)');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Schema v11: the icon in a project's sidebar mark. icon is a name from src/core/projectIcons.ts, or NULL while none
 * has been picked (the mark shows the first letter); icon_source says whether the embedding model picked it from the
 * name or the user chose it.
 */
const PROJECT_ICON_COLUMNS = [
  'icon TEXT',
  "icon_source TEXT NOT NULL DEFAULT 'auto' CHECK (icon_source IN ('auto', 'user'))",
];

/** Schema v11: a projects table from before icons gets the two columns; its projects get an icon at the next round. */
function addProjectIconColumns(db: DatabaseSync): void {
  const columns = new Set((db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>).map((c) => c.name));
  if (columns.has('icon')) return;
  db.exec('BEGIN');
  try {
    for (const column of PROJECT_ICON_COLUMNS) db.exec(`ALTER TABLE projects ADD COLUMN ${column}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Schema v12: whether the user made a project or the AI did (src/core/aiProjects.ts). */
const PROJECT_ORIGIN_COLUMN = "origin TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user', 'ai'))";

/** Schema v12: a projects table from before AI projects gets the column; every project in it is the user's. */
function addProjectOriginColumn(db: DatabaseSync): void {
  const columns = new Set((db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>).map((c) => c.name));
  if (columns.has('origin')) return;
  db.exec(`ALTER TABLE projects ADD COLUMN ${PROJECT_ORIGIN_COLUMN}`);
}

/**
 * Schema v12: the AI no longer proposes projects; it makes its own. Project suggestions still waiting on items, and
 * proposals still waiting in the projects tab, are dropped. Decided ones stay as a record.
 */
function dropWaitingProjectProposals(db: DatabaseSync): void {
  db.exec('BEGIN');
  try {
    db.exec("DELETE FROM enrichment_suggestions WHERE kind = 'project' AND status = 'pending'");
    db.exec("DELETE FROM project_proposals WHERE status = 'pending'");
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function initializeSchema(db: DatabaseSync): SchemaInitResult {
  const versionRow = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  const previousVersion = Number(versionRow?.user_version ?? 0);

  db.exec(`
    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN ('tweet', 'article', 'idea')),
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      url TEXT,
      canonical_url TEXT,
      author TEXT,
      memo TEXT,
      source_date TEXT,
      status TEXT NOT NULL DEFAULT 'reference' CHECK (status IN ('inbox', 'active', 'reference', 'done', 'archived')),
      raw_metadata TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_items_kind ON items(kind);
    CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);
    CREATE INDEX IF NOT EXISTS idx_items_canonical_url ON items(canonical_url);
    CREATE INDEX IF NOT EXISTS idx_items_source_date ON items(source_date);
    CREATE INDEX IF NOT EXISTS idx_items_created_at ON items(created_at);
    CREATE INDEX IF NOT EXISTS idx_items_updated_at ON items(updated_at);

    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS item_tags (
      item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (item_id, tag_id)
    );

    CREATE INDEX IF NOT EXISTS idx_item_tags_tag_id ON item_tags(tag_id);

    CREATE TABLE IF NOT EXISTS item_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      target_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      relation TEXT NOT NULL CHECK (relation IN ('inspired_by', 'related', 'explains', 'implements', 'supersedes')),
      note TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (source_id, target_id, relation)
    );

    CREATE INDEX IF NOT EXISTS idx_item_links_source ON item_links(source_id);
    CREATE INDEX IF NOT EXISTS idx_item_links_target ON item_links(target_id);

    CREATE TABLE IF NOT EXISTS suppressed_links (
      source_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      target_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      PRIMARY KEY (source_id, target_id)
    );

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      goal TEXT NOT NULL DEFAULT '',
      constraints TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'planning', 'paused', 'done')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      ${PROJECT_ICON_COLUMNS.join(',\n      ')},
      ${PROJECT_ORIGIN_COLUMN}
    );

    CREATE TABLE IF NOT EXISTS project_items (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'reference' CHECK (role IN ('idea', 'reference', 'architecture', 'ui_design', 'model_tool', 'decision', 'todo')),
      note TEXT,
      added_at TEXT NOT NULL,
      PRIMARY KEY (project_id, item_id)
    );

    CREATE INDEX IF NOT EXISTS idx_project_items_item ON project_items(item_id);

    -- Items loaded from the bundled sample data. They are deleted as soon as
    -- the vault gets an item of its own (see ItemRepository.purgeSampleItems).
    CREATE TABLE IF NOT EXISTS sample_items (
      item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE
    );

    -- Optional AI enrichment (schema v4). One row per item that was queued;
    -- the summary is model output and is kept apart from the user's memo.
    CREATE TABLE IF NOT EXISTS item_enrichments (
      item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
      summary TEXT,
      model TEXT,
      error TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      requested_at TEXT NOT NULL,
      next_attempt_at TEXT,
      started_at TEXT,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_item_enrichments_queue ON item_enrichments(status, requested_at);

    -- Project/tag changes the AI proposes. Nothing is applied until accepted;
    -- dismissed rows are kept so the same proposal is not made again. Since
    -- schema v12 only tags are proposed (the AI fills its own projects).
    CREATE TABLE IF NOT EXISTS enrichment_suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('project', 'tag')),
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      tag TEXT,
      role TEXT CHECK (role IS NULL OR role IN ('idea', 'reference', 'architecture', 'ui_design', 'model_tool', 'decision', 'todo')),
      reason TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'dismissed')),
      created_at TEXT NOT NULL,
      decided_at TEXT,
      CHECK ((kind = 'project' AND project_id IS NOT NULL) OR (kind = 'tag' AND tag IS NOT NULL))
    );

    CREATE INDEX IF NOT EXISTS idx_enrichment_suggestions_item ON enrichment_suggestions(item_id, status);

    -- Share links: encrypted pages published to GitHub Pages until they expire.
    -- The key lives only here and in the link; the published page holds ciphertext.
    ${sharesTableSql('shares', 'IF NOT EXISTS')}

    CREATE INDEX IF NOT EXISTS idx_shares_status_expires ON shares(status, expires_at);

    -- Images of saved posts and pages (schema v6). One row per item that was
    -- queued: the queue state plus, once done, the downloaded files as JSON
    -- ([{ file, sourceUrl, width, height }], file relative to the media dir).
    CREATE TABLE IF NOT EXISTS item_media (
      item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
      images TEXT NOT NULL DEFAULT '[]',
      error TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      requested_at TEXT NOT NULL,
      next_attempt_at TEXT,
      started_at TEXT,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_item_media_queue ON item_media(status, requested_at);

    -- What the AI wrote about an item's images, for searching (schema v13): the
    -- queue state plus the text. edited_at: the user rewrote it. 'excluded': the
    -- user deleted it and none is made again. image_key: which images it is about.
    CREATE TABLE IF NOT EXISTS item_image_descriptions (
      item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed', 'excluded')),
      description TEXT,
      model TEXT,
      image_key TEXT,
      edited_at TEXT,
      error TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      requested_at TEXT NOT NULL,
      next_attempt_at TEXT,
      started_at TEXT,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_item_image_descriptions_queue ON item_image_descriptions(status, requested_at);

    -- New projects the AI proposed from the vault's items (schema v7). Nothing
    -- was created until accepted. items is JSON: [{ "itemId": 1, "role": "reference" }].
    -- No longer written: since schema v12 the AI makes its own projects
    -- (origin = 'ai'). Kept as a record of what was accepted or dismissed.
    CREATE TABLE IF NOT EXISTS project_proposals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      goal TEXT NOT NULL DEFAULT '',
      reason TEXT,
      items TEXT NOT NULL DEFAULT '[]',
      model TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'dismissed')),
      project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      decided_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_project_proposals_status ON project_proposals(status, id);

    -- X post recommendations (schema v8). Search terms and followed accounts
    -- (auto rows the user switched off are kept so they stay off), one row per
    -- run, and the posts each run picked. A post is never picked twice.
    CREATE TABLE IF NOT EXISTS recommend_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN ('keyword', 'account')),
      value TEXT NOT NULL,
      origin TEXT NOT NULL CHECK (origin IN ('auto', 'manual')),
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE (kind, value)
    );

    CREATE TABLE IF NOT EXISTS recommend_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recommendation_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trigger TEXT NOT NULL CHECK (trigger IN ('schedule', 'manual')),
      status TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed')),
      started_at TEXT NOT NULL,
      finished_at TEXT,
      error TEXT,
      query_count INTEGER,
      candidate_count INTEGER,
      picked INTEGER,
      used_ai INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS recommendations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id INTEGER REFERENCES recommendation_runs(id) ON DELETE SET NULL,
      post_id TEXT NOT NULL UNIQUE,
      url TEXT NOT NULL,
      author TEXT NOT NULL,
      author_name TEXT,
      text TEXT NOT NULL,
      quoted_text TEXT,
      posted_at TEXT NOT NULL,
      likes INTEGER NOT NULL DEFAULT 0,
      reposts INTEGER NOT NULL DEFAULT 0,
      media_count INTEGER NOT NULL DEFAULT 0,
      source_kind TEXT NOT NULL CHECK (source_kind IN ('keyword', 'account')),
      source_value TEXT NOT NULL,
      slot TEXT NOT NULL DEFAULT 'match' CHECK (slot IN ('match', 'explore')),
      reason TEXT,
      related_item_ids TEXT NOT NULL DEFAULT '[]',
      score REAL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'saved', 'dismissed', 'expired')),
      item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      decided_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_recommendations_status ON recommendations(status, id);
    CREATE INDEX IF NOT EXISTS idx_recommendations_run ON recommendations(run_id);

    -- Vectors for AI search (schema v9), one per item. text_hash is the hash of
    -- the text the vector was made from: when the item's text changes, or the
    -- model does, the vector is made again. vector holds float32 values.
    CREATE TABLE IF NOT EXISTS item_embeddings (
      item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
      model TEXT NOT NULL,
      text_hash TEXT NOT NULL,
      dims INTEGER NOT NULL,
      vector BLOB NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- What the user undid of the AI's projects (schema v12), so the AI does not
    -- do it again: an item taken out of one of its projects is not put back,
    -- and the name of one deleted is not made again.
    CREATE TABLE IF NOT EXISTS ai_project_removals (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      removed_at TEXT NOT NULL,
      PRIMARY KEY (project_id, item_id)
    );

    CREATE TABLE IF NOT EXISTS ai_project_dismissals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      dismissed_at TEXT NOT NULL
    );
  `);

  let ftsRebuilt = false;
  const ftsExists = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'items_fts'")
    .get() as { name: string } | undefined;

  if (ftsExists) {
    const ftsCols = db.prepare('PRAGMA table_info(items_fts)').all() as Array<{ name: string }>;
    // The newest column (schema v13); an index without it is built again from the items.
    const isCurrent = ftsCols.some((c) => c.name === 'image_text');
    if (!isCurrent) {
      db.exec('BEGIN');
      try {
        db.exec('DROP TABLE items_fts');
        db.exec(`
          CREATE VIRTUAL TABLE items_fts USING fts5(
            title,
            body,
            memo,
            tags_text,
            author,
            url,
            image_text,
            tokenize='trigram'
          );
        `);
        populateFtsFromItems(db);
        db.exec('COMMIT');
        ftsRebuilt = true;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
  } else {
    db.exec(`
      CREATE VIRTUAL TABLE items_fts USING fts5(
        title,
        body,
        memo,
        tags_text,
        author,
        url,
        image_text,
        tokenize='trigram'
      );
    `);
    const itemCount = (db.prepare('SELECT COUNT(*) AS cnt FROM items').get() as { cnt: number }).cnt;
    if (Number(itemCount) > 0) {
      db.exec('BEGIN');
      try {
        populateFtsFromItems(db);
        db.exec('COMMIT');
        ftsRebuilt = true;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
  }

  widenShareSourceTypes(db);
  addProjectIconColumns(db);
  addProjectOriginColumn(db);
  if (previousVersion > 0 && previousVersion < 12) dropWaitingProjectProposals(db);

  if (previousVersion < SCHEMA_VERSION) {
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  }

  return {
    previousVersion,
    schemaVersion: SCHEMA_VERSION,
    ftsRebuilt,
  };
}
