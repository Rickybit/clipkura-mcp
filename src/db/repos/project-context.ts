import type { SQLInputValue } from 'node:sqlite';
import type {
  DecisionStaleInfo,
  ItemLinkView,
  ProjectContextOptions,
  ProjectContextPack,
  VaultItem,
} from '../../types.js';
import { estimateHeaderChars, renderBriefMarkdown } from '../../brief/render.js';
import { rankProjectEntries, selectBriefItems } from '../../brief/select.js';
import {
  DECISION_EVIDENCE_NOTE,
  DEFAULT_DECISION_STALE_DAYS,
  evaluateDecisionStaleness,
  hasStaleness,
  type DecisionEvidenceItem,
} from '../../brief/staleness.js';
import { extractFocusTerms } from '../../core/text.js';
import { escapeFtsPhrase, escapeLikePattern } from '../sql.js';
import type { RawItemRow } from '../rows.js';
import { BaseRepository } from './base.js';
import type { VaultDb } from '../connection.js';
import type { ProjectRepository } from './projects.js';
import type { LinkRepository } from './links.js';
import type { ItemRepository } from './items.js';

/**
 * Gathers the rows a project context brief needs. Ranking and selection live in
 * brief/select.ts, Markdown in brief/render.ts.
 */
export class ProjectContextRepository extends BaseRepository {
  constructor(
    db: VaultDb,
    private readonly projects: ProjectRepository,
    private readonly links: LinkRepository,
    private readonly items: ItemRepository,
  ) {
    super(db);
  }

  // --- Project Context Pack --------------------------------------------------

  private findUnassignedCandidates(
    projectId: number,
    terms: string[],
    includeDone: boolean,
    limit = 5
  ): ProjectContextPack['unassignedCandidates'] {
    if (terms.length === 0) return [];

    const ftsTerms = terms.filter((t) => t.length >= 3);
    const shortTerms = terms.filter((t) => t.length < 3);
    const statusExclusion = includeDone
      ? "i.status != 'archived'"
      : "i.status NOT IN ('archived', 'done')";

    const scoreMap = new Map<number, number>();
    const rowMap = new Map<number, RawItemRow>();

    // 1. FTS5 trigram match across unassigned items
    if (ftsTerms.length > 0) {
      const matchExpr = ftsTerms.map(escapeFtsPhrase).join(' OR ');
      const ftsRows = this.db
        .prepare(
          `SELECT i.*, -bm25(items_fts, 10.0, 2.0, 5.0, 8.0, 3.0, 2.0) AS score
           FROM items_fts
           JOIN items i ON i.id = items_fts.rowid
           WHERE items_fts MATCH ?
             AND ${statusExclusion}
             AND NOT EXISTS (
               SELECT 1 FROM project_items pi WHERE pi.project_id = ? AND pi.item_id = i.id
             )
           ORDER BY score DESC, i.updated_at DESC
           LIMIT 25`
        )
        .all(matchExpr, projectId) as unknown as Array<RawItemRow & { score: number }>;

      for (const r of ftsRows) {
        const id = Number(r.id);
        rowMap.set(id, r);
        scoreMap.set(id, (scoreMap.get(id) ?? 0) + Math.max(0.1, Number(r.score ?? 0)));
      }
    }

    // 2. Short-term LIKE match across unassigned items (e.g. 2-char Japanese terms like 献立, 音声)
    if (shortTerms.length > 0 && rowMap.size < limit) {
      const orParts: string[] = [];
      const likeArgs: SQLInputValue[] = [];
      for (const st of shortTerms.slice(0, 6)) {
        const like = `%${escapeLikePattern(st.toLowerCase())}%`;
        orParts.push(
          `(LOWER(i.title) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(i.memo, '')) LIKE ? ESCAPE '\\' OR LOWER(i.body) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id AND LOWER(t.name) LIKE ? ESCAPE '\\'))`
        );
        likeArgs.push(like, like, like, like);
      }
      const likeRows = this.db
        .prepare(
          `SELECT i.*
           FROM items i
           WHERE (${orParts.join(' OR ')})
             AND ${statusExclusion}
             AND NOT EXISTS (
               SELECT 1 FROM project_items pi WHERE pi.project_id = ? AND pi.item_id = i.id
             )
           ORDER BY i.updated_at DESC
           LIMIT 25`
        )
        .all(...likeArgs, projectId) as unknown as RawItemRow[];

      for (const r of likeRows) {
        const id = Number(r.id);
        if (!rowMap.has(id)) {
          rowMap.set(id, r);
        }
      }
    }

    if (rowMap.size === 0) return [];

    const items = this.hydrateItems([...rowMap.values()].map((r) => this.mapItemRow(r)));
    const scored = items
      .map((item) => {
        let score = scoreMap.get(item.id) ?? 0;
        const titleL = item.title.toLowerCase();
        const tagsL = item.tags.join(' ').toLowerCase();
        const memoL = (item.memo ?? '').toLowerCase();
        const bodyL = item.body.toLowerCase();
        for (const term of terms) {
          if (titleL.includes(term)) score += 10;
          if (tagsL.includes(term)) score += 8;
          if (memoL.includes(term)) score += 6;
          if (bodyL.includes(term)) score += 2;
        }
        return {
          id: item.id,
          kind: item.kind,
          title: item.title,
          url: item.url,
          memo: item.memo,
          tags: item.tags,
          score: Math.round(score * 1000) / 1000,
        };
      })
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score || b.id - a.id)
      .slice(0, limit);

