import type { ItemKind, ItemLinkView, LinkRelation } from '../../types.js';
import { extractUrlsFromText, extractXStatusId } from '../../core/url.js';
import { escapeLikePattern } from '../sql.js';
import { BaseRepository } from './base.js';

/** Typed links between items, including URL-based auto-linking and unlink suppression. */
export class LinkRepository extends BaseRepository {
  linkItemsInternal(
    sourceId: number,
    targetId: number,
    relation: LinkRelation,
    note: string | null
  ): void {
    if (sourceId === targetId) return;
    const now = new Date().toISOString();
    // Explicit link clears any prior auto-link suppression for this pair
    this.db
      .prepare(
        'DELETE FROM suppressed_links WHERE (source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?)'
      )
      .run(sourceId, targetId, targetId, sourceId);
    this.db
      .prepare(
        `INSERT INTO item_links (source_id, target_id, relation, note, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(source_id, target_id, relation) DO UPDATE SET note = COALESCE(excluded.note, item_links.note)`
      )
      .run(sourceId, targetId, relation, note, now);
  }

  linkItems(
    sourceId: number,
    targetId: number,
    relation: LinkRelation = 'related',
    note: string | null = null
  ): ItemLinkView[] {
    this.withTransaction(() => {
      this.linkItemsInternal(sourceId, targetId, relation, note);
    });
    return this.getItemLinks(sourceId);
  }

  unlinkItems(sourceId: number, targetId: number, relation?: LinkRelation): boolean {
    return this.withTransaction(() => {
      const res = relation
        ? this.db
            .prepare('DELETE FROM item_links WHERE source_id = ? AND target_id = ? AND relation = ?')
            .run(sourceId, targetId, relation)
        : this.db
            .prepare(
              'DELETE FROM item_links WHERE (source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?)'
            )
            .run(sourceId, targetId, targetId, sourceId);

      // Record suppression in both directions so autoLinkMentionedUrls never resurrects it
      if (sourceId !== targetId) {
        const bothExist = this.db
          .prepare('SELECT COUNT(*) AS cnt FROM items WHERE id IN (?, ?)')
          .get(sourceId, targetId) as { cnt: number };
        if (Number(bothExist?.cnt ?? 0) === 2) {
          const suppress = this.db.prepare(
            'INSERT OR IGNORE INTO suppressed_links (source_id, target_id) VALUES (?, ?)'
          );
          suppress.run(sourceId, targetId);
          suppress.run(targetId, sourceId);
        }
      }

      return Number(res.changes) > 0;
    });
  }

  getItemLinks(itemId: number): ItemLinkView[] {
    return this.getItemLinksForItems([itemId]).get(itemId) ?? [];
  }

