import type {
  CreateItemInput,
  ItemKind,
  ItemStatus,
  UpdateItemInput,
  VaultItem,
  VaultItemDetail,
} from '../../types.js';
import { assertSafeHttpUrlSyntax, extractXStatusId, normalizeUrl } from '../../core/url.js';
import type { RawItemRow } from '../rows.js';
import { BaseRepository } from './base.js';
import type { VaultDb } from '../connection.js';
import type { LinkRepository } from './links.js';
import type { ProjectRepository } from './projects.js';

export function cleanTags(tags: string[] | undefined): string[] {
  if (!tags) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

function inferDefaultStatus(kind: ItemKind, memo: string | null | undefined, tags: string[]): ItemStatus {
  const memoText = memo || '';
  if (/後でやる|あとでやる|試す|触ってみる/.test(memoText) || tags.some((t) => /後でやる|あとでやる/.test(t))) {
    return 'active';
  }
  if (kind === 'idea') return 'active';
  return 'reference';
}

/** Item CRUD, tags and the FTS index. */
export class ItemRepository extends BaseRepository {
  constructor(
    db: VaultDb,
    private readonly links: LinkRepository,
    private readonly projects: ProjectRepository,
  ) {
    super(db);
  }

  private pruneOrphanTags(): void {
    this.db.exec('DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM item_tags)');
  }

  private setItemTags(itemId: number, tags: string[]): string[] {
    const cleaned = cleanTags(tags);
    this.db.prepare('DELETE FROM item_tags WHERE item_id = ?').run(itemId);
    const insertTag = this.db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)');
    const getTagId = this.db.prepare('SELECT id FROM tags WHERE name = ?');
    const insertJoin = this.db.prepare('INSERT OR IGNORE INTO item_tags (item_id, tag_id) VALUES (?, ?)');

    for (const tag of cleaned) {
      insertTag.run(tag);
      const row = getTagId.get(tag) as { id: number } | undefined;
      if (row) {
        insertJoin.run(itemId, row.id);
      }
    }
    this.pruneOrphanTags();
    return cleaned;
  }

  /** Writes an item's row of the search index again, after anything searchable about it changed. */
  syncFts(itemId: number): void {
    const row = this.db
      .prepare('SELECT id, title, body, memo, author, url FROM items WHERE id = ?')
      .get(itemId) as
      | {
          id: number;
          title: string;
          body: string;
          memo: string | null;
          author: string | null;
          url: string | null;
        }
      | undefined;
    this.db.prepare('DELETE FROM items_fts WHERE rowid = ?').run(itemId);
    if (!row) return;
    const tagRows = this.db
      .prepare(
        `SELECT t.name FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = ?`
      )
      .all(itemId) as Array<{ name: string }>;
    const tagsText = tagRows.map((r) => r.name).join(' ');
    const image = this.db.prepare('SELECT description FROM item_image_descriptions WHERE item_id = ?').get(itemId) as
      | { description: string | null }
      | undefined;
    this.db
      .prepare(
        'INSERT INTO items_fts (rowid, title, body, memo, tags_text, author, url, image_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(itemId, row.title, row.body, row.memo ?? '', tagsText, row.author ?? '', row.url ?? '', image?.description ?? '');
  }

  rebuildFtsIndex(): void {
    this.withTransaction(() => {
      this.db.exec('DELETE FROM items_fts');
      const ids = this.db.prepare('SELECT id FROM items').all() as Array<{ id: number }>;
      for (const { id } of ids) {
        this.syncFts(Number(id));
      }
    });
  }

  findByUrl(url: string): VaultItem | null {
    const canonical = normalizeUrl(url);
    if (!canonical) return null;
    let row = this.db
      .prepare('SELECT * FROM items WHERE canonical_url = ? OR url = ? LIMIT 1')
      .get(canonical, url.trim()) as RawItemRow | undefined;

    if (!row) {
      const statusId = extractXStatusId(url);
      if (statusId) {
        row = this.db
          .prepare("SELECT * FROM items WHERE canonical_url LIKE ? ESCAPE '\\' LIMIT 1")
          .get(`https://x.com/%/status/${statusId}`) as RawItemRow | undefined;
      }
    }

    if (!row) return null;
    return this.hydrateItems([this.mapItemRow(row)])[0];
  }

  /** Many items (tags, projects, link counts, images hydrated) in five queries; missing ids are absent. */
  getItemsByIds(ids: number[]): Map<number, VaultItem> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = this.db
      .prepare(`SELECT * FROM items WHERE id IN (${unique.map(() => '?').join(',')})`)
      .all(...unique) as unknown as RawItemRow[];
    const items = this.hydrateItems(rows.map((r) => this.mapItemRow(r)));
    return new Map(items.map((item) => [item.id, item]));
  }

  getItemById(id: number): VaultItemDetail | null {
    const row = this.db.prepare('SELECT * FROM items WHERE id = ?').get(id) as RawItemRow | undefined;
    if (!row) return null;
    const item = this.hydrateItems([this.mapItemRow(row)])[0];
    const links = this.links.getItemLinks(id);
    return {
      ...item,
      projects: item.projects ?? [],
      links,
    };
  }

  /**
   * Inserts an item. A sample item (options.sample, used when importing the
   * bundled sample data) is marked as such; any other item is the user's own,
   * so the sample items are deleted in the same transaction.
   */
  createItem(input: CreateItemInput, options: { sample?: boolean } = {}): VaultItemDetail {
    const trimmedUrl = input.url?.trim() || null;
    if (trimmedUrl) {
      assertSafeHttpUrlSyntax(trimmedUrl);
    }

    const now = new Date().toISOString();
    const createdAt = input.createdAt || now;
    const canonicalUrl = normalizeUrl(trimmedUrl);
    const cleanedTags = cleanTags(input.tags);
    const status = input.status ?? inferDefaultStatus(input.kind, input.memo, cleanedTags);
    const rawMeta = input.rawMetadata ? JSON.stringify(input.rawMetadata) : null;

    const newId = this.withTransaction(() => {
      let insertedId: number;
      if (input.id !== undefined) {
        this.db
          .prepare(
            `INSERT INTO items (id, kind, title, body, url, canonical_url, author, memo, source_date, status, raw_metadata, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            input.id,
            input.kind,
            input.title.trim(),
            input.body ?? '',
            trimmedUrl,
            canonicalUrl,
            input.author?.trim() || null,
            input.memo?.trim() || null,
            input.sourceDate?.trim() || null,
            status,
            rawMeta,
            createdAt,
            now
          );
        insertedId = input.id;
      } else {
        const res = this.db
          .prepare(
            `INSERT INTO items (kind, title, body, url, canonical_url, author, memo, source_date, status, raw_metadata, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            input.kind,
            input.title.trim(),
            input.body ?? '',
            trimmedUrl,
            canonicalUrl,
            input.author?.trim() || null,
            input.memo?.trim() || null,
            input.sourceDate?.trim() || null,
            status,
            rawMeta,
            createdAt,
            now
          );
        insertedId = Number(res.lastInsertRowid);
      }

      this.setItemTags(insertedId, cleanedTags);
      this.syncFts(insertedId);

      if (input.projectSlugs && input.projectSlugs.length > 0) {
        for (const p of input.projectSlugs) {
          const slug = typeof p === 'string' ? p : p.slug;
          const role = typeof p === 'string' ? (input.kind === 'idea' ? 'idea' : 'reference') : p.role ?? 'reference';
          const note = typeof p === 'string' ? null : p.note ?? null;
          this.projects.assignItemToProjectInternal(slug, insertedId, role, note);
        }
      }

      if (input.relatedItemIds && input.relatedItemIds.length > 0) {
        for (const rel of input.relatedItemIds) {
          const targetId = typeof rel === 'number' ? rel : rel.targetId;
          const relation = typeof rel === 'number' ? (input.kind === 'idea' ? 'inspired_by' : 'related') : rel.relation ?? 'related';
          const note = typeof rel === 'number' ? null : rel.note ?? null;
          if (targetId !== insertedId) {
            this.links.linkItemsInternal(insertedId, targetId, relation, note);
          }
        }
      }

      if (options.sample) {
        this.db.prepare('INSERT INTO sample_items (item_id) VALUES (?)').run(insertedId);
      } else {
        this.purgeSampleItems();
      }

      return insertedId;
    });

    const detail = this.getItemById(newId);
    if (!detail) throw new Error(`Failed to load created item ${newId}`);
    return detail;
  }

  updateItem(id: number, patch: UpdateItemInput): VaultItemDetail | null {
    const existing = this.db.prepare('SELECT * FROM items WHERE id = ?').get(id) as RawItemRow | undefined;
    if (!existing) return null;

    const nextUrl = patch.url !== undefined ? (patch.url?.trim() || null) : existing.url;
    if (patch.url !== undefined && nextUrl) {
      assertSafeHttpUrlSyntax(nextUrl);
    }

    const now = new Date().toISOString();
    const nextKind = patch.kind ?? existing.kind;
    const nextTitle = patch.title !== undefined ? patch.title.trim() : existing.title;
    const nextBody = patch.body !== undefined ? patch.body : existing.body;
    const nextCanonical = normalizeUrl(nextUrl);
    const nextAuthor = patch.author !== undefined ? (patch.author?.trim() || null) : existing.author;
    const nextMemo = patch.memo !== undefined ? (patch.memo?.trim() || null) : existing.memo;
    const nextSourceDate = patch.sourceDate !== undefined ? (patch.sourceDate?.trim() || null) : existing.source_date;
    const nextStatus = patch.status ?? existing.status;
    const nextRawMeta =
      patch.rawMetadata !== undefined
        ? patch.rawMetadata
          ? JSON.stringify(patch.rawMetadata)
          : null
        : existing.raw_metadata;

    this.withTransaction(() => {
      this.db
        .prepare(
          `UPDATE items
           SET kind = ?, title = ?, body = ?, url = ?, canonical_url = ?, author = ?, memo = ?, source_date = ?, status = ?, raw_metadata = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextKind,
          nextTitle,
          nextBody,
          nextUrl,
          nextCanonical,
          nextAuthor,
          nextMemo,
          nextSourceDate,
          nextStatus,
          nextRawMeta,
          now,
          id
        );

      if (patch.tags !== undefined) {
        this.setItemTags(id, patch.tags);
      }
      this.syncFts(id);
    });

    return this.getItemById(id);
  }

  /**
   * Deletes every item that came from the bundled sample data, with their tags,
   * links and project assignments. Projects themselves stay. Returns the count.
   */
  purgeSampleItems(): number {
    if (!this.db.prepare('SELECT 1 FROM sample_items LIMIT 1').get()) return 0;
    return this.withTransaction(() => {
      const ids = (this.db.prepare('SELECT item_id FROM sample_items').all() as Array<{ item_id: number }>).map(
        (r) => Number(r.item_id)
      );
      const deleteItem = this.db.prepare('DELETE FROM items WHERE id = ?');
      const deleteFts = this.db.prepare('DELETE FROM items_fts WHERE rowid = ?');
      for (const id of ids) {
        deleteItem.run(id);
        deleteFts.run(id);
      }
      this.pruneOrphanTags();
      return ids.length;
    });
  }

  deleteItem(id: number): boolean {
    return this.withTransaction(() => {
      const res = this.db.prepare('DELETE FROM items WHERE id = ?').run(id);
      this.db.prepare('DELETE FROM items_fts WHERE rowid = ?').run(id);
      if (Number(res.changes) > 0) {
        this.pruneOrphanTags();
      }
      return Number(res.changes) > 0;
    });
  }
}
