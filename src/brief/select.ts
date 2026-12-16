/**
 * Which project items go into a brief, in what order, within which budget.
 * Pure: the repository gathers rows and hands in loaders for links and items.
 */
import type { ItemLinkView, ProjectItemEntry, ProjectItemRole, VaultItem } from '../types.js';
import { estimateItemChars, formatItemBody, type BriefItem } from './render.js';

const ROLE_PRIORITY: Record<ProjectItemRole, number> = {
  decision: 10,
  architecture: 9,
  idea: 8,
  ui_design: 7,
  model_tool: 7,
  todo: 6,
  reference: 5,
};

export interface RankedEntries {
  /** Pinned decisions (newest first), then the rest by focus + role score. */
  ordered: ProjectItemEntry[];
  /** With a focus that matched something: the items it did not match. */
  nonFocusedOmitted: number[];
}

export function rankProjectEntries(
  entries: ProjectItemEntry[],
  focusTerms: string[],
  ftsScores: Map<number, number>
): RankedEntries {
  const pinnedDecisions = entries
    .filter((e) => e.role === 'decision')
    .sort((a, b) => b.item.updatedAt.localeCompare(a.item.updatedAt) || b.item.id - a.item.id);

  const nonDecisions = entries.filter((e) => e.role !== 'decision');

  const scoredNonDecisions = nonDecisions.map((entry) => {
    const roleScore = ROLE_PRIORITY[entry.role] ?? 5;
    let focusScore = 0;
    if (focusTerms.length > 0) {
      const titleL = entry.item.title.toLowerCase();
      const bodyL = entry.item.body.toLowerCase();
      const memoL = (entry.item.memo ?? '').toLowerCase();
      const tagsL = entry.item.tags.join(' ').toLowerCase();
      const noteL = (entry.note ?? '').toLowerCase();
      for (const term of focusTerms) {
        if (titleL.includes(term)) focusScore += 12;
        if (tagsL.includes(term)) focusScore += 10;
        if (memoL.includes(term) || noteL.includes(term)) focusScore += 7;
        if (bodyL.includes(term)) focusScore += 4;
      }
      const ftsBonus = ftsScores.get(entry.item.id) ?? 0;
      if (ftsBonus > 0) {
        focusScore += Math.min(25, ftsBonus * 3 + 2);
      }
    }
    // Combine focus score + role priority so role priority ALWAYS works even when focus is active
    const combinedScore = focusTerms.length > 0 ? focusScore + roleScore * 0.5 : roleScore;
    return { entry, focusScore, combinedScore };
  });

  scoredNonDecisions.sort(
    (a, b) =>
      b.combinedScore - a.combinedScore ||
      b.entry.item.updatedAt.localeCompare(a.entry.item.updatedAt) ||
      b.entry.item.id - a.entry.item.id
  );

  let orderedNonDecisions: typeof scoredNonDecisions;
  let nonFocusedOmitted: number[] = [];

  if (focusTerms.length > 0) {
    const matched = scoredNonDecisions.filter((s) => s.focusScore > 0);
    if (matched.length > 0) {
      orderedNonDecisions = matched;
      nonFocusedOmitted = scoredNonDecisions.filter((s) => s.focusScore === 0).map((s) => s.entry.item.id);
    } else {
      // Fallback preserves role priority!
      orderedNonDecisions = scoredNonDecisions;
    }
  } else {
    orderedNonDecisions = scoredNonDecisions;
  }

  return {
    ordered: [...pinnedDecisions, ...orderedNonDecisions.map((s) => s.entry)],
    nonFocusedOmitted,
  };
}

export interface BriefSelectionInput extends RankedEntries {
  /** Items replaced by a newer decision; never pulled in as linked sources. */
  supersededIds: ReadonlySet<number>;
  maxItems: number;
  maxBodyChars: number;
  maxTotalChars: number;
  includeLinked: boolean;
  includeArchived: boolean;
  includeDone: boolean;
  /** Budget already spent before items (header estimate + reserve). */
  reservedChars: number;
  /** Links of the given items; called once with every ranked item. */
  loadLinks: (itemIds: number[]) => Map<number, ItemLinkView[]>;
  /** The given items (missing ids absent); called once with every linked-source candidate. */
  loadItems: (itemIds: number[]) => Map<number, VaultItem>;
}

export interface BriefSelection {
  included: BriefItem[];
  omittedItemIds: number[];
}

