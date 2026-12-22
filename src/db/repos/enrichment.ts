import type {
  EnrichmentAppliedTag,
  EnrichmentQueueStats,
  EnrichmentStatus,
  EnrichmentSuggestion,
  EnrichmentSuggestionKind,
  ItemEnrichment,
  ProjectItemRole,
  VaultItemDetail,
} from '../../types.js';
import type { VaultDb } from '../connection.js';
import type { AiProjectDraft, AiProjectRepository } from './aiProjects.js';
import { BaseRepository } from './base.js';
import type { ItemRepository } from './items.js';

/** A new AI project the model asks for, for an item none of the AI projects fits. */
export interface NewAiProject extends AiProjectDraft {
  role: ProjectItemRole;
  reason: string | null;
}

/** Validated model output, ready to store. Projects are already resolved to ids. */
export interface EnrichmentResult {
  summary: string;
  model: string;
  /** AI projects the item goes into. */
  projects: Array<{ projectId: number; role: ProjectItemRole; reason: string | null }>;
  /** A new AI project the item starts; null (or left out) when one of the AI projects fits, or the item has no clear theme. */
  newProject?: NewAiProject | null;
  tags: Array<{ tag: string; reason: string | null }>;
}

export interface ClaimedEnrichment {
  itemId: number;
  attempts: number;
}

interface RawEnrichmentRow {
  item_id: number;
  status: EnrichmentStatus;
  summary: string | null;
  model: string | null;
  error: string | null;
  attempts: number;
  requested_at: string;
  completed_at: string | null;
}

interface RawSuggestionRow {
  id: number;
  kind: EnrichmentSuggestionKind;
  project_id: number | null;
  project_slug: string | null;
  project_name: string | null;
  tag: string | null;
  role: ProjectItemRole | null;
  reason: string | null;
  created_at: string;
}

export type SuggestionDecision = 'accept' | 'dismiss';

export interface CompleteOptions {
  /** Add new tags to the item now (recorded as accepted) instead of proposing them. */
  autoApplyTags?: boolean;
  now?: string;
}

/** What a stored run changed: tags added right away, suggestions left for the user, and AI projects. */
export interface CompleteOutcome {
  appliedTags: string[];
  suggestions: number;
  /** AI projects the item went into, including one made for it. */
  aiProjects: number;
  /** The name of the AI project made for the item, if one was. */
  createdProject: string | null;
}

export type DecideSuggestionOutcome =
  | { status: 'not_found' }
  | { status: 'already_decided' }
  | { status: 'decided'; item: VaultItemDetail | null };

/** Retry delays after a failed attempt: 1 min, then 5 min; the third failure is final. */
const RETRY_DELAYS_MS = [60_000, 5 * 60_000];
export const MAX_ENRICHMENT_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

const MAX_ERROR_CHARS = 500;

/**
 * A tag the user removed on this many items, more often than they kept it,
 * is no longer added automatically: it becomes a suggestion to approve.
 */
export const TAG_APPROVAL_AFTER_DISMISSALS = 2;
const MAX_AVOIDED_TAGS = 40;

interface TagDecisionCount {
  tag: string;
  dismissed: number;
  accepted: number;
}

/**
 * Queue and results of the optional AI enrichment.
 *
 * The queue lives in the database so that items saved by any process (the
 * REST server, the stdio MCP server, the CLI) are picked up by whichever
 * process runs the worker. A claim is one UPDATE ... RETURNING, so two
 * workers never process the same row.
 */
export class EnrichmentRepository extends BaseRepository {
  constructor(
    db: VaultDb,
    private readonly items: ItemRepository,
    private readonly aiProjects: AiProjectRepository,
  ) {
    super(db);
  }

  /**
   * Queues (or re-queues) an item. A summary from an earlier run is kept and
   * shown until the new one replaces it. Re-queueing a running item makes the
   * running attempt's result stale: complete() then discards it.
   */
  enqueue(itemId: number, now: string = new Date().toISOString()): void {
    this.db
      .prepare(
        `INSERT INTO item_enrichments (item_id, status, attempts, requested_at)
         VALUES (?, 'pending', 0, ?)
         ON CONFLICT(item_id) DO UPDATE SET
           status = 'pending',
           attempts = 0,
           error = NULL,
           requested_at = excluded.requested_at,
           next_attempt_at = NULL,
           started_at = NULL`
      )
      .run(itemId, now);
  }

