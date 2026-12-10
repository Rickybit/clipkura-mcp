import type {
  ItemKind,
  ProjectDetail,
  ProjectItemRole,
  ProjectProposal,
  ProjectProposalItem,
  ProposalScope,
  VaultItem,
} from '../../types.js';
import type { RawItemRow } from '../rows.js';
import type { VaultDb } from '../connection.js';
import { BaseRepository } from './base.js';
import type { ProjectRepository } from './projects.js';

/** A validated proposal from the model, ready to store. */
export interface ProposalDraft {
  name: string;
  slug: string;
  description: string;
  goal: string;
  reason: string | null;
  items: Array<{ itemId: number; role: ProjectItemRole }>;
}

/** An item a proposal run reads, with its AI summary when it has one. */
export interface ProposalCandidate {
  item: VaultItem;
  summary: string | null;
}

export interface AcceptProposalInput {
  name?: string;
  /** An explicit slug must be free; the proposal's own slug gets a -2, -3, ... suffix when taken. */
  slug?: string;
  description?: string;
  goal?: string;
  /** Only these items of the proposal (default: all of them). */
  itemIds?: number[];
}

export type AcceptProposalOutcome =
  | { status: 'not_found' }
  | { status: 'already_decided' }
  | { status: 'slug_taken'; slug: string }
  | { status: 'no_items' }
  | { status: 'accepted'; project: ProjectDetail; assigned: number };

interface RawProposalRow {
  id: number;
  name: string;
  slug: string;
  description: string;
  goal: string;
  reason: string | null;
  items: string;
  model: string | null;
  status: 'pending' | 'accepted' | 'dismissed';
  created_at: string;
}

const MAX_REMEMBERED_DISMISSALS = 50;

function parseItems(json: string): Array<{ itemId: number; role: ProjectItemRole }> {
  try {
    const raw = JSON.parse(json) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((e): e is { itemId: number; role: ProjectItemRole } => !!e && typeof e === 'object' && Number.isInteger(e.itemId))
      .map((e) => ({ itemId: Number(e.itemId), role: e.role }));
  } catch {
    return [];
  }
}

/**
 * New projects the AI proposes from the vault. A run replaces the pending
 * proposals; accepting one creates the project and assigns its items,
 * dismissing one keeps its name so the same idea is not proposed again.
 */
export class ProposalRepository extends BaseRepository {
  constructor(
    db: VaultDb,
    private readonly projects: ProjectRepository
  ) {
    super(db);
  }

  /**
   * Items a run reads, newest first: not archived, not sample data, and (for
   * the default scope) in no project yet.
   */
  listCandidates(scope: ProposalScope, limit: number): ProposalCandidate[] {
    const rows = this.db
      .prepare(
        `SELECT i.*, e.summary AS ai_summary
         FROM items i
         LEFT JOIN item_enrichments e ON e.item_id = i.id
         WHERE i.status != 'archived'
           AND NOT EXISTS (SELECT 1 FROM sample_items s WHERE s.item_id = i.id)
           ${scope === 'unassigned' ? 'AND NOT EXISTS (SELECT 1 FROM project_items pi WHERE pi.item_id = i.id)' : ''}
         ORDER BY i.created_at DESC, i.id DESC
         LIMIT ?`
      )
      .all(limit) as unknown as Array<RawItemRow & { ai_summary: string | null }>;
    const items = this.hydrateItems(rows.map((r) => this.mapItemRow(r)));
    return items.map((item, idx) => ({ item, summary: rows[idx].ai_summary ?? null }));
  }

