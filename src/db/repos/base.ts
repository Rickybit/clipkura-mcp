import { isProjectIconName } from '../../core/projectIcons.js';
import type { Project, ProjectAssignmentSummary, ProjectItemRole, VaultItem } from '../../types.js';
import type { RawItemRow, RawProjectRow } from '../rows.js';
import { toItemImages } from './media-images.js';
import type { VaultDb } from '../connection.js';

/** Row mapping and item hydration shared by every repository. */
export abstract class BaseRepository {
  constructor(protected readonly db: VaultDb) {}

  protected withTransaction<T>(fn: () => T): T {
    return this.db.withTransaction(fn);
  }

  protected mapItemRow(row: RawItemRow): VaultItem {
    let rawMetadata: Record<string, unknown> | null = null;
    if (row.raw_metadata) {
      try {
        rawMetadata = JSON.parse(row.raw_metadata) as Record<string, unknown>;
      } catch {
        rawMetadata = null;
      }
    }
    return {
      id: Number(row.id),
      kind: row.kind,
      title: row.title,
      body: row.body,
      url: row.url ?? null,
      canonicalUrl: row.canonical_url ?? null,
      author: row.author ?? null,
      memo: row.memo ?? null,
      sourceDate: row.source_date ?? null,
      status: row.status,
      rawMetadata,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      tags: [],
    };
  }

  protected mapProjectRow(row: RawProjectRow): Project {
    return {
      id: Number(row.id),
      slug: row.slug,
      name: row.name,
      description: row.description,
      goal: row.goal,
      constraints: row.constraints,
      status: row.status,
      // A name a later version dropped from the list counts as none: the next round picks another.
      icon: isProjectIconName(row.icon) ? row.icon : null,
      iconSource: row.icon_source === 'user' ? 'user' : 'auto',
      origin: row.origin === 'ai' ? 'ai' : 'user',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  protected hydrateItems(items: VaultItem[]): VaultItem[] {
    if (items.length === 0) return items;
    const ids = items.map((i) => i.id);
    const placeholders = ids.map(() => '?').join(',');

    // Tags
    const tagRows = this.db
      .prepare(
        `SELECT it.item_id, t.name
         FROM item_tags it
         JOIN tags t ON t.id = it.tag_id
         WHERE it.item_id IN (${placeholders})
         ORDER BY t.name ASC`
      )
      .all(...ids) as Array<{ item_id: number; name: string }>;
    const tagMap = new Map<number, string[]>();
    for (const r of tagRows) {
      const list = tagMap.get(Number(r.item_id)) ?? [];
      list.push(r.name);
      tagMap.set(Number(r.item_id), list);
    }

    // Projects
    const projRows = this.db
      .prepare(
        `SELECT pi.item_id, p.id AS project_id, p.slug, p.name, p.origin, pi.role, pi.note
         FROM project_items pi
         JOIN projects p ON p.id = pi.project_id
         WHERE pi.item_id IN (${placeholders})
         ORDER BY p.name ASC`
      )
      .all(...ids) as Array<{
      item_id: number;
      project_id: number;
      slug: string;
      name: string;
      origin: string;
      role: ProjectItemRole;
      note: string | null;
    }>;
    const projMap = new Map<number, ProjectAssignmentSummary[]>();
    for (const r of projRows) {
      const list = projMap.get(Number(r.item_id)) ?? [];
      list.push({
        projectId: Number(r.project_id),
        slug: r.slug,
        name: r.name,
        origin: r.origin === 'ai' ? 'ai' : 'user',
        role: r.role,
        note: r.note ?? null,
      });
      projMap.set(Number(r.item_id), list);
    }

    // Link counts
    const linkRows = this.db
      .prepare(
        `SELECT item_id, COUNT(*) AS cnt FROM (
           SELECT source_id AS item_id FROM item_links WHERE source_id IN (${placeholders})
           UNION ALL
           SELECT target_id AS item_id FROM item_links WHERE target_id IN (${placeholders})
         ) GROUP BY item_id`
      )
      .all(...ids, ...ids) as Array<{ item_id: number; cnt: number }>;
    const linkCountMap = new Map<number, number>();
    for (const r of linkRows) {
      linkCountMap.set(Number(r.item_id), Number(r.cnt));
    }

    // Downloaded images (only items whose fetch finished)
    const mediaRows = this.db
      .prepare(
        `SELECT item_id, images FROM item_media
         WHERE item_id IN (${placeholders}) AND status = 'done' AND images != '[]'`
      )
      .all(...ids) as Array<{ item_id: number; images: string }>;
    const imageMap = new Map<number, ReturnType<typeof toItemImages>>();
    for (const r of mediaRows) {
      const images = toItemImages(r.images);
      if (images.length > 0) imageMap.set(Number(r.item_id), images);
    }

    for (const item of items) {
      item.tags = tagMap.get(item.id) ?? [];
      const images = imageMap.get(item.id);
      if (images) item.images = images;
      item.projects = projMap.get(item.id) ?? [];
      item.linkCount = linkCountMap.get(item.id) ?? 0;
    }
    return items;
  }
}