  /** Queues every item that has no finished enrichment yet. Returns how many were queued. */
  enqueueMissing(now: string = new Date().toISOString()): number {
    const result = this.db
      .prepare(
        `INSERT INTO item_enrichments (item_id, status, attempts, requested_at)
         SELECT i.id, 'pending', 0, ?
         FROM items i
         WHERE NOT EXISTS (SELECT 1 FROM sample_items s WHERE s.item_id = i.id)
         ON CONFLICT(item_id) DO UPDATE SET
           status = 'pending',
           attempts = 0,
           error = NULL,
           requested_at = excluded.requested_at,
           next_attempt_at = NULL,
           started_at = NULL
         WHERE item_enrichments.status = 'failed'`
      )
      .run(now);
    return Number(result.changes);
  }

  /** Whether an item is being enriched or could be claimed now. */
  hasDueWork(now: string = new Date().toISOString()): boolean {
    return (
      this.db
        .prepare(
          `SELECT 1 FROM item_enrichments
           WHERE status = 'running' OR (status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)) LIMIT 1`
        )
        .get(now) !== undefined
    );
  }

  /** Takes the oldest due pending item, or null when the queue is empty. */
  claimNext(now: string = new Date().toISOString()): ClaimedEnrichment | null {
    const row = this.db
      .prepare(
        `UPDATE item_enrichments
         SET status = 'running', started_at = ?, attempts = attempts + 1
         WHERE item_id = (
           SELECT item_id FROM item_enrichments
           WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
           ORDER BY requested_at ASC, item_id ASC
           LIMIT 1
         ) AND status = 'pending'
         RETURNING item_id, attempts`
      )
      .get(now, now) as { item_id: number; attempts: number } | undefined;
    return row ? { itemId: Number(row.item_id), attempts: Number(row.attempts) } : null;
  }

  /**
   * Puts rows left 'running' by a process that died back in the queue. Only
   * the process that runs the worker calls this, at startup.
   */
  requeueStale(): number {
    const result = this.db
      .prepare(`UPDATE item_enrichments SET status = 'pending', started_at = NULL WHERE status = 'running'`)
      .run();
    return Number(result.changes);
  }

