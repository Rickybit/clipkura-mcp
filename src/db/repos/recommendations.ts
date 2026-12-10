import type { SQLInputValue } from 'node:sqlite';
import { parseXStatusUrl } from '../../core/url.js';
import type {
  ItemKind,
  Recommendation,
  RecommendationRelatedItem,
  RecommendationRun,
  RecommendationSlot,
  RecommendSourceKind,
} from '../../types.js';
import { BaseRepository } from './base.js';

/** A pick ready to store. */
export interface RecommendationDraft {
  postId: string;
  url: string;
  author: string;
  authorName: string | null;
  text: string;
  quotedText: string | null;
  postedAt: string;
  likes: number;
  reposts: number;
  mediaCount: number;
  sourceKind: RecommendSourceKind;
  sourceValue: string;
  slot: RecommendationSlot;
  reason: string | null;
  relatedItemIds: number[];
  score: number | null;
}

/** A vault item as the recommender reads it (for similarity and the AI's picture of the user). */
export interface VaultDocRow {
  id: number;
  kind: ItemKind;
  title: string;
  body: string;
  memo: string | null;
  summary: string | null;
  tags: string[];
  inProject: boolean;
  createdAt: string;
}

export interface SourceRow {
  id: number;
  kind: RecommendSourceKind;
  value: string;
  origin: 'auto' | 'manual';
  enabled: boolean;
}

export type RecommendationDecision = 'not_found' | 'already_decided' | 'ok';

interface RawRecommendationRow {
  id: number;
  run_id: number | null;
  post_id: string;
  url: string;
  author: string;
  author_name: string | null;
  text: string;
  quoted_text: string | null;
  posted_at: string;
  likes: number;
  reposts: number;
  media_count: number;
  source_kind: RecommendSourceKind;
  source_value: string;
  slot: RecommendationSlot;
  reason: string | null;
  related_item_ids: string;
  status: Recommendation['status'];
  item_id: number | null;
  created_at: string;
}

interface RawRunRow {
  id: number;
  trigger: 'schedule' | 'manual';
  status: 'running' | 'done' | 'failed';
  started_at: string;
  finished_at: string | null;
  error: string | null;
  query_count: number | null;
  candidate_count: number | null;
  picked: number | null;
  used_ai: number;
}

const MAX_BODY_CHARS = 1500;

function parseIds(json: string): number[] {
  try {
    const raw = JSON.parse(json) as unknown;
    return Array.isArray(raw) ? raw.filter((v): v is number => Number.isInteger(v) && v > 0) : [];
  } catch {
    return [];
  }
}

function mapRun(r: RawRunRow): RecommendationRun {
  return {
    id: Number(r.id),
    trigger: r.trigger,
    status: r.status,
    startedAt: r.started_at,
    finishedAt: r.finished_at ?? null,
    error: r.error ?? null,
    queryCount: r.query_count === null ? null : Number(r.query_count),
    candidateCount: r.candidate_count === null ? null : Number(r.candidate_count),
    picked: r.picked === null ? null : Number(r.picked),
    usedAi: Number(r.used_ai) === 1,
  };
}

/**
 * X post recommendations: the search sources, run history, and the posts each
 * run picked. A new batch expires the previous batch's undecided picks;
 * saved and dismissed picks are kept (dismissed ones teach the next runs).
 */
export class RecommendationRepository extends BaseRepository {
  // --- Vault reading -----------------------------------------------------------

  /** Items the recommender learns from: not archived, not sample data, newest first. */
  listVaultDocs(limit = 5000): VaultDocRow[] {
    const rows = this.db
      .prepare(
        `SELECT i.id, i.kind, i.title, substr(i.body, 1, ${MAX_BODY_CHARS}) AS body, i.memo, i.created_at,
                e.summary AS summary,
                (SELECT GROUP_CONCAT(t.name, char(31)) FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id) AS tags,
                EXISTS (SELECT 1 FROM project_items pi WHERE pi.item_id = i.id) AS in_project
         FROM items i
         LEFT JOIN item_enrichments e ON e.item_id = i.id
         WHERE i.status != 'archived'
           AND NOT EXISTS (SELECT 1 FROM sample_items s WHERE s.item_id = i.id)
         ORDER BY i.created_at DESC, i.id DESC
         LIMIT ?`
      )
      .all(limit) as Array<{
      id: number;
      kind: ItemKind;
      title: string;
      body: string | null;
      memo: string | null;
      created_at: string;
      summary: string | null;
      tags: string | null;
      in_project: number;
    }>;
    return rows.map((r) => ({
      id: Number(r.id),
      kind: r.kind,
      title: r.title,
      body: r.body ?? '',
      memo: r.memo ?? null,
      summary: r.summary ?? null,
      tags: r.tags ? r.tags.split('\u001f').filter(Boolean) : [],
      inProject: Number(r.in_project) === 1,
      createdAt: r.created_at,
    }));
  }

