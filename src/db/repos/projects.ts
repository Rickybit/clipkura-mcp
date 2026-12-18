import type { Project, ProjectDetail, ProjectItemRole, ProjectOrigin, ProjectStatus } from '../../types.js';
import { isProjectIconName, type ProjectIconName } from '../../core/projectIcons.js';
import { slugify } from '../../core/text.js';
import type { RawItemRow, RawProjectRow } from '../rows.js';
import { BaseRepository } from './base.js';

/** Projects and item-to-project assignments. */
export class ProjectRepository extends BaseRepository {
  // --- Projects --------------------------------------------------------------

  listProjects(): Project[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM projects ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'planning' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, updated_at DESC"
      )
      .all() as unknown as RawProjectRow[];

    const counts = this.db
      .prepare('SELECT project_id, role, COUNT(*) AS cnt FROM project_items GROUP BY project_id, role')
      .all() as Array<{ project_id: number; role: string; cnt: number }>;

    const countMap = new Map<number, { total: number; roles: Record<string, number> }>();
    for (const c of counts) {
      const pid = Number(c.project_id);
      const entry = countMap.get(pid) ?? { total: 0, roles: {} };
      entry.total += Number(c.cnt);
      entry.roles[c.role] = Number(c.cnt);
      countMap.set(pid, entry);
    }

