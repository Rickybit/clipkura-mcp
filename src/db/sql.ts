/** Escaping helpers for SQL LIKE patterns and FTS5 MATCH phrases. */

export function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function escapeFtsPhrase(term: string): string {
  return `"${term.replace(/"/g, '""')}"`;
}

/**
 * Rank of a full-text match (lower is better), weighted by column: title, body, memo, tags, author, URL, and the AI's
 * description of the images, which counts least because it is long and was not written by the author or the user.
 */
export const ITEMS_BM25 = 'bm25(items_fts, 10.0, 2.0, 5.0, 8.0, 3.0, 2.0, 1.0)';
