/**
 * Staleness of a pinned decision (`project_items.role = 'decision'`): how long
 * it has gone without a review, and whether the evidence it was recorded with
 * has changed since. Pure: the repository gathers the rows, this module decides
 * and formats. Nothing is stored: editing the decision (which bumps its
 * `updated_at`) is the review, so the warning disappears by itself.
 */
import { sanitizeSingleLine } from './fence.js';

/** BRIEF_DECISION_STALE_DAYS default: flag decisions not reviewed for 90 days. */
export const DEFAULT_DECISION_STALE_DAYS = 90;

/** How many changed evidence titles the brief lists before summarising the rest. */
export const MAX_UPDATED_EVIDENCE_SHOWN = 3;

/**
 * The note `vault_record_decision` puts on the item_links rows that tie a
 * decision to its evidence items (relation 'related', decision -> evidence).
 */
export const DECISION_EVIDENCE_NOTE = 'Decision evidence';

/** An evidence item of a decision, as far as staleness cares. */
export interface DecisionEvidenceItem {
  id: number;
  title: string;
  updatedAt: string;
}

export interface DecisionStaleness {
  /** Whole days since the decision was last updated (0 when that is in the future). */
  ageDays: number;
  /** ageDays reached the threshold; always false when the threshold is 0 (off). */
  staleByAge: boolean;
  /** Evidence items updated after the decision itself, newest first. */
  updatedEvidence: DecisionEvidenceItem[];
}

export interface DecisionStalenessInput {
  /** updated_at of the decision item (created_at when it has none). */
  decisionUpdatedAt: string;
  /** Evidence items linked by vault_record_decision. */
  evidence: DecisionEvidenceItem[];
  /** BRIEF_DECISION_STALE_DAYS; 0 disables the age check. */
  staleDays: number;
  /** The instant to measure against (injected so tests are not time-dependent). */
  now: Date;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Whole days from an ISO timestamp to `now`; 0 for an unparsable or future timestamp. */
export function daysSince(iso: string, now: Date): number {
  const from = Date.parse(iso);
  if (!Number.isFinite(from)) return 0;
  return Math.max(0, Math.floor((now.getTime() - from) / MS_PER_DAY));
}

export function evaluateDecisionStaleness(input: DecisionStalenessInput): DecisionStaleness {
  const ageDays = daysSince(input.decisionUpdatedAt, input.now);
  const staleByAge = input.staleDays > 0 && ageDays >= input.staleDays;
  const decisionTime = Date.parse(input.decisionUpdatedAt);
  const updatedEvidence = input.evidence
    .filter((e) => {
      const t = Date.parse(e.updatedAt);
      return Number.isFinite(decisionTime) && Number.isFinite(t) && t > decisionTime;
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id - b.id);
  return { ageDays, staleByAge, updatedEvidence };
}

/** Whether anything is worth telling the reader about this decision. */
export function hasStaleness(stale: DecisionStaleness): boolean {
  return stale.staleByAge || stale.updatedEvidence.length > 0;
}

/**
 * The warning lines shown under a decision in the brief, in the brief's own
 * (Japanese) wording. Empty when the decision is fresh and its evidence is not
 * newer than it.
 */
export function formatDecisionStaleNotes(stale: DecisionStaleness): string[] {
  const notes: string[] = [];
  if (stale.staleByAge) {
    notes.push(`- ⚠ ${stale.ageDays}日間見直されていません`);
  }
  if (stale.updatedEvidence.length > 0) {
    const shown = stale.updatedEvidence.slice(0, MAX_UPDATED_EVIDENCE_SHOWN);
    const titles = shown.map((e) => `#${e.id} ${sanitizeSingleLine(e.title)}`).join(', ');
    const rest = stale.updatedEvidence.length - shown.length;
    const more = rest > 0 ? ` ほか${rest}件` : '';
    notes.push(`- ⚠ 根拠が決定後に更新されています: ${titles}${more}`);
  }
  return notes;
}