  /**
   * Links of many items in at most two queries (the links, then the linked items'
   * tags), instead of two per item. Items without links are absent from the map.
   * Per item, links are ordered outgoing before incoming, then by the other item's
   * id, then by link id.
   */
  getItemLinksForItems(itemIds: number[]): Map<number, ItemLinkView[]> {
    const result = new Map<number, ItemLinkView[]>();
    const ids = [...new Set(itemIds)];
    if (ids.length === 0) return result;
    const idPlaceholders = ids.map(() => '?').join(',');
    const rows = this.db
      .prepare(
        `SELECT l.source_id AS anchor_id, l.id AS id, 'outgoing' AS direction, l.relation, l.note,
                i.id AS other_id, i.kind, i.title, i.url, i.author, i.memo
         FROM item_links l
         JOIN items i ON i.id = l.target_id
         WHERE l.source_id IN (${idPlaceholders})
         UNION ALL
         SELECT l.target_id AS anchor_id, l.id AS id, 'incoming' AS direction, l.relation, l.note,
                i.id AS other_id, i.kind, i.title, i.url, i.author, i.memo
         FROM item_links l
         JOIN items i ON i.id = l.source_id
         WHERE l.target_id IN (${idPlaceholders})
         ORDER BY anchor_id ASC, direction ASC, other_id ASC, id ASC`
      )
      .all(...ids, ...ids) as Array<{
      anchor_id: number;
      id: number;
      direction: 'outgoing' | 'incoming';
      relation: LinkRelation;
      note: string | null;
      other_id: number;
      kind: ItemKind;
      title: string;
      url: string | null;
      author: string | null;
      memo: string | null;
    }>;

    if (rows.length === 0) return result;
    const otherIds = [...new Set(rows.map((r) => Number(r.other_id)))];
    const placeholders = otherIds.map(() => '?').join(',');
    const tagRows = this.db
      .prepare(
        `SELECT it.item_id, t.name FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id IN (${placeholders})`
      )
      .all(...otherIds) as Array<{ item_id: number; name: string }>;
    const tagMap = new Map<number, string[]>();
    for (const r of tagRows) {
      const list = tagMap.get(Number(r.item_id)) ?? [];
      list.push(r.name);
      tagMap.set(Number(r.item_id), list);
    }

    for (const r of rows) {
      const anchorId = Number(r.anchor_id);
      const list = result.get(anchorId) ?? [];
      list.push({
        id: Number(r.id),
        direction: r.direction,
        relation: r.relation,
        note: r.note ?? null,
        otherItem: {
          id: Number(r.other_id),
          kind: r.kind,
          title: r.title,
          url: r.url ?? null,
          author: r.author ?? null,
          memo: r.memo ?? null,
          tags: tagMap.get(Number(r.other_id)) ?? [],
        },
      });
      result.set(anchorId, list);
    }
    return result;
  }

  private inferAutoLinkRelation(sourceKind: ItemKind, targetKind: ItemKind): LinkRelation {
    if (sourceKind === 'idea') return 'inspired_by';
    if (sourceKind === 'article' && targetKind === 'tweet') return 'related';
    if (sourceKind === 'tweet' && targetKind === 'article') return 'explains';
    return 'related';
  }

  autoLinkMentionedUrls(itemId?: number): number {
    if (itemId !== undefined) {
      return this.autoLinkForSingleItem(itemId);
    }

    const allItems = this.db
      .prepare('SELECT id, kind, body, canonical_url FROM items')
      .all() as Array<{ id: number; kind: ItemKind; body: string; canonical_url: string | null }>;

    const suppressedRows = this.db
      .prepare('SELECT source_id, target_id FROM suppressed_links')
      .all() as Array<{ source_id: number; target_id: number }>;
    const suppressedSet = new Set<string>(
      suppressedRows.map((r) => `${Number(r.source_id)}:${Number(r.target_id)}`)
    );

    const byCanonical = new Map<string, { id: number; kind: ItemKind }>();
    const byXStatusId = new Map<string, { id: number; kind: ItemKind }>();
    for (const row of allItems) {
      if (row.canonical_url) {
        const entry = { id: Number(row.id), kind: row.kind };
        byCanonical.set(row.canonical_url, entry);
        const xid = extractXStatusId(row.canonical_url);
        if (xid && !byXStatusId.has(xid)) {
          byXStatusId.set(xid, entry);
        }
      }
    }

    let created = 0;
    this.withTransaction(() => {
      const insert = this.db.prepare(
        `INSERT OR IGNORE INTO item_links (source_id, target_id, relation, note, created_at)
         VALUES (?, ?, ?, ?, ?)`
      );
      const now = new Date().toISOString();

      for (const row of allItems) {
        const sourceId = Number(row.id);
        const mentioned = extractUrlsFromText(row.body);
        for (const url of mentioned) {
          let target = byCanonical.get(url);
          if (!target) {
            const xid = extractXStatusId(url);
            if (xid) target = byXStatusId.get(xid);
          }
          if (!target || target.id === sourceId) continue;
          if (suppressedSet.has(`${sourceId}:${target.id}`)) continue;

          const relation = this.inferAutoLinkRelation(row.kind, target.kind);
          const res = insert.run(sourceId, target.id, relation, 'URL参照から自動紐付け', now);
          if (Number(res.changes) > 0) created += 1;
        }
      }
    });
    return created;
  }

