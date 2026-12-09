import type { LinkRelation, RecordDecisionInput, VaultItemDetail } from '../../types.js';
import { cleanTags } from './items.js';
import { BaseRepository } from './base.js';
import type { VaultDb } from '../connection.js';
import type { ItemRepository } from './items.js';

/** ADR-style decision records pinned to a project. */
export class DecisionRepository extends BaseRepository {
  constructor(
    db: VaultDb,
    private readonly items: ItemRepository,
  ) {
    super(db);
  }

  // --- ADR / Decision Recording ---------------------------------------------

  recordDecision(input: RecordDecisionInput): VaultItemDetail {
    const proj = this.db
      .prepare('SELECT id, slug FROM projects WHERE slug = ?')
      .get(input.projectSlug) as { id: number; slug: string } | undefined;
    if (!proj) {
      throw new Error(`Project "${input.projectSlug}" not found`);
    }

    const rawTitle = input.title.trim();
    const title = rawTitle.startsWith('[Decision]') ? rawTitle : `[Decision] ${rawTitle}`;
    const decisionText = input.decision.trim();
    const rationaleText = input.rationale.trim();

    const bodyParts = [
      '## Decision',
      decisionText,
      '',
      '## Rationale',
      rationaleText,
    ];
    if (input.evidenceIds && input.evidenceIds.length > 0) {
      bodyParts.push('', `Evidence: ${input.evidenceIds.map((id) => `#${id}`).join(', ')}`);
    }
    if (input.supersedesIds && input.supersedesIds.length > 0) {
      bodyParts.push('', `Supersedes: ${input.supersedesIds.map((id) => `#${id}`).join(', ')}`);
    }

    const relatedItemIds: Array<{ targetId: number; relation: LinkRelation; note: string | null }> = [];
    for (const eid of input.evidenceIds ?? []) {
      relatedItemIds.push({ targetId: eid, relation: 'related', note: 'Decision evidence' });
    }
    for (const sid of input.supersedesIds ?? []) {
      relatedItemIds.push({ targetId: sid, relation: 'supersedes', note: 'Superseded by decision' });
    }

    const tags = cleanTags(['決定事項', 'ADR', ...(input.tags ?? [])]);

    return this.items.createItem({
      kind: 'idea',
      status: 'active',
      title,
      body: bodyParts.join('\n'),
      memo: decisionText.slice(0, 140),
      tags,
      projectSlugs: [
        {
          slug: input.projectSlug,
          role: 'decision',
          note: decisionText.slice(0, 140),
        },
      ],
      relatedItemIds,
    });
  }
}
