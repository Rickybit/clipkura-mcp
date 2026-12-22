import type { SQLInputValue } from 'node:sqlite';
import type { SearchItemsParams, SearchItemsResult, VaultItem } from '../../types.js';
import { buildSmartSnippet } from '../../core/text.js';
import { escapeFtsPhrase, escapeLikePattern, ITEMS_BM25 } from '../sql.js';
import type { RawItemRow } from '../rows.js';
import { BaseRepository } from './base.js';

/**
 * Seam for swapping the search backend later (e.g. vector or hybrid search).
 * The facade and callers depend on this interface, not on SearchRepository.
 */
export interface ItemSearchStrategy {
  searchItems(params?: SearchItemsParams): SearchItemsResult;
  /** Ids of the items that pass the filters of params (the query is ignored); null when there are no filters. */
  filterItemIds(params: SearchItemsParams): Set<number> | null;
}

/** Put before an excerpt that comes from the image description, so it does not read as the item's own text. */
export const IMAGE_SNIPPET_LABEL = '画像の説明: ';

/** Full-text (FTS5 trigram) and LIKE search over items. */
export class SearchRepository extends BaseRepository implements ItemSearchStrategy {
  private buildFilterClauses(params: SearchItemsParams): { clauses: string[]; args: SQLInputValue[] } {
    const clauses: string[] = [];
    const args: SQLInputValue[] = [];

    if (params.kind) {
      clauses.push('i.kind = ?');
      args.push(params.kind);
    }
    if (params.status) {
      clauses.push('i.status = ?');
      args.push(params.status);
    }
    if (params.author) {
      clauses.push("LOWER(COALESCE(i.author, '')) LIKE ? ESCAPE '\\'");
      args.push(`%${escapeLikePattern(params.author.trim().toLowerCase())}%`);
    }
    if (params.dateFrom) {
      clauses.push('COALESCE(i.source_date, substr(i.created_at, 1, 10)) >= ?');
      args.push(params.dateFrom);
    }
    if (params.dateTo) {
      clauses.push('COALESCE(i.source_date, substr(i.created_at, 1, 10)) <= ?');
      args.push(params.dateTo);
    }
    if (params.updatedSince) {
      clauses.push('i.updated_at >= ?');
      args.push(params.updatedSince);
    }
    if (params.hasMemo === true) {
      clauses.push("i.memo IS NOT NULL AND TRIM(i.memo) != ''");
    }
    if (params.tags && params.tags.length > 0) {
      for (const tag of params.tags) {
        clauses.push(
          'EXISTS (SELECT 1 FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id AND LOWER(t.name) = LOWER(?))'
        );
        args.push(tag.trim());
      }
    }
    if (params.projectSlug) {
      clauses.push(
        'EXISTS (SELECT 1 FROM project_items pi JOIN projects p ON p.id = pi.project_id WHERE pi.item_id = i.id AND p.slug = ?)'
      );
      args.push(params.projectSlug);
    }

    return { clauses, args };
  }

