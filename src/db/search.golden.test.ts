/**
 * Characterization tests for searchItems: pins hit order, scores and snippets
 * for each search path (FTS AND, short-token LIKE, AND->OR fallback, filters,
 * sort modes) so the search code can be split without changing results.
 */
import test from 'node:test';
import type { SearchItemsParams } from '../types.js';
import {
  assertGolden,
  createSeededRepo,
  freezeClock,
  goldenPath,
  runtimeGoldenSkip,
  toGoldenJson,
} from '../testing/golden.js';

const CASES: Array<{ name: string; params: SearchItemsParams }> = [
  { name: 'no query: newest first', params: {} },
  { name: 'FTS single term (3+ chars, ja)', params: { query: '家庭菜園' } },
  { name: 'FTS multi-term AND (ja)', params: { query: '家庭菜園 水やり' } },
  { name: 'FTS single term (ascii)', params: { query: 'ZMK' } },
  { name: 'short token LIKE (2 chars, ascii)', params: { query: 'AI' } },
  { name: 'short token LIKE (2 chars, ja)', params: { query: '献立' } },
  { name: 'mixed short + FTS AND', params: { query: 'AI エージェント' } },
  { name: 'AND -> OR fallback, FTS terms only', params: { query: '家庭菜園 存在しない単語XYZ' } },
  { name: 'AND -> OR fallback, with short token', params: { query: 'AI 存在しないZZ' } },
  { name: 'kind filter + FTS', params: { query: 'ZMK', kind: 'tweet' } },
  { name: 'tag filter, no query', params: { tags: ['家庭菜園'] } },
  { name: 'project filter + short token', params: { query: '献立', projectSlug: 'recipe-bot' } },
  { name: 'hasMemo filter + FTS', params: { query: 'モデル', hasMemo: true } },
  { name: 'sort newest with query', params: { query: '家庭菜園', sort: 'newest' } },
  { name: 'sort source_date with query', params: { query: '家庭菜園', sort: 'source_date' } },
  { name: 'sort updated, no query', params: { sort: 'updated' } },
  { name: 'pagination offset', params: { query: 'AI', limit: 5, offset: 5 } },
];

test('golden: searchItems ranking, scores and snippets', { skip: runtimeGoldenSkip() }, (t) => {
  freezeClock(t);
  const { repo, close } = createSeededRepo();
  try {
    const results = CASES.map(({ name, params }) => {
      const res = repo.searchItems({ limit: 10, ...params });
      return {
        name,
        params,
        total: res.total,
        hits: res.items.map((i) => ({
          id: i.id,
          kind: i.kind,
          score: i.score ?? null,
          title: i.title,
          snippet: i.snippet ?? null,
        })),
      };
    });
    assertGolden(goldenPath(import.meta.url, 'search-ranking.json'), toGoldenJson(results));
  } finally {
    close();
  }
});
