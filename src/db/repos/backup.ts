import fs from 'node:fs';
import path from 'node:path';
import type {
  FullBackupItem,
  FullBackupLink,
  FullBackupProject,
  FullBackupProjectItem,
  FullBackupV2Json,
  LegacyExportJson,
  LinkRelation,
  ProjectItemRole,
} from '../../types.js';
import { extractXStatusId, normalizeUrl } from '../../core/url.js';
import { isProjectIconName } from '../../core/projectIcons.js';
import type { RawItemRow, RawProjectRow } from '../rows.js';
import { BaseRepository } from './base.js';
import type { VaultDb } from '../connection.js';
import type { ItemRepository } from './items.js';
import type { LinkRepository } from './links.js';
import type { ProjectBootstrapper } from './bootstrap.js';
import type { StatsRepository } from './stats.js';

export interface ImportResult {
  imported: number;
  skipped: number;
  linksCreated: number;
  projectsCreated: number;
}

/** JSON export/import (legacy v1 and full v2) and SQLite snapshots. */
export class BackupRepository extends BaseRepository {
  constructor(
    db: VaultDb,
    private readonly items: ItemRepository,
    private readonly links: LinkRepository,
    private readonly bootstrapper: ProjectBootstrapper,
    private readonly stats: StatsRepository,
  ) {
    super(db);
  }

  // --- Import, Export & SQLite Snapshot -------------------------------------

