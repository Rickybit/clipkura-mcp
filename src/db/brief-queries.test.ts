import test from 'node:test';
import assert from 'node:assert/strict';
import { EXAMPLE_PRESETS, loadSampleSeed } from '../testing/golden.js';
import { installQueryCounter } from '../testing/query-counter.js';
import { openDatabase } from './schema.js';
import { VaultRepository } from './vault.js';

function seededWithCounter() {
  const db = openDatabase(':memory:');
  const counter = installQueryCounter(db);
  const repo = new VaultRepository(db, { presets: EXAMPLE_PRESETS });
  repo.importBackup(loadSampleSeed(), { preserveIds: true, autoLink: true, bootstrapProjects: true });
  return { db, repo, counter };
}

// Project rows (5) + superseded links + FTS focus scores + links (2) + linked
// sources (5) + unassigned candidates (up to 6); item hydration includes the
// images query. None of it depends on item count.
const MAX_BRIEF_QUERIES = 20;

test('buildProjectContext runs a fixed number of queries however large the project grows', () => {
  const { db, repo, counter } = seededWithCounter();
  const slug = 'keyboard';
  const options = [{}, { focus: 'LLM レイヤー', maxItems: 100 }, { maxItems: 100, maxTotalChars: 200000 }];
  const measureAll = () => options.map((o) => counter.measure(() => repo.buildProjectContext(slug, o)).count);

  const before = measureAll();
  for (let i = 0; i < 40; i++) {
    repo.createItem({
      kind: 'idea',
      title: `追加アイデア ${i}`,
      body: `LLM レイヤー ${i}`,
      projectSlugs: [{ slug, role: i % 2 ? 'idea' : 'reference' }],
      relatedItemIds: [{ targetId: (i % 30) + 1 }],
    });
  }
  const after = measureAll();

  // Before batching, every ranked item cost 1-2 link queries and every linked
  // source 5-6 more: 99 queries here on main, 284 after the selection split.
  assert.deepEqual(after, before);
  for (const count of after) assert.ok(count <= MAX_BRIEF_QUERIES, `brief took ${count} queries`);
  db.close();
});

test('getItemLinksForItems loads any number of items in two queries, same as one by one', () => {
  const { db, repo, counter } = seededWithCounter();
  const ids = (repo.exportLegacyJson().items as Array<{ id: number }>).map((i) => i.id);
  // A pair linked several ways in both directions pins the per-item ordering.
  repo.linkItems(ids[0], ids[1], 'explains');
  repo.linkItems(ids[1], ids[0], 'implements');
  repo.linkItems(ids[0], ids[1], 'supersedes');

  const batch = counter.measure(() => repo.links.getItemLinksForItems(ids));
  assert.equal(batch.count, 2);

  const byId = repo.links.getItemLinksForItems([...ids, 987654]);
  assert.equal(byId.has(987654), false);
  for (const id of ids) {
    assert.deepEqual(byId.get(id) ?? [], repo.getItemLinks(id), `links of #${id}`);
  }
  // Ties on (direction, other item) are broken by link id.
  const pair = repo.getItemLinks(ids[0]).filter((l) => l.otherItem.id === ids[1]);
  assert.ok(pair.length >= 3);
  assert.deepEqual(
    pair,
    [...pair].sort((x, y) => x.direction.localeCompare(y.direction) || x.id - y.id)
  );
  db.close();
});

test('getItemsByIds hydrates many items in five queries, matching getItemById', () => {
  const { db, repo, counter } = seededWithCounter();
  const ids = (repo.exportLegacyJson().items as Array<{ id: number }>).map((i) => i.id).slice(0, 40);

  const measured = counter.measure(() => repo.items.getItemsByIds([...ids, 987654]));
  assert.equal(measured.count, 5);

  const byId = repo.items.getItemsByIds([...ids, 987654]);
  assert.equal(byId.size, ids.length);
  for (const id of ids) {
    const { links: _links, ...single } = repo.getItemById(id)!;
    assert.deepEqual(byId.get(id), single, `item #${id}`);
  }
  db.close();
});

test('brief lists each related item once even when linked several ways', () => {
  const { db, repo } = seededWithCounter();
  const slug = 'keyboard';
  const a = repo.createItem({ kind: 'idea', title: '多重リンク元', body: 'a', projectSlugs: [{ slug, role: 'decision' }] });
  const b = repo.createItem({ kind: 'idea', title: '多重リンク先', body: 'b' });
  repo.linkItems(a.id, b.id, 'explains');
  repo.linkItems(b.id, a.id, 'implements');
  repo.linkItems(a.id, b.id, 'supersedes');

  const pack = repo.buildProjectContext(slug, { maxItems: 100 })!;
  const related = pack.markdown
    .split('\n')
    .filter((line) => line.startsWith('- Related Vault IDs: '))
    .map((line) => line.slice('- Related Vault IDs: '.length).split(', '));
  assert.ok(related.length > 0);
  for (const ids of related) assert.deepEqual(ids, [...new Set(ids)], ids.join(', '));
  assert.ok(related.some((ids) => ids.includes(`#${b.id}`)));
  db.close();
});
