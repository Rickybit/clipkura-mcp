import test from 'node:test';
import assert from 'node:assert/strict';
import { assertFts5Available, openDatabase } from './schema.js';

test('the SQLite of a supported Node has FTS5', () => {
  const db = openDatabase(':memory:');
  assert.doesNotThrow(() => assertFts5Available(db));
  db.close();
});

test('a SQLite without FTS5 is refused with the Node versions that have it', () => {
  const withoutFts5 = { prepare: () => ({ get: () => ({ ok: 0 }) }) } as unknown as Parameters<
    typeof assertFts5Available
  >[0];
  assert.throws(
    () => assertFts5Available(withoutFts5),
    /has no FTS5, which ClipKura needs for search\. Use Node\.js 22\.16 or later on the 22 line, or 24 or later\./
  );
});