  /**
   * Stores a finished run and replaces the item's pending suggestions. With
   * autoApplyTags, new tags go straight onto the item and are recorded as
   * accepted, so removing one later does not bring it back; tags the user
   * keeps removing (tagsNeedingApproval) are proposed instead. The item goes
   * into the AI projects the model chose, and into a new one when it asked for
   * one; never into the user's projects, nor into an AI project the user took
   * it out of. Returns null (and stores nothing) when the item was re-queued or
   * deleted while the model was working, so a stale result never overwrites a
   * newer request.
   */
  complete(itemId: number, result: EnrichmentResult, options: CompleteOptions = {}): CompleteOutcome | null {
    const now = options.now ?? new Date().toISOString();
    return this.withTransaction(() => {
      const updated = this.db
        .prepare(
          `UPDATE item_enrichments
           SET status = 'done', summary = ?, model = ?, error = NULL, completed_at = ?, next_attempt_at = NULL
           WHERE item_id = ? AND status = 'running'`
        )
        .run(result.summary, result.model, now, itemId);
      if (Number(updated.changes) === 0) return null;

      this.db.prepare(`DELETE FROM enrichment_suggestions WHERE item_id = ? AND status = 'pending'`).run(itemId);

      const outcome: CompleteOutcome = { appliedTags: [], suggestions: 0, aiProjects: 0, createdProject: null };
      const item = this.items.getItemById(itemId);
      if (!item) return outcome;
      const currentTags = new Set(item.tags.map((t) => t.toLowerCase()));

      const decided = this.db
        .prepare(`SELECT tag FROM enrichment_suggestions WHERE item_id = ? AND kind = 'tag' AND status != 'pending'`)
        .all(itemId) as Array<{ tag: string | null }>;
      const decidedTags = new Set(decided.map((d) => (d.tag ?? '').toLowerCase()));
      const askFirst = options.autoApplyTags ? new Set(this.tagsNeedingApproval().map((t) => t.toLowerCase())) : null;

      const chosen = [...result.projects];
      if (result.newProject) {
        const found = this.aiProjects.findOrCreate(result.newProject, now);
        if (found) {
          if (found.created) outcome.createdProject = found.project.name;
          chosen.push({ projectId: found.project.id, role: result.newProject.role, reason: result.newProject.reason });
        }
      }
      const seenProjects = new Set<number>();
      for (const p of chosen) {
        if (seenProjects.has(p.projectId)) continue;
        seenProjects.add(p.projectId);
        if (this.aiProjects.assign(p.projectId, itemId, p.role, now)) outcome.aiProjects += 1;
      }

      const insert = this.db.prepare(
        `INSERT INTO enrichment_suggestions (item_id, kind, project_id, tag, role, reason, status, created_at, decided_at)
         VALUES (?, 'tag', NULL, ?, NULL, ?, ?, ?, ?)`
      );
      for (const t of result.tags) {
        const key = t.tag.toLowerCase();
        if (currentTags.has(key) || decidedTags.has(key)) continue;
        if (askFirst && !askFirst.has(key)) {
          insert.run(itemId, t.tag, t.reason, 'accepted', now, now);
          outcome.appliedTags.push(t.tag);
        } else {
          insert.run(itemId, t.tag, t.reason, 'pending', now, null);
          outcome.suggestions += 1;
        }
      }
      if (outcome.appliedTags.length > 0) {
        this.items.updateItem(itemId, { tags: [...item.tags, ...outcome.appliedTags] });
      }
      return outcome;
    });
  }