  /** X accounts the vault has posts from, with how many (case-insensitive, most first). */
  countSavedAuthors(): Array<{ handle: string; count: number }> {
    const rows = this.db
      .prepare(
        `SELECT COALESCE(i.url, i.canonical_url) AS url, i.author FROM items i
         WHERE i.kind = 'tweet' AND i.status != 'archived'
           AND NOT EXISTS (SELECT 1 FROM sample_items s WHERE s.item_id = i.id)`
      )
      .all() as Array<{ url: string | null; author: string | null }>;
    const counts = new Map<string, { handle: string; count: number }>();
    for (const r of rows) {
      const parsed = parseXStatusUrl(r.url);
      if (!parsed || !/^[A-Za-z0-9_]{1,15}$/.test(parsed.handle)) continue;
      const key = parsed.handle.toLowerCase();
      // Stored URLs are often lowercased; the author field ("@GOROman") keeps the real casing.
      const written = r.author?.trim().replace(/^@/, '') ?? '';
      const handle = written.toLowerCase() === key ? written : parsed.handle;
      const entry = counts.get(key) ?? { handle, count: 0 };
      if (entry.handle === entry.handle.toLowerCase() && handle !== handle.toLowerCase()) entry.handle = handle;
      entry.count += 1;
      counts.set(key, entry);
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.handle.localeCompare(b.handle));
  }

  // --- Sources -------------------------------------------------------------------

