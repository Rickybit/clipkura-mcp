import type { VaultRepository } from '../db/vault.js';
import type { DecisionStaleInfo, ProjectContextOptions, ProjectContextPack } from '../types.js';

/** Machine-readable digest of a brief, returned next to the Markdown by MCP. */
export interface BriefSummary {
  projectSlug: string;
  focus: string | null;
  generatedAt: string;
  totalProjectItems: number;
  includedCount: number;
  includedItemIds: number[];
  truncatedItemIds: number[];
  omittedItemIds: number[];
  supersededIds: number[];
  unassignedCandidates: ProjectContextPack['unassignedCandidates'];
  /** Pinned decisions flagged as stale; present only when there is at least one. */
  staleDecisions?: Array<{ id: number } & DecisionStaleInfo>;
}

export function summarizeBrief(pack: ProjectContextPack): BriefSummary {
  return {
    projectSlug: pack.project.slug,
    focus: pack.focus,
    generatedAt: pack.generatedAt,
    totalProjectItems: pack.totalProjectItems,
    includedCount: pack.includedItems.length,
    includedItemIds: pack.includedItems.map((i) => i.id),
    truncatedItemIds: pack.includedItems.filter((i) => i.truncated).map((i) => i.id),
    omittedItemIds: pack.omittedItemIds,
    supersededIds: pack.supersededIds,
    unassignedCandidates: pack.unassignedCandidates,
    ...staleDecisionsOf(pack),
  };
}

function staleDecisionsOf(pack: ProjectContextPack): Pick<BriefSummary, 'staleDecisions'> {
  const stale = pack.includedItems.flatMap((i) => (i.stale ? [{ id: i.id, ...i.stale }] : []));
  return stale.length > 0 ? { staleDecisions: stale } : {};
}

/**
 * Project context brief for REST, MCP (tool + resource) and the CLI. Each surface
 * keeps its own defaults (e.g. MCP caps maxItems at 25); this is where brief
 * selection and rendering will be split apart (refactor/brief-and-n1).
 */
export function buildBrief(
  repo: VaultRepository,
  slug: string,
  options: ProjectContextOptions = {}
): { pack: ProjectContextPack; summary: BriefSummary } | null {
  const pack = repo.buildProjectContext(slug, options);
  if (!pack) return null;
  return { pack, summary: summarizeBrief(pack) };
}