  private executeSearch(
    params: SearchItemsParams,
    tokens: string[],
    mode: 'and' | 'or',
    limit: number,
    offset: number
  ): SearchItemsResult {
    const ftsTokens = tokens.filter((t) => t.length >= 3);
    const shortTokens = tokens.filter((t) => t.length < 3);

    const { clauses: filterClauses, args: filterArgs } = this.buildFilterClauses(params);
    const whereClauses: string[] = [];
    const whereArgs: SQLInputValue[] = [];
    let useFts = false;

    const tokenLikeConditionSql =
      `(LOWER(i.title) LIKE ? ESCAPE '\\' OR LOWER(i.body) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(i.memo, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(i.author, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(i.url, '')) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id AND LOWER(t.name) LIKE ? ESCAPE '\\') OR EXISTS (SELECT 1 FROM item_image_descriptions d WHERE d.item_id = i.id AND LOWER(d.description) LIKE ? ESCAPE '\\'))`;

    if (mode === 'and') {
      if (ftsTokens.length > 0) {
        useFts = true;
        const matchExpr = ftsTokens.map(escapeFtsPhrase).join(' AND ');
        whereClauses.push('items_fts MATCH ?');
        whereArgs.push(matchExpr);
      }

      for (const st of shortTokens) {
        const like = `%${escapeLikePattern(st.toLowerCase())}%`;
        whereClauses.push(tokenLikeConditionSql);
        whereArgs.push(like, like, like, like, like, like, like);
      }
    } else {
      // Relaxed OR mode (multi-term fallback)
      if (ftsTokens.length > 0 && shortTokens.length === 0) {
        useFts = true;
        const matchExpr = ftsTokens.map(escapeFtsPhrase).join(' OR ');
        whereClauses.push('items_fts MATCH ?');
        whereArgs.push(matchExpr);
      } else if (tokens.length > 0) {
        const orParts: string[] = [];
        for (const tok of tokens) {
          const like = `%${escapeLikePattern(tok.toLowerCase())}%`;
          orParts.push(tokenLikeConditionSql);
          whereArgs.push(like, like, like, like, like, like, like);
        }
        whereClauses.push(`(${orParts.join(' OR ')})`);
      }
    }

    whereClauses.push(...filterClauses);
    whereArgs.push(...filterArgs);

    const fromClause = useFts
      ? 'FROM items_fts JOIN items i ON i.id = items_fts.rowid'
      : 'FROM items i';
    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS total ${fromClause} ${whereSql}`)
      .get(...whereArgs) as { total: number };
    const total = Number(countRow?.total ?? 0);
    if (total === 0) {
      return { items: [], total: 0 };
    }

    const sortMode = params.sort ?? (tokens.length > 0 ? 'relevance' : 'newest');
    const selectArgs: SQLInputValue[] = [];
    let selectScore = '0 AS score';
    let orderBy = 'i.created_at DESC, i.id DESC';

    if (sortMode === 'relevance' && useFts && mode === 'or' && ftsTokens.length >= 2) {
      // Rank by matched-term count * 100 + BM25 (all parameterized, zero interpolation)
      const countTerms: string[] = [];
      for (const tok of ftsTokens) {
        const like = `%${escapeLikePattern(tok.toLowerCase())}%`;
        countTerms.push(`(CASE WHEN ${tokenLikeConditionSql} THEN 100.0 ELSE 0.0 END)`);
        selectArgs.push(like, like, like, like, like, like, like);
      }
      selectScore = `(${countTerms.join(' + ')} + (-${ITEMS_BM25})) AS score`;
      orderBy = 'score DESC, i.created_at DESC';
    } else if (sortMode === 'relevance' && useFts) {
      // Lower bm25 is more relevant; negate so higher score = better
      selectScore = `-${ITEMS_BM25} AS score`;
      orderBy = 'score DESC, i.created_at DESC';
    } else if (sortMode === 'source_date') {
      orderBy = 'COALESCE(i.source_date, substr(i.created_at, 1, 10)) DESC, i.id DESC';
    } else if (sortMode === 'updated') {
      orderBy = 'i.updated_at DESC, i.id DESC';
    } else if (sortMode === 'relevance' && tokens.length > 0) {
      // Parameterized scoring for short-token or mixed-token OR queries
      const scoreTerms: string[] = [];
      const scoreTokens = mode === 'or' ? tokens : shortTokens;
      for (const tok of scoreTokens) {
        const like = `%${escapeLikePattern(tok.toLowerCase())}%`;
        if (mode === 'or') {
          scoreTerms.push(
            `(CASE WHEN ${tokenLikeConditionSql} THEN 100 ELSE 0 END + CASE WHEN LOWER(i.title) LIKE ? ESCAPE '\\' THEN 10 ELSE 0 END + CASE WHEN LOWER(COALESCE(i.memo, '')) LIKE ? ESCAPE '\\' THEN 5 ELSE 0 END)`
          );
          selectArgs.push(like, like, like, like, like, like, like, like, like);
        } else {
          scoreTerms.push(
            `(CASE WHEN LOWER(i.title) LIKE ? ESCAPE '\\' THEN 10 ELSE 0 END + CASE WHEN LOWER(COALESCE(i.memo, '')) LIKE ? ESCAPE '\\' THEN 5 ELSE 0 END)`
          );
          selectArgs.push(like, like);
        }
      }
      selectScore = `(${scoreTerms.join(' + ')}) AS score`;
      orderBy = 'score DESC, i.created_at DESC';
    }

    const selectSnippet = useFts
      ? ", snippet(items_fts, 1, '【', '】', '…', 24) AS fts_snippet, snippet(items_fts, -1, '【', '】', '…', 24) AS fts_best_snippet, snippet(items_fts, 6, '【', '】', '…', 24) AS fts_image_snippet"
      : '';

    const rows = this.db
      .prepare(
        `SELECT i.*, ${selectScore}${selectSnippet} ${fromClause} ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`
      )
      .all(...selectArgs, ...whereArgs, limit, offset) as unknown as Array<
      RawItemRow & { score?: number; fts_snippet?: string; fts_best_snippet?: string; fts_image_snippet?: string }
    >;

    const items = rows.map((row) => {
      const mapped = this.mapItemRow(row);
      if (typeof row.score === 'number') {
        mapped.score = Math.round(row.score * 1000) / 1000;
      }
      if (tokens.length > 0) {
        if (useFts) {
          const bodySnip = (row.fts_snippet ?? '').trim();
          const bestSnip = (row.fts_best_snippet ?? '').trim();
          if (bodySnip.includes('【')) {
            mapped.snippet = bodySnip;
          } else if (bestSnip.includes('【')) {
            const isImageText = bestSnip === (row.fts_image_snippet ?? '').trim();
            mapped.snippet = isImageText ? `${IMAGE_SNIPPET_LABEL}${bestSnip}` : bestSnip;
          } else {
            mapped.snippet = bodySnip || buildSmartSnippet(mapped, tokens);
          }
        } else {
          mapped.snippet = this.imageSnippet(mapped, tokens) ?? buildSmartSnippet(mapped, tokens);
        }
      }
      return mapped;
    });

    this.hydrateItems(items);
    return { items, total };
  }

  /** An excerpt of the image description when that is the only text of the item with one of the words. */
  private imageSnippet(item: VaultItem, tokens: string[]): string | null {
    const words = tokens.map((t) => t.toLowerCase());
    const has = (text: string | null) => Boolean(text) && words.some((w) => text!.toLowerCase().includes(w));
    if ([item.title, item.body, item.memo].some(has)) return null;
    const row = this.db.prepare('SELECT description FROM item_image_descriptions WHERE item_id = ?').get(item.id) as
      | { description: string | null }
      | undefined;
    if (!row?.description || !has(row.description)) return null;
    return `${IMAGE_SNIPPET_LABEL}${buildSmartSnippet({ title: '', body: row.description, memo: null }, tokens)}`;
  }

  filterItemIds(params: SearchItemsParams): Set<number> | null {
    const { clauses, args } = this.buildFilterClauses(params);
    if (clauses.length === 0) return null;
    const rows = this.db.prepare(`SELECT i.id FROM items i WHERE ${clauses.join(' AND ')}`).all(...args) as Array<{
      id: number;
    }>;
    return new Set(rows.map((r) => Number(r.id)));
  }

  searchItems(params: SearchItemsParams = {}): SearchItemsResult {
    const limit = Math.min(Math.max(params.limit ?? 30, 1), 200);
    const offset = Math.max(params.offset ?? 0, 0);
    const rawQuery = (params.query || '').trim();
    const tokens = rawQuery
      ? rawQuery
          .split(/[\s\u3000]+/)
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

    const strictResult = this.executeSearch(params, tokens, 'and', limit, offset);
    if (strictResult.total > 0 || tokens.length < 2) {
      return strictResult;
    }

    // Automatic relaxed OR fallback when multi-term AND query yields 0 hits
    return this.executeSearch(params, tokens, 'or', limit, offset);
  }
}