  listSources(kind?: RecommendSourceKind): SourceRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, kind, value, origin, enabled FROM recommend_sources ${kind ? 'WHERE kind = ?' : ''} ORDER BY origin DESC, id ASC`
      )
      .all(...(kind ? [kind] : [])) as Array<{ id: number; kind: RecommendSourceKind; value: string; origin: 'auto' | 'manual'; enabled: number }>;
    return rows.map((r) => ({ id: Number(r.id), kind: r.kind, value: r.value, origin: r.origin, enabled: Number(r.enabled) === 1 }));
  }

  /**
   * Replaces the enabled auto keywords with a new set. Keywords the user
   * switched off stay (and stay off), so they are not proposed again.
   */
  replaceAutoKeywords(values: string[], now: string = new Date().toISOString()): void {
    this.withTransaction(() => {
      this.db.prepare(`DELETE FROM recommend_sources WHERE kind = 'keyword' AND origin = 'auto' AND enabled = 1`).run();
      const insert = this.db.prepare(
        `INSERT OR IGNORE INTO recommend_sources (kind, value, origin, enabled, created_at) VALUES ('keyword', ?, 'auto', 1, ?)`
      );
      for (const v of values) insert.run(v, now);
    });
  }

  /** Adds a source the user typed; an existing row (auto or manual) is switched on instead. */
  addManualSource(kind: RecommendSourceKind, value: string, now: string = new Date().toISOString()): void {
    this.withTransaction(() => {
      const existing = this.findSource(kind, value);
      if (existing) {
        this.db.prepare(`UPDATE recommend_sources SET enabled = 1 WHERE id = ?`).run(existing.id);
        return;
      }
      this.db
        .prepare(`INSERT INTO recommend_sources (kind, value, origin, enabled, created_at) VALUES (?, ?, 'manual', 1, ?)`)
        .run(kind, value, now);
    });
  }

  /**
   * Switches a source on or off. Auto accounts have no row until the user
   * switches one off, so a missing row is created as auto.
   */
  setSourceEnabled(kind: RecommendSourceKind, value: string, enabled: boolean, now: string = new Date().toISOString()): void {
    this.withTransaction(() => {
      const existing = this.findSource(kind, value);
      if (existing) {
        this.db.prepare(`UPDATE recommend_sources SET enabled = ? WHERE id = ?`).run(enabled ? 1 : 0, existing.id);
        return;
      }
      this.db
        .prepare(`INSERT INTO recommend_sources (kind, value, origin, enabled, created_at) VALUES (?, ?, 'auto', ?, ?)`)
        .run(kind, value, enabled ? 1 : 0, now);
    });
  }

  /** Removes a source the user added; auto sources can only be switched off. */
  deleteManualSource(kind: RecommendSourceKind, value: string): boolean {
    const found = this.findSource(kind, value);
    if (!found || found.origin !== 'manual') return false;
    this.db.prepare(`DELETE FROM recommend_sources WHERE id = ?`).run(found.id);
    return true;
  }

  private findSource(kind: RecommendSourceKind, value: string): SourceRow | null {
    // Accounts match case-insensitively (X screen names do); keywords exactly.
    const row = this.db
      .prepare(
        `SELECT id, kind, value, origin, enabled FROM recommend_sources
         WHERE kind = ? AND ${kind === 'account' ? 'LOWER(value) = LOWER(?)' : 'value = ?'} LIMIT 1`
      )
      .get(kind, value) as { id: number; kind: RecommendSourceKind; value: string; origin: 'auto' | 'manual'; enabled: number } | undefined;
    return row ? { id: Number(row.id), kind: row.kind, value: row.value, origin: row.origin, enabled: Number(row.enabled) === 1 } : null;
  }

  getState(key: string): string | null {
    const row = this.db.prepare(`SELECT value FROM recommend_state WHERE key = ?`).get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setState(key: string, value: string): void {
    this.db
      .prepare(`INSERT INTO recommend_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(key, value);
  }

  // --- Runs --------------------------------------------------------------------------

  startRun(trigger: 'schedule' | 'manual', now: string = new Date().toISOString()): number {
    const res = this.db
      .prepare(`INSERT INTO recommendation_runs (trigger, status, started_at) VALUES (?, 'running', ?)`)
      .run(trigger, now);
    return Number(res.lastInsertRowid);
  }

  finishRun(
    id: number,
    result: { status: 'done' | 'failed'; error?: string | null; queryCount?: number; candidateCount?: number; picked?: number; usedAi?: boolean },
    now: string = new Date().toISOString()
  ): void {
    this.db
      .prepare(
        `UPDATE recommendation_runs SET status = ?, finished_at = ?, error = ?, query_count = ?, candidate_count = ?, picked = ?, used_ai = ?
         WHERE id = ?`
      )
      .run(
        result.status,
        now,
        result.error ?? null,
        result.queryCount ?? null,
        result.candidateCount ?? null,
        result.picked ?? null,
        result.usedAi ? 1 : 0,
        id
      );
  }

  /** Runs left "running" by a process that stopped mid-run. */
  failStaleRuns(now: string = new Date().toISOString()): number {
    const res = this.db
      .prepare(`UPDATE recommendation_runs SET status = 'failed', finished_at = ?, error = 'interrupted (the server stopped)' WHERE status = 'running'`)
      .run(now);
    return Number(res.changes);
  }

  lastRun(): RecommendationRun | null {
    const row = this.db.prepare(`SELECT * FROM recommendation_runs ORDER BY id DESC LIMIT 1`).get() as RawRunRow | undefined;
    return row ? mapRun(row) : null;
  }

  /** Whether any run (finished or not) started at or after this time. */
  hasRunSince(iso: string): boolean {
    return Boolean(this.db.prepare(`SELECT 1 FROM recommendation_runs WHERE started_at >= ? LIMIT 1`).get(iso));
  }

  // --- Picks ---------------------------------------------------------------------------

  /** Post ids that were ever picked (in any state). */
  knownPostIds(postIds: string[]): Set<string> {
    const out = new Set<string>();
    for (let i = 0; i < postIds.length; i += 500) {
      const chunk = postIds.slice(i, i + 500);
      if (chunk.length === 0) continue;
      const rows = this.db
        .prepare(`SELECT post_id FROM recommendations WHERE post_id IN (${chunk.map(() => '?').join(',')})`)
        .all(...chunk) as Array<{ post_id: string }>;
      for (const r of rows) out.add(r.post_id);
    }
    return out;
  }

  /** Stores a run's picks and expires the undecided picks of earlier runs. */
  insertBatch(runId: number, drafts: RecommendationDraft[], now: string = new Date().toISOString()): void {
    this.withTransaction(() => {
      this.db
        .prepare(`UPDATE recommendations SET status = 'expired', decided_at = ? WHERE status = 'pending' AND (run_id IS NULL OR run_id != ?)`)
        .run(now, runId);
      const insert = this.db.prepare(
        `INSERT OR IGNORE INTO recommendations
           (run_id, post_id, url, author, author_name, text, quoted_text, posted_at, likes, reposts, media_count,
            source_kind, source_value, slot, reason, related_item_ids, score, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
      );
      for (const d of drafts) {
        insert.run(
          runId,
          d.postId,
          d.url,
          d.author,
          d.authorName,
          d.text,
          d.quotedText,
          d.postedAt,
          d.likes,
          d.reposts,
          d.mediaCount,
          d.sourceKind,
          d.sourceValue,
          d.slot,
          d.reason,
          JSON.stringify(d.relatedItemIds),
          d.score,
          now
        );
      }
    });
  }

  /** The newest finished run's picks that are still pending or were saved (dismissed ones disappear). */
  listCurrent(): Recommendation[] {
    // The newest finished run's batch; while a run is going, the previous one stays on screen.
    const latest = this.db
      .prepare(`SELECT id AS run_id FROM recommendation_runs WHERE status = 'done' ORDER BY id DESC LIMIT 1`)
      .get() as { run_id: number } | undefined;
    if (!latest) return [];
    const rows = this.db
      .prepare(
        `SELECT * FROM recommendations WHERE run_id = ? AND status IN ('pending', 'saved')
         ORDER BY CASE slot WHEN 'match' THEN 0 ELSE 1 END, score DESC, id ASC`
      )
      .all(latest.run_id) as unknown as RawRecommendationRow[];
    return this.hydrate(rows);
  }

  get(id: number): Recommendation | null {
    const row = this.db.prepare(`SELECT * FROM recommendations WHERE id = ?`).get(id) as RawRecommendationRow | undefined;
    return row ? this.hydrate([row])[0] : null;
  }

  /** Recently dismissed posts (author and text), the "not this" examples for the next runs. */
  listDismissed(limit: number): Array<{ author: string; text: string }> {
    return this.db
      .prepare(`SELECT author, text FROM recommendations WHERE status = 'dismissed' ORDER BY decided_at DESC, id DESC LIMIT ?`)
      .all(limit) as Array<{ author: string; text: string }>;
  }

  markSaved(id: number, itemId: number, now: string = new Date().toISOString()): void {
    this.db
      .prepare(`UPDATE recommendations SET status = 'saved', item_id = ?, decided_at = ? WHERE id = ?`)
      .run(itemId, now, id);
  }

  dismiss(id: number, now: string = new Date().toISOString()): RecommendationDecision {
    const row = this.db.prepare(`SELECT status FROM recommendations WHERE id = ?`).get(id) as { status: string } | undefined;
    if (!row) return 'not_found';
    if (row.status !== 'pending' && row.status !== 'expired') return 'already_decided';
    this.db.prepare(`UPDATE recommendations SET status = 'dismissed', decided_at = ? WHERE id = ?`).run(now, id);
    return 'ok';
  }

  private hydrate(rows: RawRecommendationRow[]): Recommendation[] {
    const parsed = rows.map((r) => ({ row: r, ids: parseIds(r.related_item_ids) }));
    const ids = [...new Set(parsed.flatMap((p) => p.ids))];
    const titles = new Map<number, RecommendationRelatedItem>();
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      if (chunk.length === 0) continue;
      const found = this.db
        .prepare(`SELECT id, title, kind FROM items WHERE id IN (${chunk.map(() => '?').join(',')})`)
        .all(...(chunk as SQLInputValue[])) as Array<{ id: number; title: string; kind: ItemKind }>;
      for (const f of found) titles.set(Number(f.id), { itemId: Number(f.id), title: f.title, kind: f.kind });
    }
    return parsed.map(({ row: r, ids: related }) => ({
      id: Number(r.id),
      postId: r.post_id,
      url: r.url,
      author: r.author,
      authorName: r.author_name ?? null,
      text: r.text,
      quotedText: r.quoted_text ?? null,
      postedAt: r.posted_at,
      likes: Number(r.likes),
      reposts: Number(r.reposts),
      mediaCount: Number(r.media_count),
      sourceKind: r.source_kind,
      sourceValue: r.source_value,
      slot: r.slot,
      reason: r.reason ?? null,
      relatedItems: related.filter((id) => titles.has(id)).map((id) => titles.get(id)!),
      status: r.status,
      itemId: r.item_id === null || r.item_id === undefined ? null : Number(r.item_id),
      createdAt: r.created_at,
    }));
  }
}
