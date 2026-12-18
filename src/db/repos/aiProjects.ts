import type { Project, ProjectItemRole, VaultItem } from '../../types.js';
import type { RawItemRow, RawProjectRow } from '../rows.js';
import { BaseRepository } from './base.js';

/** An AI project as the AI sees it when it sorts an item. */
export interface AiProjectSummary {
  id: number;
  slug: string;
  name: string;
  description: string;
  itemCount: number;
}

/** A new project the AI asks for, already checked and cleaned. */
export interface AiProjectDraft {
  name: string;
  slug: string;
  description: string;
}

/** An item the one-time build reads, with its AI summary when it has one. */
export interface AiProjectCandidate {
  item: VaultItem;
  summary: string | null;
}

export interface AiProjectGroup extends AiProjectDraft {
  items: Array<{ itemId: number; role: ProjectItemRole }>;
}

/** Names of deleted AI projects the AI is told about, newest first. */
const MAX_DISMISSED_NAMES = 50;

/** The same name whatever its width, case or spacing. */
export function projectNameKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

/**
 * The projects the AI makes and fills (origin = 'ai'), and what the user undid of them. The user's own projects are
 * never touched here.
 */
export class AiProjectRepository extends BaseRepository {
  /** Every AI project, the most recently changed first. */
  list(): AiProjectSummary[] {
    const rows = this.db
      .prepare(
        `SELECT p.id, p.slug, p.name, p.description,
                (SELECT COUNT(*) FROM project_items pi WHERE pi.project_id = p.id) AS item_count
         FROM projects p WHERE p.origin = 'ai'
         ORDER BY p.updated_at DESC, p.id DESC`
      )
      .all() as Array<{ id: number; slug: string; name: string; description: string; item_count: number }>;
    return rows.map((r) => ({
      id: Number(r.id),
      slug: r.slug,
      name: r.name,
      description: r.description,
      itemCount: Number(r.item_count),
    }));
  }

  /** Names of AI projects the user deleted, newest first: the AI does not make them again. */
  listDismissedNames(limit: number = MAX_DISMISSED_NAMES): string[] {
    const rows = this.db
      .prepare('SELECT name FROM ai_project_dismissals ORDER BY id DESC LIMIT ?')
      .all(limit) as Array<{ name: string }>;
    const seen = new Set<string>();
    const names: string[] = [];
    for (const { name } of rows) {
      const key = projectNameKey(name);
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(name);
    }
    return names;
  }

  /** The AI project with this name (whatever its width, case or spacing), or null. */
  findByName(name: string): AiProjectSummary | null {
    const key = projectNameKey(name);
    return this.list().find((p) => projectNameKey(p.name) === key) ?? null;
  }

  isDismissedName(name: string): boolean {
    const key = projectNameKey(name);
    const rows = this.db.prepare('SELECT name FROM ai_project_dismissals').all() as Array<{ name: string }>;
    return rows.some((r) => projectNameKey(r.name) === key);
  }

  /**
   * Puts an item into an AI project. Does nothing (and returns false) when the project is not the AI's (any more),
   * the item is in it already, the user took it out before, or either is gone.
   */
  assign(projectId: number, itemId: number, role: ProjectItemRole, now: string = new Date().toISOString()): boolean {
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO project_items (project_id, item_id, role, note, added_at)
         SELECT p.id, i.id, ?, NULL, ?
         FROM projects p, items i
         WHERE p.id = ? AND p.origin = 'ai' AND i.id = ?
           AND NOT EXISTS (SELECT 1 FROM ai_project_removals r WHERE r.project_id = p.id AND r.item_id = i.id)`
      )
      .run(role, now, projectId, itemId);
    if (Number(res.changes) === 0) return false;
    this.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(now, projectId);
    return true;
  }

  /** Makes an AI project. The slug gets -2, -3, ... when another project has it. */
  create(draft: AiProjectDraft, now: string = new Date().toISOString()): Project {
    let slug = draft.slug;
    for (let n = 2; this.db.prepare('SELECT 1 FROM projects WHERE slug = ?').get(slug); n += 1) slug = `${draft.slug}-${n}`;
    this.db
      .prepare(
        `INSERT INTO projects (slug, name, description, goal, constraints, status, origin, created_at, updated_at)
         VALUES (?, ?, ?, '', '', 'active', 'ai', ?, ?)`
      )
      .run(slug, draft.name, draft.description, now, now);
    const row = this.db.prepare('SELECT * FROM projects WHERE slug = ?').get(slug) as unknown as RawProjectRow;
    return this.mapProjectRow(row);
  }

  /**
   * The AI project for a name: the one already there, or a new one. Null when the user deleted an AI project of that
   * name, so it is not made again.
   */
  findOrCreate(draft: AiProjectDraft, now: string = new Date().toISOString()): { project: AiProjectSummary | Project; created: boolean } | null {
    return this.withTransaction(() => {
      const existing = this.findByName(draft.name);
      if (existing) return { project: existing, created: false };
      if (this.isDismissedName(draft.name)) return null;
      return { project: this.create(draft, now), created: true };
    });
  }

  /**
   * The one-time build: makes the groups the AI found into projects (or adds to the AI project of the same name) and
   * puts their items in. Returns how many projects were made and how many items went in.
   */
  createGroups(groups: AiProjectGroup[], now: string = new Date().toISOString()): { created: number; assigned: number } {
    return this.withTransaction(() => {
      let created = 0;
      let assigned = 0;
      for (const group of groups) {
        const found = this.findOrCreate(group, now);
        if (!found) continue;
        if (found.created) created += 1;
        for (const it of group.items) {
          if (this.assign(found.project.id, it.itemId, it.role, now)) assigned += 1;
        }
      }
      return { created, assigned };
    });
  }

  /** Items the one-time build reads, newest first: not archived and not sample data. */
  listBuildCandidates(limit: number): AiProjectCandidate[] {
    const rows = this.db
      .prepare(
        `SELECT i.*, e.summary AS ai_summary
         FROM items i
         LEFT JOIN item_enrichments e ON e.item_id = i.id
         WHERE i.status != 'archived'
           AND NOT EXISTS (SELECT 1 FROM sample_items s WHERE s.item_id = i.id)
         ORDER BY i.created_at DESC, i.id DESC
         LIMIT ?`
      )
      .all(limit) as unknown as Array<RawItemRow & { ai_summary: string | null }>;
    const items = this.hydrateItems(rows.map((r) => this.mapItemRow(r)));
    return items.map((item, idx) => ({ item, summary: rows[idx].ai_summary ?? null }));
  }
}
