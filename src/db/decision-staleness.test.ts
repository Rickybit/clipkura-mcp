import test from 'node:test';
import assert from 'node:assert/strict';
import { EXAMPLE_PRESETS, loadSampleSeed } from '../testing/golden.js';
import { openDatabase } from './schema.js';
import { VaultRepository } from './vault.js';

test('brief flags a decision whose evidence changed after it, and editing the decision clears it', async () => {
  const db = openDatabase(':memory:');
  const repo = new VaultRepository(db, { presets: EXAMPLE_PRESETS });
  repo.importBackup(loadSampleSeed(), { preserveIds: true, autoLink: true, bootstrapProjects: true });
  const project = repo.listProjects()[0];
  assert.ok(project, 'the sample seed has a project');
  const evidence = repo.createItem({ kind: 'idea', title: 'Staleness evidence', body: 'v1' });

  const decision = repo.recordDecision({
    projectSlug: project.slug,
    title: 'Staleness decision',
    decision: 'Use the evidence',
    rationale: 'Because',
    evidenceIds: [evidence.id],
  });
  const fresh = repo.buildProjectContext(project.slug, { maxItems: 50 });
  assert.equal(fresh?.includedItems.find((i) => i.id === decision.id)?.stale, undefined);

  await new Promise((r) => setTimeout(r, 5));
  repo.updateItem(evidence.id, { body: 'v2' });
  const changed = repo.buildProjectContext(project.slug, { maxItems: 50 });
  const stale = changed?.includedItems.find((i) => i.id === decision.id)?.stale;
  assert.deepEqual(stale?.updatedEvidence.map((e) => e.id), [evidence.id]);
  assert.match(changed?.markdown ?? '', /根拠が決定後に更新されています: #\d+ Staleness evidence/);

  await new Promise((r) => setTimeout(r, 5));
  repo.updateItem(decision.id, { memo: 'reviewed' });
  const reviewed = repo.buildProjectContext(project.slug, { maxItems: 50 });
  assert.equal(reviewed?.includedItems.find((i) => i.id === decision.id)?.stale, undefined);

  const aged = repo.buildProjectContext(project.slug, {
    maxItems: 50,
    now: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000),
  });
  assert.equal(aged?.includedItems.find((i) => i.id === decision.id)?.stale?.staleByAge, true);
});
