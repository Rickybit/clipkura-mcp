/**
 * Characterization tests for buildProjectContext. Two goldens per scenario:
 * - context-<name>.md: the Markdown brief agents receive (rendering).
 * - context-selection.json: which items were picked, in what order, and what
 *   was omitted/superseded/suggested (selection). The Markdown groups items by
 *   role, so cross-role ranking only shows up here.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ProjectContextOptions, ProjectContextPack } from '../types.js';
import { VaultRepository } from './vault.js';
import {
  assertGolden,
  createSeededRepo,
  freezeClock,
  goldenPath,
  runtimeGoldenSkip,
  toGoldenJson,
} from '../testing/golden.js';

const SCENARIOS: Array<{ name: string; slug: string; options: ProjectContextOptions }> = [
  { name: 'keyboard-default', slug: 'keyboard', options: {} },
  {
    name: 'keyboard-focus-layer-colors',
    slug: 'keyboard',
    options: { focus: '配列図とレイヤーの色分けを作りたい' },
  },
  {
    name: 'recipe-bot-tight-budget',
    slug: 'recipe-bot',
    options: { focus: '献立 ハイブリッド検索', maxItems: 5, maxBodyChars: 300, maxTotalChars: 4000 },
  },
  {
    name: 'garden-log-roles-no-linked',
    slug: 'garden-log',
    options: {
      roles: ['ui_design', 'model_tool'],
      includeLinkedSources: false,
      includeUnassignedCandidates: false,
    },
  },
];

function selectionOf(pack: ProjectContextPack) {
  return {
    included: pack.includedItems.map((i) => ({
      id: i.id,
      role: i.role,
      truncated: i.truncated,
      linkedIds: i.linkedIds,
    })),
    omittedItemIds: pack.omittedItemIds,
    supersededIds: pack.supersededIds,
    unassignedCandidates: pack.unassignedCandidates.map((c) => ({ id: c.id, score: c.score })),
  };
}

function recordHomeServerDecisions(repo: VaultRepository): void {
  const project = repo.getProject('home-server');
  if (!project) throw new Error('Project home-server missing from seed');
  const evidence = project.items.map((e) => e.item.id).sort((a, b) => a - b).slice(0, 2);

  const first = repo.recordDecision({
    projectSlug: 'home-server',
    title: '推論サーバーは llama.cpp を採用',
    decision: 'ローカル推論は llama.cpp サーバーで統一する',
    rationale: 'GGUF をそのまま扱え、VRAM が少ない環境でも動かしやすい',
    evidenceIds: evidence,
  });
  repo.recordDecision({
    projectSlug: 'home-server',
    title: '推論サーバーを vLLM に切り替え',
    decision: 'MoE モデルのスループットを優先して vLLM に切り替える',
    rationale: '同時接続時のスループットが llama.cpp より高い',
    evidenceIds: evidence.slice(0, 1),
    supersedesIds: [first.id],
  });
}

test('golden: buildProjectContext selection and Markdown', { skip: runtimeGoldenSkip() }, async (t) => {
  freezeClock(t);
  const seeded = createSeededRepo();
  // Decisions get their own vault so they cannot leak into other scenarios
  // (e.g. as unassigned candidates).
  const withDecisions = createSeededRepo();
  recordHomeServerDecisions(withDecisions.repo);

  const runs: Array<{ name: string; repo: VaultRepository; slug: string; options: ProjectContextOptions }> = [
    ...SCENARIOS.map((s) => ({ ...s, repo: seeded.repo })),
    {
      name: 'home-server-decisions',
      repo: withDecisions.repo,
      slug: 'home-server',
      options: { focus: '日本語 口調 推論' },
    },
  ];

  const selections: Record<string, ReturnType<typeof selectionOf>> = {};
  try {
    for (const run of runs) {
      await t.test(run.name, () => {
        const pack = run.repo.buildProjectContext(run.slug, run.options);
        if (!pack) throw new Error(`Project ${run.slug} missing from seed`);
        const includedIds = new Set(pack.includedItems.map((i) => i.id));
        assert.deepEqual(
          pack.omittedItemIds.filter((id) => includedIds.has(id)),
          [],
          `${run.name}: included and omitted item IDs must be disjoint`
        );
        selections[run.name] = selectionOf(pack);
        assertGolden(goldenPath(import.meta.url, `context-${run.name}.md`), pack.markdown);
      });
    }
    await t.test('selection', () => {
      assertGolden(goldenPath(import.meta.url, 'context-selection.json'), toGoldenJson(selections));
    });
  } finally {
    seeded.close();
    withDecisions.close();
  }
});