    return rows.map((row) => {
      const proj = this.mapProjectRow(row);
      const c = countMap.get(proj.id);
      proj.itemCount = c?.total ?? 0;
      proj.roleCounts = c?.roles ?? {};
      return proj;
    });
  }

  getProject(slug: string): ProjectDetail | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE slug = ?').get(slug) as RawProjectRow | undefined;
    if (!row) return null;
    const project = this.mapProjectRow(row);

    const joined = this.db
      .prepare(
        `SELECT pi.role, pi.note AS role_note, pi.added_at, i.*
         FROM project_items pi
         JOIN items i ON i.id = pi.item_id
         WHERE pi.project_id = ?
         ORDER BY pi.added_at DESC, i.id DESC`
      )
      .all(project.id) as unknown as Array<
      RawItemRow & { role: ProjectItemRole; role_note: string | null; added_at: string }
    >;

    const items = joined.map((r) => this.mapItemRow(r));
    this.hydrateItems(items);

    const entries = joined.map((r, idx) => ({
      role: r.role,
      note: r.role_note ?? null,
      addedAt: r.added_at,
      item: items[idx],
    }));

    const roleCounts: Record<string, number> = {};
    for (const e of entries) {
      roleCounts[e.role] = (roleCounts[e.role] ?? 0) + 1;
    }

    return {
      ...project,
      itemCount: entries.length,
      roleCounts,
      items: entries,
    };
  }

  upsertProject(input: {
    slug?: string;
    name: string;
    description?: string;
    goal?: string;
    constraints?: string;
    status?: ProjectStatus;
  }): Project {
    const trimmedName = input.name.trim();
    const explicitSlug = input.slug?.trim().toLowerCase() || '';
    let slug = explicitSlug || slugify(trimmedName);
    const now = new Date().toISOString();

    let existing = this.db.prepare('SELECT * FROM projects WHERE slug = ?').get(slug) as
      | RawProjectRow
      | undefined;

    // Avoid silent overwrite on accidental auto-slug collision when slug was not explicitly passed
    if (!explicitSlug && existing && existing.name.trim() !== trimmedName) {
      let suffix = 2;
      while (true) {
        const candidate = `${slug}-${suffix}`;
        const collision = this.db
          .prepare('SELECT * FROM projects WHERE slug = ?')
          .get(candidate) as RawProjectRow | undefined;
        if (!collision || collision.name.trim() === trimmedName) {
          slug = candidate;
          existing = collision;
          break;
        }
        suffix += 1;
      }
    }

    if (existing) {
      // An icon picked from the old name goes with it; the next round picks one for the new name.
      this.db
        .prepare(
          `UPDATE projects SET name = ?, description = ?, goal = ?, constraints = ?, status = ?, updated_at = ?,
             icon = CASE WHEN icon_source = 'auto' AND name <> ? THEN NULL ELSE icon END
           WHERE slug = ?`
        )
        .run(
          trimmedName,
          input.description ?? existing.description,
          input.goal ?? existing.goal,
          input.constraints ?? existing.constraints,
          input.status ?? existing.status,
          now,
          trimmedName,
          slug
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO projects (slug, name, description, goal, constraints, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          slug,
          trimmedName,
          input.description ?? '',
          input.goal ?? '',
          input.constraints ?? '',
          input.status ?? 'active',
          now,
          now
        );
    }

    const row = this.db.prepare('SELECT * FROM projects WHERE slug = ?').get(slug) as unknown as RawProjectRow;
    return this.mapProjectRow(row);
  }

  /** A project without its items, or null when there is none with this slug. */
  findProject(slug: string): Project | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE slug = ?').get(slug) as RawProjectRow | undefined;
    return row ? this.mapProjectRow(row) : null;
  }

  /**
   * The user's choice of icon for a project, or null to have it follow the name again (the next round picks one).
   * Returns the project, or null when there is none with this slug.
   */
  setProjectIcon(slug: string, icon: ProjectIconName | null): Project | null {
    const res = this.db
      .prepare('UPDATE projects SET icon = ?, icon_source = ? WHERE slug = ?')
      .run(icon, icon ? 'user' : 'auto', slug);
    return Number(res.changes) === 0 ? null : this.findProject(slug);
  }

  /**
   * Every project with the icon it has now (null for none, or for a name no longer in the list), oldest first: the
   * order in which projects without one get theirs, so that an older project keeps the better match.
   */
  listProjectIcons(): Array<{
    id: number;
    name: string;
    origin: ProjectOrigin;
    icon: ProjectIconName | null;
    storedIcon: string | null;
  }> {
    const rows = this.db.prepare('SELECT id, name, origin, icon FROM projects ORDER BY id ASC').all() as Array<{
      id: number;
      name: string;
      origin: string;
      icon: string | null;
    }>;
    return rows.map((r) => ({
      id: Number(r.id),
      name: r.name,
      origin: r.origin === 'ai' ? 'ai' : 'user',
      icon: isProjectIconName(r.icon) ? r.icon : null,
      storedIcon: r.icon,
    }));
  }

  /**
   * Saves an icon picked from a project's name. Does nothing (and returns false) when the project changed since it
   * was read: renamed, given an icon by the user, or deleted.
   */
  savePickedIcon(id: number, name: string, storedIcon: string | null, icon: ProjectIconName): boolean {
    const res = this.db
      .prepare("UPDATE projects SET icon = ?, icon_source = 'auto' WHERE id = ? AND name = ? AND icon IS ?")
      .run(icon, id, name, storedIcon);
    return Number(res.changes) > 0;
  }

  /** Deletes a project (its items stay in the vault). The name of an AI project is kept, so the AI does not make it again. */
  deleteProject(slug: string, now: string = new Date().toISOString()): boolean {
    return this.withTransaction(() => {
      const row = this.db.prepare('SELECT name, origin FROM projects WHERE slug = ?').get(slug) as
        | { name: string; origin: string }
        | undefined;
      if (!row) return false;
      if (row.origin === 'ai') {
        this.db.prepare('INSERT INTO ai_project_dismissals (name, dismissed_at) VALUES (?, ?)').run(row.name, now);
      }
      this.db.prepare('DELETE FROM projects WHERE slug = ?').run(slug);
      return true;
    });
  }

  /**
   * Makes an AI project the user's: it moves to their list, and the AI no longer adds to it. Returns the project, or
   * null when there is no AI project with this slug.
   */
  adoptProject(slug: string, now: string = new Date().toISOString()): Project | null {
    const res = this.db
      .prepare("UPDATE projects SET origin = 'user', updated_at = ? WHERE slug = ? AND origin = 'ai'")
      .run(now, slug);
    return Number(res.changes) === 0 ? null : this.findProject(slug);
  }

  assignItemToProjectInternal(
    slug: string,
    itemId: number,
    role: ProjectItemRole = 'reference',
    note: string | null = null
  ): void {
    const proj = this.db.prepare('SELECT id FROM projects WHERE slug = ?').get(slug) as { id: number } | undefined;
    if (!proj) return;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO project_items (project_id, item_id, role, note, added_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(project_id, item_id) DO UPDATE SET role = excluded.role, note = COALESCE(excluded.note, project_items.note)`
      )
      .run(proj.id, itemId, role, note, now);
    this.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(now, proj.id);
  }

  assignItemToProject(
    slug: string,
    itemId: number,
    role: ProjectItemRole = 'reference',
    note: string | null = null
  ): boolean {
    const proj = this.db.prepare('SELECT id FROM projects WHERE slug = ?').get(slug) as { id: number } | undefined;
    const item = this.db.prepare('SELECT id FROM items WHERE id = ?').get(itemId) as { id: number } | undefined;
    if (!proj || !item) return false;
    this.withTransaction(() => {
      this.assignItemToProjectInternal(slug, itemId, role, note);
      // Put back by hand into an AI project it was taken out of: the AI may keep it there again.
      this.db.prepare('DELETE FROM ai_project_removals WHERE project_id = ? AND item_id = ?').run(proj.id, itemId);
    });
    return true;
  }

  /** Takes an item out of a project. Out of an AI project, it stays out: the AI does not put it back. */
  removeItemFromProject(slug: string, itemId: number, now: string = new Date().toISOString()): boolean {
    const proj = this.db.prepare('SELECT id, origin FROM projects WHERE slug = ?').get(slug) as
      | { id: number; origin: string }
      | undefined;
    if (!proj) return false;
    return this.withTransaction(() => {
      const res = this.db.prepare('DELETE FROM project_items WHERE project_id = ? AND item_id = ?').run(proj.id, itemId);
      if (Number(res.changes) === 0) return false;
      if (proj.origin === 'ai') {
        this.db
          .prepare('INSERT OR IGNORE INTO ai_project_removals (project_id, item_id, removed_at) VALUES (?, ?, ?)')
          .run(proj.id, itemId, now);
      }
      return true;
    });
  }
}
