import type { ItemKind, ItemStatus, TagCount, VaultStats } from '../../types.js';
import { BaseRepository } from './base.js';

/** Vault-wide counts and the tag list. */
export class StatsRepository extends BaseRepository {
  // --- Tags & Stats ----------------------------------------------------------

  listTags(): TagCount[] {
    const rows = this.db
      .prepare(
        `SELECT t.name AS tag, COUNT(it.item_id) AS count
         FROM tags t
         JOIN item_tags it ON it.tag_id = t.id
         GROUP BY t.id
         ORDER BY count DESC, t.name ASC`
      )
      .all() as Array<{ tag: string; count: number }>;
    return rows.map((r) => ({ tag: r.tag, count: Number(r.count) }));
  }

  getStats(): VaultStats {
    const totalRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM items').get() as { cnt: number };
    const kindRows = this.db
      .prepare('SELECT kind, COUNT(*) AS cnt FROM items GROUP BY kind')
      .all() as Array<{ kind: ItemKind; cnt: number }>;
    const statusRows = this.db
      .prepare('SELECT status, COUNT(*) AS cnt FROM items GROUP BY status')
      .all() as Array<{ status: ItemStatus; cnt: number }>;
    const tagRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM tags').get() as { cnt: number };
    const projRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM projects').get() as { cnt: number };
    const linkRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM item_links').get() as { cnt: number };
    const sampleRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM sample_items').get() as { cnt: number };

    const byKind: Record<ItemKind, number> = { tweet: 0, article: 0, idea: 0 };
    for (const r of kindRows) byKind[r.kind] = Number(r.cnt);

    const byStatus: Record<ItemStatus, number> = {
      inbox: 0,
      active: 0,
      reference: 0,
      done: 0,
      archived: 0,
    };
    for (const r of statusRows) byStatus[r.status] = Number(r.cnt);

    return {
      totalItems: Number(totalRow?.cnt ?? 0),
      byKind,
      byStatus,
      totalTags: Number(tagRow?.cnt ?? 0),
      totalProjects: Number(projRow?.cnt ?? 0),
      totalLinks: Number(linkRow?.cnt ?? 0),
      sampleItems: Number(sampleRow?.cnt ?? 0),
    };
  }
}
