/** Escaping helpers for SQL LIKE patterns and FTS5 MATCH phrases. */

export function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function escapeFtsPhrase(term: string): string {
  return `"${term.replace(/"/g, '""')}"`;
}