    return scored;
  }

  buildProjectContext(slug: string, options: ProjectContextOptions = {}): ProjectContextPack | null {
    const detail = this.projects.getProject(slug);
    if (!detail) return null;

    const focus = options.focus?.trim() || null;
    const maxItems = Math.min(Math.max(options.maxItems ?? 30, 1), 100);
    const maxBodyChars = Math.min(Math.max(options.maxBodyChars ?? 1200, 150), 8000);
    const maxTotalChars = Math.min(Math.max(options.maxTotalChars ?? 24000, 1000), 200000);
    const includeLinked = options.includeLinkedSources !== false;
    const includeArchived = options.includeArchived === true;
    const includeDone = options.includeDone === true;
    const includeUnassigned = options.includeUnassignedCandidates !== false;

    // 1. Filter by roles & item status (exclude archived by default, done unless includeDone)
    let candidates = detail.items.filter((e) => {
      if (!includeArchived && e.item.status === 'archived') return false;
      if (!includeDone && e.item.status === 'done') return false;
      return true;
    });

    if (options.roles && options.roles.length > 0) {
      const allowed = new Set(options.roles);
      candidates = candidates.filter((e) => allowed.has(e.role));
    }

    // 2. Detect superseded items via item_links (relation = 'supersedes')
    const supersededByMap = new Map<number, number[]>();
    if (candidates.length > 0) {
      const candIds = candidates.map((c) => c.item.id);
      const placeholders = candIds.map(() => '?').join(',');
      const supRows = this.db
        .prepare(
          `SELECT l.source_id, l.target_id
           FROM item_links l
           JOIN items src ON src.id = l.source_id
           WHERE l.relation = 'supersedes'
             AND l.target_id IN (${placeholders})
             AND src.status != 'archived'`
        )
        .all(...candIds) as Array<{ source_id: number; target_id: number }>;

      for (const r of supRows) {
        const tgt = Number(r.target_id);
        const src = Number(r.source_id);
        const list = supersededByMap.get(tgt) ?? [];
        if (!list.includes(src)) list.push(src);
        supersededByMap.set(tgt, list);
      }
    }

    const supersededEntries = candidates.filter((e) => supersededByMap.has(e.item.id));
    const supersededIds = supersededEntries.map((e) => e.item.id);
    const activeCandidates = candidates.filter((e) => !supersededByMap.has(e.item.id));

    // 3. Extract focus terms (Japanese natural-language segmentation + ASCII tokens)
    const focusTerms = focus ? extractFocusTerms(focus) : [];

    // 4. Compute FTS5 trigram BM25 scores within the project for 3+ char terms
    const ftsScoreMap = new Map<number, number>();
    const ftsFocusTerms = focusTerms.filter((t) => t.length >= 3);
    if (ftsFocusTerms.length > 0 && activeCandidates.length > 0) {
      const matchExpr = ftsFocusTerms.map(escapeFtsPhrase).join(' OR ');
      const ftsRows = this.db
        .prepare(
          `SELECT items_fts.rowid AS id, -bm25(items_fts, 10.0, 2.0, 5.0, 8.0, 3.0, 2.0) AS score
           FROM items_fts
           JOIN project_items pi ON pi.item_id = items_fts.rowid
           WHERE pi.project_id = ? AND items_fts MATCH ?`
        )
        .all(detail.id, matchExpr) as Array<{ id: number; score: number }>;
      for (const r of ftsRows) {
        ftsScoreMap.set(Number(r.id), Math.max(0, Number(r.score ?? 0)));
      }
    }

    // 5. Rank: pinned decisions first, then focus + role score
    const ranked = rankProjectEntries(activeCandidates, focusTerms, ftsScoreMap);

    // 6. Select items within maxItems / maxTotalChars, then linked sources
    const { included, omittedItemIds } = selectBriefItems({
      ...ranked,
      supersededIds: new Set(supersededByMap.keys()),
      maxItems,
      maxBodyChars,
      maxTotalChars,
      includeLinked,
      includeArchived,
      includeDone,
      reservedChars: estimateHeaderChars(detail, focus) + 400, // reserve buffer for summary & footers
      loadLinks: (ids) => this.loadLinks(ids),
      loadItems: (ids) => this.loadItems(ids),
    });

    // 6b. Flag pinned decisions that have gone unreviewed or whose evidence changed since
    const staleDays = options.decisionStaleDays ?? DEFAULT_DECISION_STALE_DAYS;
    const now = options.now ?? new Date();
    const decisions = included.filter((i) => i.role === 'decision');
    if (decisions.length > 0) {
      const evidenceBy = this.loadDecisionEvidence(decisions.map((d) => d.id));
      for (const d of decisions) {
        const decisionUpdatedAt =
          d.updatedAt ?? detail.items.find((e) => e.item.id === d.id)?.item.updatedAt;
        if (!decisionUpdatedAt) continue;
        const stale: DecisionStaleInfo = evaluateDecisionStaleness({
          decisionUpdatedAt,
          evidence: evidenceBy.get(d.id) ?? [],
          staleDays,
          now,
        });
        if (hasStaleness(stale)) d.stale = stale;
      }
    }

    // 7. Discover unassigned vault candidates relevant to focus or project name/goal
    let unassignedCandidates: ProjectContextPack['unassignedCandidates'] = [];
    if (includeUnassigned) {
      const discoveryTerms =
        focusTerms.length > 0
          ? focusTerms
          : extractFocusTerms(`${detail.name} ${detail.goal} ${detail.description}`);
      unassignedCandidates = this.findUnassignedCandidates(detail.id, discoveryTerms, includeDone, 5);
    }

    // 8. Render the injection-safe Markdown brief
    const markdown = renderBriefMarkdown({
      project: detail,
      focus,
      totalProjectItems: detail.items.length,
      maxBodyChars,
      maxTotalChars,
      included,
      omittedItemIds,
      superseded: supersededEntries.map((e) => ({
        id: e.item.id,
        role: e.role,
        title: e.item.title,
        supersededBy: supersededByMap.get(e.item.id) ?? [],
      })),
      unassignedCandidates,
    });

    return {
      project: {
        id: detail.id,
        slug: detail.slug,
        name: detail.name,
        description: detail.description,
        goal: detail.goal,
        constraints: detail.constraints,
        status: detail.status,
        origin: detail.origin,
        createdAt: detail.createdAt,
        updatedAt: detail.updatedAt,
        itemCount: detail.items.length,
        roleCounts: detail.roleCounts,
      },
      focus,
      generatedAt: new Date().toISOString(),
      totalProjectItems: detail.items.length,
      includedItems: included,
      omittedItemIds,
      unassignedCandidates,
      supersededIds,
      markdown,
    };
  }


  /** Evidence items tied to each decision by vault_record_decision, in one query. */
  private loadDecisionEvidence(decisionIds: number[]): Map<number, DecisionEvidenceItem[]> {
    const out = new Map<number, DecisionEvidenceItem[]>();
    if (decisionIds.length === 0) return out;
    const placeholders = decisionIds.map(() => '?').join(',');
    const rows = this.db
      .prepare(
        `SELECT l.source_id, i.id, i.title, i.updated_at
         FROM item_links l
         JOIN items i ON i.id = l.target_id
         WHERE l.relation = 'related' AND l.note = ? AND l.source_id IN (${placeholders})`
      )
      .all(DECISION_EVIDENCE_NOTE, ...decisionIds) as Array<{
      source_id: number;
      id: number;
      title: string;
      updated_at: string;
    }>;
    for (const r of rows) {
      const list = out.get(Number(r.source_id)) ?? [];
      list.push({ id: Number(r.id), title: String(r.title), updatedAt: String(r.updated_at) });
      out.set(Number(r.source_id), list);
    }
    return out;
  }

  private loadLinks(itemIds: number[]): Map<number, ItemLinkView[]> {
    return this.links.getItemLinksForItems(itemIds);
  }

  private loadItems(itemIds: number[]): Map<number, VaultItem> {
    return this.items.getItemsByIds(itemIds);
  }
}