  /**
   * Records a failed attempt: back to the queue with a delay, or 'failed'
   * after the last attempt. Ignored when the row is no longer running.
   */
  fail(itemId: number, message: string, nowMs: number = Date.now()): EnrichmentStatus | null {
    const row = this.db
      .prepare(`SELECT attempts FROM item_enrichments WHERE item_id = ? AND status = 'running'`)
      .get(itemId) as { attempts: number } | undefined;
    if (!row) return null;
    const attempts = Number(row.attempts);
    const error = message.slice(0, MAX_ERROR_CHARS);
    if (attempts >= MAX_ENRICHMENT_ATTEMPTS) {
      this.db
        .prepare(
          `UPDATE item_enrichments SET status = 'failed', error = ?, completed_at = ?, next_attempt_at = NULL
           WHERE item_id = ? AND status = 'running'`
        )
        .run(error, new Date(nowMs).toISOString(), itemId);
      return 'failed';
    }
    const delay = RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)];
    this.db
      .prepare(
        `UPDATE item_enrichments SET status = 'pending', error = ?, next_attempt_at = ?, started_at = NULL
         WHERE item_id = ? AND status = 'running'`
      )
      .run(error, new Date(nowMs + delay).toISOString(), itemId);
    return 'pending';
  }

  /** The AI summaries the given items have, by item id (used when sharing). */
  getSummaries(itemIds: readonly number[]): Map<number, string> {
    const out = new Map<number, string>();
    for (let i = 0; i < itemIds.length; i += 500) {
      const chunk = itemIds.slice(i, i + 500);
      const rows = this.db
        .prepare(
          `SELECT item_id, summary FROM item_enrichments
           WHERE summary IS NOT NULL AND item_id IN (${chunk.map(() => '?').join(',')})`
        )
        .all(...chunk) as Array<{ item_id: number; summary: string }>;
      for (const r of rows) out.set(Number(r.item_id), r.summary);
    }
    return out;
  }

  getEnrichment(itemId: number, enabled: boolean): ItemEnrichment {
    const row = this.db
      .prepare(
        `SELECT item_id, status, summary, model, error, attempts, requested_at, completed_at
         FROM item_enrichments WHERE item_id = ?`
      )
      .get(itemId) as RawEnrichmentRow | undefined;
    return {
      itemId,
      enabled,
      status: row?.status ?? null,
      summary: row?.summary ?? null,
      model: row?.model ?? null,
      error: row?.error ?? null,
      attempts: Number(row?.attempts ?? 0),
      requestedAt: row?.requested_at ?? null,
      completedAt: row?.completed_at ?? null,
      suggestions: this.listPendingSuggestions(itemId),
      appliedTags: this.listAppliedTags(itemId),
    };
  }

  /** How often each AI-proposed tag was kept and removed, across the vault. */
  private tagDecisionCounts(): TagDecisionCount[] {
    const rows = this.db
      .prepare(
        `SELECT tag,
                SUM(CASE WHEN status = 'dismissed' THEN 1 ELSE 0 END) AS dismissed,
                SUM(CASE WHEN status = 'accepted' THEN 1 ELSE 0 END) AS accepted,
                MAX(id) AS last_id
         FROM enrichment_suggestions
         WHERE kind = 'tag' AND status != 'pending' AND tag IS NOT NULL
         GROUP BY lower(tag)
         ORDER BY dismissed DESC, last_id DESC`
      )
      .all() as Array<{ tag: string; dismissed: number; accepted: number }>;
    return rows.map((r) => ({ tag: r.tag, dismissed: Number(r.dismissed), accepted: Number(r.accepted) }));
  }

  /**
   * Tags the user removed at least as often as they kept them. The prompt
   * tells the model not to use them unless they are what the item is about.
   */
  listAvoidedTags(): string[] {
    return this.tagDecisionCounts()
      .filter((c) => c.dismissed >= 1 && c.dismissed >= c.accepted)
      .slice(0, MAX_AVOIDED_TAGS)
      .map((c) => c.tag);
  }

  /** Tags removed so often (see TAG_APPROVAL_AFTER_DISMISSALS) that they wait for approval even with auto-apply on. */
  tagsNeedingApproval(): string[] {
    return this.tagDecisionCounts()
      .filter((c) => c.dismissed >= TAG_APPROVAL_AFTER_DISMISSALS && c.dismissed > c.accepted)
      .map((c) => c.tag);
  }

  /** Accepted tag suggestions whose tag the item still has. */
  private listAppliedTags(itemId: number): EnrichmentAppliedTag[] {
    const item = this.items.getItemById(itemId);
    if (!item || item.tags.length === 0) return [];
    const onItem = new Set(item.tags.map((t) => t.toLowerCase()));
    const rows = this.db
      .prepare(
        `SELECT id, tag, reason FROM enrichment_suggestions
         WHERE item_id = ? AND kind = 'tag' AND status = 'accepted' AND tag IS NOT NULL
         ORDER BY id ASC`
      )
      .all(itemId) as Array<{ id: number; tag: string; reason: string | null }>;
    const seen = new Set<string>();
    const out: EnrichmentAppliedTag[] = [];
    for (const r of rows) {
      const key = r.tag.toLowerCase();
      if (!onItem.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push({ suggestionId: Number(r.id), tag: r.tag, reason: r.reason ?? null });
    }
    return out;
  }

  private listPendingSuggestions(itemId: number): EnrichmentSuggestion[] {
    const rows = this.db
      .prepare(
        `SELECT s.id, s.kind, s.project_id, p.slug AS project_slug, p.name AS project_name,
                s.tag, s.role, s.reason, s.created_at
         FROM enrichment_suggestions s
         LEFT JOIN projects p ON p.id = s.project_id
         WHERE s.item_id = ? AND s.status = 'pending' AND s.kind = 'tag'
         ORDER BY s.id ASC`
      )
      .all(itemId) as unknown as RawSuggestionRow[];
    return rows.map((r) => ({
      id: Number(r.id),
      kind: r.kind,
      project:
        r.kind === 'project' && r.project_id !== null && r.project_slug !== null
          ? { id: Number(r.project_id), slug: r.project_slug, name: r.project_name ?? r.project_slug }
          : null,
      tag: r.tag ?? null,
      role: r.role ?? null,
      reason: r.reason ?? null,
      createdAt: r.created_at,
    }));
  }

  /**
   * Accepting applies the suggestion (adds the tag); dismissing only records
   * the decision. Either way the suggestion is not made again for this item.
   */
  decideSuggestion(
    itemId: number,
    suggestionId: number,
    decision: SuggestionDecision,
    now: string = new Date().toISOString()
  ): DecideSuggestionOutcome {
    return this.withTransaction(() => {
      const row = this.db
        .prepare(`SELECT kind, status, tag FROM enrichment_suggestions WHERE id = ? AND item_id = ?`)
        .get(suggestionId, itemId) as { kind: EnrichmentSuggestionKind; status: string; tag: string | null } | undefined;
      // Project suggestions are a thing of the past (schema v12); the ones still waiting were dropped.
      if (!row || row.kind !== 'tag' || !row.tag) return { status: 'not_found' };
      if (row.status !== 'pending') return { status: 'already_decided' };

      if (decision === 'accept') {
        const item = this.items.getItemById(itemId);
        if (!item) return { status: 'not_found' };
        this.items.updateItem(itemId, { tags: [...item.tags, row.tag] });
      }

      this.db
        .prepare(`UPDATE enrichment_suggestions SET status = ?, decided_at = ? WHERE id = ?`)
        .run(decision === 'accept' ? 'accepted' : 'dismissed', now, suggestionId);
      return { status: 'decided', item: this.items.getItemById(itemId) };
    });
  }

  /**
   * Undoes a tag the AI added (automatically or by approval): takes it off the
   * item and records the suggestion as dismissed, so it is not added again.
   */
  revertTag(itemId: number, suggestionId: number, now: string = new Date().toISOString()): DecideSuggestionOutcome {
    return this.withTransaction(() => {
      const row = this.db
        .prepare(`SELECT kind, status, tag FROM enrichment_suggestions WHERE id = ? AND item_id = ?`)
        .get(suggestionId, itemId) as { kind: EnrichmentSuggestionKind; status: string; tag: string | null } | undefined;
      if (!row || row.kind !== 'tag' || !row.tag) return { status: 'not_found' };
      if (row.status !== 'accepted') return { status: 'already_decided' };
      const item = this.items.getItemById(itemId);
      if (!item) return { status: 'not_found' };
      const key = row.tag.toLowerCase();
      const remaining = item.tags.filter((t) => t.toLowerCase() !== key);
      if (remaining.length !== item.tags.length) this.items.updateItem(itemId, { tags: remaining });
      this.db
        .prepare(`UPDATE enrichment_suggestions SET status = 'dismissed', decided_at = ? WHERE id = ?`)
        .run(now, suggestionId);
      return { status: 'decided', item: this.items.getItemById(itemId) };
    });
  }

  getQueueStats(info: {
    enabled: boolean;
    provider?: string | null;
    model?: string | null;
    disabledReason?: string | null;
    autoApplyTags?: boolean;
  }): EnrichmentQueueStats {
    const { enabled } = info;
    const counts = this.db
      .prepare(`SELECT status, COUNT(*) AS cnt FROM item_enrichments GROUP BY status`)
      .all() as Array<{ status: EnrichmentStatus; cnt: number }>;
    const byStatus = new Map(counts.map((c) => [c.status, Number(c.cnt)]));
    const pendingSuggestions = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM enrichment_suggestions WHERE status = 'pending' AND kind = 'tag'`)
      .get() as { cnt: number };
    return {
      enabled,
      disabledReason: enabled ? null : (info.disabledReason ?? null),
      provider: enabled ? (info.provider ?? null) : null,
      model: enabled ? (info.model ?? null) : null,
      autoApplyTags: info.autoApplyTags ?? false,
      tagsNeedingApproval: info.autoApplyTags ? this.tagsNeedingApproval() : [],
      pending: byStatus.get('pending') ?? 0,
      running: byStatus.get('running') ?? 0,
      done: byStatus.get('done') ?? 0,
      failed: byStatus.get('failed') ?? 0,
      pendingSuggestions: Number(pendingSuggestions.cnt),
    };
  }
}