  importBackup(
    data: LegacyExportJson | FullBackupV2Json,
    options: { preserveIds?: boolean; autoLink?: boolean; bootstrapProjects?: boolean } = {}
  ): ImportResult {
    const isV2 = 'version' in data && data.version === 2;
    // The bundled sample data never mixes with the user's own items: it only goes
    // into a vault without them, and importing anything else replaces it.
    const isSample = (data as { sample?: unknown }).sample === true;

    return this.withTransaction(() => {
      if (isSample) {
        const own = Number(
          (
            this.db
              .prepare('SELECT COUNT(*) AS cnt FROM items WHERE id NOT IN (SELECT item_id FROM sample_items)')
              .get() as { cnt: number }
          ).cnt
        );
        if (own > 0) {
          throw new Error(`Sample data can only be loaded into a vault with no items of its own (this one has ${own})`);
        }
      } else if (data.items.length > 0) {
        this.items.purgeSampleItems();
      }

      const existingCount = Number(
        (this.db.prepare('SELECT COUNT(*) AS cnt FROM items').get() as { cnt: number }).cnt
      );
      const preserveIds = options.preserveIds ?? existingCount === 0;
      const idMap = new Map<number, number>();
      let imported = 0;
      let skipped = 0;
      let linksCreated = 0;
      let projectsCreated = 0;

      const checkIdExists = this.db.prepare('SELECT 1 FROM items WHERE id = ? LIMIT 1');
      const updateTimestamps = this.db.prepare('UPDATE items SET updated_at = ? WHERE id = ?');

      for (const rawItem of data.items) {
        const canonical = normalizeUrl(rawItem.url);
        let duplicateId: number | null = null;

        if (canonical) {
          let dup = this.db
            .prepare('SELECT id FROM items WHERE canonical_url = ? LIMIT 1')
            .get(canonical) as { id: number } | undefined;
          if (!dup) {
            const xid = extractXStatusId(rawItem.url);
            if (xid) {
              dup = this.db
                .prepare("SELECT id FROM items WHERE canonical_url LIKE ? ESCAPE '\\' LIMIT 1")
                .get(`https://x.com/%/status/${xid}`) as { id: number } | undefined;
            }
          }
          if (dup) duplicateId = Number(dup.id);
        } else {
          const dupIdea = this.db
            .prepare('SELECT id FROM items WHERE kind = ? AND title = ? LIMIT 1')
            .get(rawItem.kind, rawItem.title.trim()) as { id: number } | undefined;
          if (dupIdea) duplicateId = Number(dupIdea.id);
        }

        if (duplicateId !== null) {
          skipped += 1;
          if (typeof rawItem.id === 'number') {
            idMap.set(rawItem.id, duplicateId);
          }
          continue;
        }

        // Safely remap ID if preserveIds is false OR if the requested ID collides with an existing row
        let requestedId: number | undefined;
        if (preserveIds && typeof rawItem.id === 'number' && !checkIdExists.get(rawItem.id)) {
          requestedId = rawItem.id;
        }

        const v2Item = isV2 ? (rawItem as FullBackupItem) : null;
        const created = this.items.createItem(
          {
            id: requestedId,
            kind: rawItem.kind,
            title: rawItem.title,
            body: rawItem.body ?? '',
            url: rawItem.url ?? null,
            author: rawItem.author ?? null,
            memo: rawItem.memo ?? null,
            sourceDate: rawItem.sourceDate ?? null,
            status: v2Item?.status,
            rawMetadata: v2Item?.rawMetadata,
            tags: rawItem.tags ?? [],
            createdAt: rawItem.createdAt,
          },
          { sample: isSample }
        );

        if (v2Item?.updatedAt) {
          updateTimestamps.run(v2Item.updatedAt, created.id);
        }

        if (typeof rawItem.id === 'number') {
          idMap.set(rawItem.id, created.id);
        }
        imported += 1;
      }

      if (isV2) {
        const v2 = data as FullBackupV2Json;

        // 1. Restore projects
        const insertProj = this.db.prepare(
          `INSERT INTO projects (slug, name, description, goal, constraints, status, icon, icon_source, origin, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const findProjBySlug = this.db.prepare('SELECT id FROM projects WHERE slug = ?');

        for (const p of v2.projects ?? []) {
          const existingProj = findProjBySlug.get(p.slug) as { id: number } | undefined;
          if (!existingProj) {
            const now = new Date().toISOString();
            // An icon the user chose comes back as theirs; any other is picked again from the name.
            const icon = isProjectIconName(p.icon) ? p.icon : null;
            insertProj.run(
              p.slug,
              p.name,
              p.description ?? '',
              p.goal ?? '',
              p.constraints ?? '',
              p.status ?? 'active',
              icon,
              icon ? 'user' : 'auto',
              p.origin === 'ai' ? 'ai' : 'user',
              p.createdAt || now,
              p.updatedAt || now
            );
            projectsCreated += 1;
          }
        }

        // 2. Restore project_items
        const insertProjItem = this.db.prepare(
          `INSERT OR IGNORE INTO project_items (project_id, item_id, role, note, added_at)
           VALUES (?, ?, ?, ?, ?)`
        );
        for (const pi of v2.projectItems ?? []) {
          const projRow = findProjBySlug.get(pi.projectSlug) as { id: number } | undefined;
          const mappedItemId = idMap.get(pi.itemId) ?? pi.itemId;
          if (!projRow || !checkIdExists.get(mappedItemId)) continue;
          insertProjItem.run(
            Number(projRow.id),
            mappedItemId,
            pi.role ?? 'reference',
            pi.note ?? null,
            pi.addedAt || new Date().toISOString()
          );
        }

        // 3. Restore links
        const insertLink = this.db.prepare(
          `INSERT OR IGNORE INTO item_links (source_id, target_id, relation, note, created_at)
           VALUES (?, ?, ?, ?, ?)`
        );
        for (const l of v2.links ?? []) {
          const src = idMap.get(l.sourceId) ?? l.sourceId;
          const tgt = idMap.get(l.targetId) ?? l.targetId;
          if (src === tgt) continue;
          if (!checkIdExists.get(src) || !checkIdExists.get(tgt)) continue;
          const res = insertLink.run(
            src,
            tgt,
            l.relation ?? 'related',
            l.note ?? null,
            l.createdAt || new Date().toISOString()
          );
          if (Number(res.changes) > 0) linksCreated += 1;
        }

        // 4. Restore suppressed links
        if (v2.suppressedLinks && v2.suppressedLinks.length > 0) {
          const insertSuppressed = this.db.prepare(
            'INSERT OR IGNORE INTO suppressed_links (source_id, target_id) VALUES (?, ?)'
          );
          for (const sl of v2.suppressedLinks) {
            const src = idMap.get(sl.sourceId) ?? sl.sourceId;
            const tgt = idMap.get(sl.targetId) ?? sl.targetId;
            if (src === tgt) continue;
            if (!checkIdExists.get(src) || !checkIdExists.get(tgt)) continue;
            insertSuppressed.run(src, tgt);
          }
        }

        if (options.autoLink === true) {
          linksCreated += this.links.autoLinkMentionedUrls();
        }
        if (options.bootstrapProjects === true && (v2.projects?.length ?? 0) === 0) {
          projectsCreated += this.bootstrapper.bootstrapProjectsFromTags();
        }
      } else {
        if (options.autoLink !== false) {
          linksCreated = this.links.autoLinkMentionedUrls();
        }
        if (options.bootstrapProjects) {
          projectsCreated = this.bootstrapper.bootstrapProjectsFromTags();
        }
      }

      return { imported, skipped, linksCreated, projectsCreated };
    });
  }

  importLegacyExport(
    data: LegacyExportJson | FullBackupV2Json,
    options: { preserveIds?: boolean; autoLink?: boolean; bootstrapProjects?: boolean } = {}
  ): ImportResult {
    return this.importBackup(data, options);
  }

  exportLegacyJson(): LegacyExportJson {
    const rows = this.db.prepare('SELECT * FROM items ORDER BY id ASC').all() as unknown as RawItemRow[];
    const items = this.hydrateItems(rows.map((r) => this.mapItemRow(r)));
    const tags = this.stats.listTags();
    return {
      exportedAt: new Date().toISOString().slice(0, 10),
      total: items.length,
      items: items.map((item) => ({
        author: item.author,
        body: item.body,
        createdAt: item.createdAt,
        id: item.id,
        kind: item.kind,
        memo: item.memo,
        sourceDate: item.sourceDate,
        tags: item.tags,
        title: item.title,
        url: item.url,
      })),
      tags,
    };
  }

  exportFullJson(): FullBackupV2Json {
    const itemRows = this.db.prepare('SELECT * FROM items ORDER BY id ASC').all() as unknown as RawItemRow[];
    const hydratedItems = this.hydrateItems(itemRows.map((r) => this.mapItemRow(r)));

    const items: FullBackupItem[] = hydratedItems.map((item) => ({
      id: item.id,
      kind: item.kind,
      title: item.title,
      body: item.body,
      url: item.url,
      canonicalUrl: item.canonicalUrl,
      author: item.author,
      memo: item.memo,
      sourceDate: item.sourceDate,
      status: item.status,
      rawMetadata: item.rawMetadata,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      tags: item.tags,
    }));

    const projectRows = this.db
      .prepare('SELECT * FROM projects ORDER BY id ASC')
      .all() as unknown as RawProjectRow[];
    const projects: FullBackupProject[] = projectRows.map((row) => ({
      id: Number(row.id),
      slug: row.slug,
      name: row.name,
      description: row.description,
      goal: row.goal,
      constraints: row.constraints,
      status: row.status,
      ...(row.icon_source === 'user' && isProjectIconName(row.icon) ? { icon: row.icon } : {}),
      ...(row.origin === 'ai' ? { origin: 'ai' as const } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

    const projectItemRows = this.db
      .prepare(
        `SELECT p.slug AS project_slug, pi.item_id, pi.role, pi.note, pi.added_at
         FROM project_items pi
         JOIN projects p ON p.id = pi.project_id
         ORDER BY p.slug ASC, pi.item_id ASC`
      )
      .all() as Array<{
      project_slug: string;
      item_id: number;
      role: ProjectItemRole;
      note: string | null;
      added_at: string;
    }>;
    const projectItems: FullBackupProjectItem[] = projectItemRows.map((r) => ({
      projectSlug: r.project_slug,
      itemId: Number(r.item_id),
      role: r.role,
      note: r.note ?? null,
      addedAt: r.added_at,
    }));

    const linkRows = this.db
      .prepare('SELECT source_id, target_id, relation, note, created_at FROM item_links ORDER BY id ASC')
      .all() as Array<{
      source_id: number;
      target_id: number;
      relation: LinkRelation;
      note: string | null;
      created_at: string;
    }>;
    const links: FullBackupLink[] = linkRows.map((r) => ({
      sourceId: Number(r.source_id),
      targetId: Number(r.target_id),
      relation: r.relation,
      note: r.note ?? null,
      createdAt: r.created_at,
    }));

    const suppressedRows = this.db
      .prepare('SELECT source_id, target_id FROM suppressed_links ORDER BY source_id ASC, target_id ASC')
      .all() as Array<{ source_id: number; target_id: number }>;
    const suppressedLinks = suppressedRows.map((r) => ({
      sourceId: Number(r.source_id),
      targetId: Number(r.target_id),
    }));

    return {
      version: 2,
      exportedAt: new Date().toISOString(),
      items,
      projects,
      projectItems,
      links,
      suppressedLinks,
    };
  }

  createSnapshot(destPath: string): string {
    const resolved = path.resolve(destPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    const tmpPath = `${resolved}.tmp-${process.pid}-${Date.now()}`;
    try {
      this.db.prepare('VACUUM INTO ?').run(tmpPath);
      fs.renameSync(tmpPath, resolved);
      return resolved;
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
      throw err;
    }
  }
}