  countUnassigned(): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM items i
         WHERE i.status != 'archived'
           AND NOT EXISTS (SELECT 1 FROM sample_items s WHERE s.item_id = i.id)
           AND NOT EXISTS (SELECT 1 FROM project_items pi WHERE pi.item_id = i.id)`
      )
      .get() as { cnt: number };
    return Number(row.cnt);
  }

  /** Names of recently dismissed proposals, so the prompt can steer away from them. */
  listDismissedNames(): string[] {
    const rows = this.db
      .prepare(`SELECT name FROM project_proposals WHERE status = 'dismissed' ORDER BY id DESC LIMIT ?`)
      .all(MAX_REMEMBERED_DISMISSALS) as Array<{ name: string }>;
    return rows.map((r) => r.name);
  }

  listPending(): ProjectProposal[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, slug, description, goal, reason, items, model, status, created_at
         FROM project_proposals WHERE status = 'pending' ORDER BY id ASC`
      )
      .all() as unknown as RawProposalRow[];
    if (rows.length === 0) return [];

    const parsed = rows.map((r) => ({ row: r, items: parseItems(r.items) }));
    const ids = [...new Set(parsed.flatMap((p) => p.items.map((i) => i.itemId)))];
    const titles = new Map<number, { title: string; kind: ItemKind }>();
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      if (chunk.length === 0) continue;
      const found = this.db
        .prepare(`SELECT id, title, kind FROM items WHERE id IN (${chunk.map(() => '?').join(',')})`)
        .all(...chunk) as Array<{ id: number; title: string; kind: ItemKind }>;
      for (const f of found) titles.set(Number(f.id), { title: f.title, kind: f.kind });
    }

    return parsed.map(({ row, items }) => ({
      id: Number(row.id),
      name: row.name,
      slug: row.slug,
      description: row.description,
      goal: row.goal,
      reason: row.reason ?? null,
      items: items
        .filter((i) => titles.has(i.itemId))
        .map((i): ProjectProposalItem => ({ itemId: i.itemId, role: i.role, ...titles.get(i.itemId)! })),
      model: row.model ?? null,
      createdAt: row.created_at,
    }));
  }

  /** Stores a run's proposals in place of the pending ones (accepted and dismissed rows stay). */
  replacePending(drafts: ProposalDraft[], model: string | null, now: string = new Date().toISOString()): ProjectProposal[] {
    this.withTransaction(() => {
      this.db.prepare(`DELETE FROM project_proposals WHERE status = 'pending'`).run();
      const insert = this.db.prepare(
        `INSERT INTO project_proposals (name, slug, description, goal, reason, items, model, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
      );
      for (const d of drafts) {
        insert.run(d.name, d.slug, d.description, d.goal, d.reason, JSON.stringify(d.items), model, now);
      }
    });
    return this.listPending();
  }

  private slugExists(slug: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM projects WHERE slug = ?').get(slug));
  }

  /** Creates the project, assigns the chosen items with their proposed roles, and marks the proposal accepted. */
  accept(id: number, input: AcceptProposalInput = {}, now: string = new Date().toISOString()): AcceptProposalOutcome {
    return this.withTransaction(() => {
      const row = this.db
        .prepare(`SELECT id, name, slug, description, goal, reason, items, model, status, created_at FROM project_proposals WHERE id = ?`)
        .get(id) as RawProposalRow | undefined;
      if (!row) return { status: 'not_found' };
      if (row.status !== 'pending') return { status: 'already_decided' };

      const explicitSlug = input.slug?.trim().toLowerCase() || '';
      let slug = explicitSlug || row.slug;
      if (explicitSlug && this.slugExists(slug)) return { status: 'slug_taken', slug };
      if (!explicitSlug && this.slugExists(slug)) {
        let suffix = 2;
        while (this.slugExists(`${row.slug}-${suffix}`)) suffix += 1;
        slug = `${row.slug}-${suffix}`;
      }

      const wanted = input.itemIds ? new Set(input.itemIds) : null;
      const chosen = parseItems(row.items).filter((i) => !wanted || wanted.has(i.itemId));
      const existing = new Set<number>();
      for (const i of chosen) {
        if (this.db.prepare('SELECT 1 FROM items WHERE id = ?').get(i.itemId)) existing.add(i.itemId);
      }
      const toAssign = chosen.filter((i) => existing.has(i.itemId));
      if (toAssign.length === 0) return { status: 'no_items' };

      const project = this.projects.upsertProject({
        slug,
        name: input.name?.trim() || row.name,
        description: input.description ?? row.description,
        goal: input.goal ?? row.goal,
        status: 'active',
      });
      for (const i of toAssign) {
        this.projects.assignItemToProjectInternal(project.slug, i.itemId, i.role, null);
      }
      this.db
        .prepare(`UPDATE project_proposals SET status = 'accepted', project_id = ?, decided_at = ? WHERE id = ?`)
        .run(project.id, now, id);
      return { status: 'accepted', project: this.projects.getProject(project.slug)!, assigned: toAssign.length };
    });
  }

  dismiss(id: number, now: string = new Date().toISOString()): 'dismissed' | 'not_found' | 'already_decided' {
    const row = this.db.prepare(`SELECT status FROM project_proposals WHERE id = ?`).get(id) as { status: string } | undefined;
    if (!row) return 'not_found';
    if (row.status !== 'pending') return 'already_decided';
    this.db.prepare(`UPDATE project_proposals SET status = 'dismissed', decided_at = ? WHERE id = ?`).run(now, id);
    return 'dismissed';
  }
}