  private autoLinkForSingleItem(itemId: number): number {
    const item = this.db
      .prepare('SELECT id, kind, body, canonical_url FROM items WHERE id = ?')
      .get(itemId) as { id: number; kind: ItemKind; body: string; canonical_url: string | null } | undefined;
    if (!item) return 0;

    let created = 0;
    this.withTransaction(() => {
      const now = new Date().toISOString();
      const insert = this.db.prepare(
        `INSERT OR IGNORE INTO item_links (source_id, target_id, relation, note, created_at)
         VALUES (?, ?, ?, ?, ?)`
      );
      const isSuppressedStmt = this.db.prepare(
        'SELECT 1 FROM suppressed_links WHERE source_id = ? AND target_id = ? LIMIT 1'
      );
      const findByCanonical = this.db.prepare(
        'SELECT id, kind FROM items WHERE canonical_url = ? LIMIT 1'
      );
      const findByXStatus = this.db.prepare(
        "SELECT id, kind FROM items WHERE canonical_url LIKE ? ESCAPE '\\' LIMIT 1"
      );

      // 1. Outgoing URLs mentioned in this item's body
      const mentioned = extractUrlsFromText(item.body);
      for (const url of mentioned) {
        let target = findByCanonical.get(url) as { id: number; kind: ItemKind } | undefined;
        if (!target) {
          const xid = extractXStatusId(url);
          if (xid) {
            target = findByXStatus.get(`https://x.com/%/status/${xid}`) as
              | { id: number; kind: ItemKind }
              | undefined;
          }
        }
        if (!target) continue;
        const targetId = Number(target.id);
        if (targetId === itemId) continue;
        if (isSuppressedStmt.get(itemId, targetId)) continue;

        const relation = this.inferAutoLinkRelation(item.kind, target.kind);
        const res = insert.run(itemId, targetId, relation, 'URL参照から自動紐付け', now);
        if (Number(res.changes) > 0) created += 1;
      }

      // 2. Incoming links from existing items mentioning this item's canonical URL
      if (item.canonical_url) {
        const selfXid = extractXStatusId(item.canonical_url);
        let likePattern: string;
        if (selfXid) {
          likePattern = `%${escapeLikePattern(selfXid)}%`;
        } else {
          try {
            const parsed = new URL(item.canonical_url);
            const hostPath = `${parsed.hostname}${parsed.pathname === '/' ? '' : parsed.pathname}`;
            likePattern = `%${escapeLikePattern(hostPath.toLowerCase())}%`;
          } catch {
            likePattern = `%${escapeLikePattern(item.canonical_url.toLowerCase())}%`;
          }
        }

        const candidates = this.db
          .prepare(
            "SELECT id, kind, body FROM items WHERE id != ? AND LOWER(body) LIKE ? ESCAPE '\\'"
          )
          .all(itemId, likePattern) as Array<{ id: number; kind: ItemKind; body: string }>;

        for (const cand of candidates) {
          const candId = Number(cand.id);
          if (isSuppressedStmt.get(candId, itemId)) continue;
          const candUrls = extractUrlsFromText(cand.body);
          const matchesSelf = candUrls.some(
            (u) => u === item.canonical_url || (selfXid !== null && extractXStatusId(u) === selfXid)
          );
          if (!matchesSelf) continue;

          const relation = this.inferAutoLinkRelation(cand.kind, item.kind);
          const res = insert.run(candId, itemId, relation, 'URL参照から自動紐付け', now);
          if (Number(res.changes) > 0) created += 1;
        }
      }
    });

    return created;
  }
}
