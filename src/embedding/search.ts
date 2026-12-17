/**
 * AI search: the query becomes a vector, and items are ranked by how close their vectors are, so loosely worded
 * queries still find what they mean. Keyword hits are merged in (reciprocal rank fusion), so an item that also
 * contains the words moves up. When the embedding server does not answer, the search falls back to keywords and says
 * so.
 */
import type { EmbeddingConfig } from '../config.js';
import type { VaultRepository } from '../db/vault.js';
import type { SearchItemsParams, SearchItemsResult, SemanticSearchInfo } from '../types.js';
import { type EmbedFn, EmbeddingApiError } from './client.js';
import { findPending } from './worker.js';

/** How long a query may wait for its vector before the search falls back to keywords. */
const QUERY_TIMEOUT_MS = 10_000;
/** Reciprocal rank fusion constant: the usual 60 keeps one list's top hit from drowning the other list. */
const RRF_K = 60;
/** The most items ranked by meaning; past this, results would be noise for a vault of personal clips. */
const MAX_MEANING_HITS = 100;
/** Keyword hits merged in. */
const MAX_KEYWORD_HITS = 100;

type SearchConfig = Pick<EmbeddingConfig, 'model' | 'queryPrefix' | 'documentPrefix' | 'maxInputChars' | 'batchSize' | 'pollIntervalMs'> & {
  /** How far from the median item toward the best match an item's closeness must reach to count (0 to 1). */
  minScoreShare?: number;
};

interface VectorCache {
  key: string;
  itemIds: number[];
  vectors: Float32Array[];
}

/**
 * An item counts as a hit by meaning when its closeness lies at least this share of the way from the median item's
 * to the best match's. Models spread their scores differently (Ruri v3 puts nearly every item between 0.7 and 0.9), so
 * the floor comes from the scores of the search itself, not from a fixed distance. 0.4 was chosen on Ruri v3 and the
 * sample items: 0.3 let in items of other topics, 0.5 left out items of the topic asked for.
 */
export const DEFAULT_MIN_SCORE_SHARE = 0.4;
/** With fewer items than this, the median says little, so every item is ranked and none left out. */
const MIN_ITEMS_FOR_FLOOR = 10;

function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i];
  return sum;
}

export class SemanticSearch {
  private cache: VectorCache | null = null;

  constructor(
    private readonly repo: VaultRepository,
    private readonly embed: EmbedFn,
    private readonly config: SearchConfig
  ) {}

  private vectorsFor(model: string, dims: number): VectorCache {
    const key = `${model}|${dims}|${this.repo.embeddings.signature(model)}`;
    if (this.cache?.key !== key) {
      const { itemIds, vectors } = this.repo.embeddings.loadVectors(model, dims);
      this.cache = { key, itemIds, vectors };
    }
    return this.cache;
  }

  /** Items still without an up-to-date vector of this model. */
  pendingCount(model: string): number {
    return findPending(this.repo, this.config, model).pending.length;
  }

  async search(params: SearchItemsParams, signal?: AbortSignal): Promise<SearchItemsResult> {
    const query = (params.query ?? '').trim();
    if (!query) return { ...this.repo.searchItems(params), semantic: { used: false } };

    let model: string;
    let queryVector: Float32Array;
    try {
      const result = await this.embed([`${this.config.queryPrefix}${query}`], { signal, timeoutMs: QUERY_TIMEOUT_MS });
      model = result.model;
      queryVector = result.vectors[0];
    } catch (err) {
      if (signal?.aborted) throw err;
      const message = err instanceof EmbeddingApiError ? err.message : err instanceof Error ? err.message : String(err);
      return { ...this.repo.searchItems(params), semantic: { used: false, reason: 'unavailable', message } };
    }

    const limit = Math.min(Math.max(params.limit ?? 30, 1), 200);
    const offset = Math.max(params.offset ?? 0, 0);
    const allowed = this.repo.filterItemIds(params);

    // Ranked by meaning: the items that stand out from the whole vault as close to the query. The floor comes from
    // every item, so a filter narrows the hits without letting in items that would not count without it.
    const { itemIds, vectors } = this.vectorsFor(model, queryVector.length);
    const everyItem = itemIds.map((id, i) => ({ id, score: dot(queryVector, vectors[i]) }));
    everyItem.sort((a, b) => b.score - a.score || b.id - a.id);
    const share = this.config.minScoreShare ?? DEFAULT_MIN_SCORE_SHARE;
    let floor = -Infinity;
    if (everyItem.length >= MIN_ITEMS_FOR_FLOOR) {
      const best = everyItem[0].score;
      const median = everyItem[Math.floor(everyItem.length / 2)].score;
      floor = median + share * (best - median);
    }
    const scored = allowed ? everyItem.filter((s) => allowed.has(s.id)) : everyItem;
    const byMeaning = scored.filter((s) => s.score >= floor).slice(0, MAX_MEANING_HITS);

    // Ranked by keywords, as the keyword search would.
    const byKeyword = this.repo.searchItems({ ...params, query, sort: 'relevance', limit: MAX_KEYWORD_HITS, offset: 0 }).items;

    const fused = new Map<number, number>();
    byMeaning.forEach((s, rank) => fused.set(s.id, (fused.get(s.id) ?? 0) + 1 / (RRF_K + rank + 1)));
    byKeyword.forEach((item, rank) => fused.set(item.id, (fused.get(item.id) ?? 0) + 1 / (RRF_K + rank + 1)));
    const closeness = new Map(scored.map((s) => [s.id, s.score]));
    const ranked = [...fused.entries()]
      .sort((a, b) => b[1] - a[1] || (closeness.get(b[0]) ?? -2) - (closeness.get(a[0]) ?? -2) || b[0] - a[0])
      .map(([id]) => id);

    const pageIds = ranked.slice(offset, offset + limit);
    const found = this.repo.getItemsByIds(pageIds);
    const snippets = new Map(byKeyword.map((item) => [item.id, item.snippet]));
    const items = pageIds.flatMap((id) => {
      const item = found.get(id);
      if (!item) return [];
      const score = closeness.get(id);
      if (score !== undefined) item.score = Math.round(score * 1000) / 1000;
      const snippet = snippets.get(id);
      if (snippet) item.snippet = snippet;
      return [item];
    });

    const semantic: SemanticSearchInfo = { used: true, model, pending: this.pendingCount(model) };
    return { items, total: ranked.length, semantic };
  }
}

/** Keyword search, plus the note that AI search is off on this server. */
export function keywordInsteadOfSemantic(repo: VaultRepository, params: SearchItemsParams): SearchItemsResult {
  return { ...repo.searchItems(params), semantic: { used: false, reason: 'disabled' } };
}
