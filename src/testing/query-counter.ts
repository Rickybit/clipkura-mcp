/**
 * Counts SQL statements run on a DatabaseSync, for tests that pin how many
 * queries an operation needs (N+1 regressions). Install it before handing the
 * handle to VaultRepository: every prepared statement's all/get/run/iterate and
 * every exec() counts as one query.
 */
import type { DatabaseSync, StatementSync } from 'node:sqlite';

export interface QueryCounter {
  readonly count: number;
  readonly statements: readonly string[];
  reset(): void;
  /** Queries run by fn, with the SQL of each (whitespace collapsed). */
  measure(fn: () => void): { count: number; statements: string[] };
}

export function installQueryCounter(db: DatabaseSync): QueryCounter {
  let statements: string[] = [];
  const record = (sql: string) => statements.push(sql.replace(/\s+/g, ' ').trim());

  const prepare = db.prepare.bind(db);
  const exec = db.exec.bind(db);
  db.prepare = ((sql: string) => {
    const stmt = prepare(sql) as StatementSync;
    for (const method of ['all', 'get', 'run', 'iterate'] as const) {
      const original = stmt[method].bind(stmt) as (...args: unknown[]) => unknown;
      (stmt as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => {
        record(sql);
        return original(...args);
      };
    }
    return stmt;
  }) as DatabaseSync['prepare'];
  db.exec = ((sql: string) => {
    record(sql);
    return exec(sql);
  }) as DatabaseSync['exec'];

  return {
    get count() {
      return statements.length;
    },
    get statements() {
      return statements;
    },
    reset() {
      statements = [];
    },
    measure(fn) {
      const start = statements.length;
      fn();
      const run = statements.slice(start);
      return { count: run.length, statements: run };
    },
  };
}