/** Fills the brief with ranked project items, then linked sources, within maxItems and maxTotalChars. */
export function selectBriefItems(input: BriefSelectionInput): BriefSelection {
  const { ordered, maxItems, maxBodyChars, maxTotalChars, includeLinked, includeArchived, includeDone } = input;
  const omittedItemIds: number[] = [];
  const included: BriefItem[] = [];
  const includedIds = new Set<number>();
  const linkedSourceCandidates = new Map<number, number[]>();
  const linksByItem = input.loadLinks(ordered.map((e) => e.item.id));

  let usedChars = input.reservedChars;

  // Select project items respecting maxItems AND maxTotalChars
  for (const entry of ordered) {
    if (included.length >= maxItems) {
      omittedItemIds.push(entry.item.id);
      continue;
    }

    const links = linksByItem.get(entry.item.id) ?? [];
    // A pair linked several ways (or in both directions) is still one related item.
    const linkedIds = [...new Set(links.map((l) => l.otherItem.id))];
    let { body, truncated } = formatItemBody(entry.item.id, entry.item.body, maxBodyChars);

    const candidateItem: BriefItem = {
      id: entry.item.id,
      kind: entry.item.kind,
      role: entry.role,
      roleNote: entry.note,
      title: entry.item.title,
      author: entry.item.author,
      url: entry.item.url,
      sourceDate: entry.item.sourceDate,
      updatedAt: entry.item.updatedAt,
      status: entry.item.status,
      memo: entry.item.memo,
      tags: entry.item.tags,
      body,
      linkedIds,
      truncated,
    };

    const itemChars = estimateItemChars(candidateItem);
    if (usedChars + itemChars > maxTotalChars) {
      if (included.length === 0) {
        // Always include at least the highest-priority item, trimming body if necessary
        const remainingForBody = Math.max(150, maxTotalChars - usedChars - 250);
        if (entry.item.body.length > remainingForBody) {
          const trimmed = formatItemBody(entry.item.id, entry.item.body, remainingForBody);
          candidateItem.body = trimmed.body;
          candidateItem.truncated = trimmed.truncated;
        }
      } else {
        omittedItemIds.push(entry.item.id);
        continue;
      }
    }

    included.push(candidateItem);
    includedIds.add(entry.item.id);
    usedChars += estimateItemChars(candidateItem);

    if (includeLinked) {
      for (const l of links) {
        if (!includedIds.has(l.otherItem.id) && !input.supersededIds.has(l.otherItem.id)) {
          const refs = linkedSourceCandidates.get(l.otherItem.id) ?? [];
          if (!refs.includes(entry.item.id)) refs.push(entry.item.id);
          linkedSourceCandidates.set(l.otherItem.id, refs);
        }
      }
    }
  }

  // Append non-focused project items to omittedItemIds (deduplicated)
  for (const oid of input.nonFocusedOmitted) {
    if (!includedIds.has(oid) && !omittedItemIds.includes(oid)) {
      omittedItemIds.push(oid);
    }
  }

  // Add linked sources within remaining budget
  if (includeLinked && linkedSourceCandidates.size > 0) {
    let extraBudget = Math.max(0, Math.min(10, maxItems - included.length));
    if (extraBudget === 0 && linkedSourceCandidates.size > 0) {
      extraBudget = 5;
    }
    const linkedItems = input.loadItems([...linkedSourceCandidates.keys()]);
    for (const [linkedId, fromIds] of linkedSourceCandidates) {
      if (extraBudget <= 0) break;
      if (includedIds.has(linkedId)) continue;
      const linkedItem = linkedItems.get(linkedId);
      if (!linkedItem) continue;
      if (!includeArchived && linkedItem.status === 'archived') continue;
      if (!includeDone && linkedItem.status === 'done') continue;

      const { body, truncated } = formatItemBody(linkedItem.id, linkedItem.body, maxBodyChars);
      const candidateLinked: BriefItem = {
        id: linkedItem.id,
        kind: linkedItem.kind,
        role: 'linked_source',
        roleNote: `参照元: #${fromIds.join(', #')}`,
        title: linkedItem.title,
        author: linkedItem.author,
        url: linkedItem.url,
        sourceDate: linkedItem.sourceDate,
        updatedAt: linkedItem.updatedAt,
        status: linkedItem.status,
        memo: linkedItem.memo,
        tags: linkedItem.tags,
        body,
        linkedIds: fromIds,
        truncated,
      };

      const itemChars = estimateItemChars(candidateLinked);
      if (usedChars + itemChars > maxTotalChars) {
        break;
      }

      included.push(candidateLinked);
      includedIds.add(linkedItem.id);
      usedChars += itemChars;
      extraBudget -= 1;
    }
  }

  return {
    included,
    // Items pulled back in as linked sources are no longer omitted.
    omittedItemIds: omittedItemIds.filter((id) => !includedIds.has(id)),
  };
}
