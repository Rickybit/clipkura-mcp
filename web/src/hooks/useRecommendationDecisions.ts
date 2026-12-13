import { useCallback, useEffect, useRef, useState } from 'react';
import type { Recommendation, RecommendationsState } from '../../../src/types';
import { api } from '../api';

export type RecommendationAction = 'save' | 'dismiss';

export interface RecommendationDecision {
  rec: Recommendation;
  action: RecommendationAction;
  projectSlug: string | null;
}

/** What became of the last decision that was sent. */
export type DecisionOutcome =
  | { status: 'saving' }
  | { status: 'saved'; itemId: number; fetchError: string | null }
  | { status: 'failed'; message: string };

/** How long a decision can be taken back; it is sent only after that. */
export const UNDO_MS = 5000;

/**
 * Save / dismiss with undo. A decision hides its pick at once and is sent when
 * the undo time is over, or earlier: on the next decision, when the tab is
 * left, or when the page goes to the background. A failed one brings the pick
 * back.
 */
export function useRecommendationDecisions(callbacks: {
  onState: (state: RecommendationsState) => void;
  onSaved: () => void;
}) {
  const [undoable, setUndoable] = useState<RecommendationDecision | null>(null);
  const [decided, setDecided] = useState<ReadonlySet<number>>(() => new Set());
  const [outcome, setOutcome] = useState<DecisionOutcome | null>(null);
  const waiting = useRef<{ decision: RecommendationDecision; timer: number } | null>(null);
  const latest = useRef(callbacks);
  latest.current = callbacks;

  const bringBack = (id: number) =>
    setDecided((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });

  const send = useCallback(async ({ rec, action, projectSlug }: RecommendationDecision) => {
    try {
      if (action === 'dismiss') {
        latest.current.onState((await api.dismissRecommendation(rec.id)).state);
        return;
      }
      setOutcome({ status: 'saving' });
      const res = await api.saveRecommendation(rec.id, projectSlug);
      latest.current.onState(res.state);
      latest.current.onSaved();
      setOutcome({ status: 'saved', itemId: res.itemId, fetchError: res.fetchError });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      bringBack(rec.id);
      setOutcome({
        status: 'failed',
        message: `@${rec.author} の投稿を${action === 'save' ? '保存' : '見送り'}できませんでした: ${reason}`,
      });
    }
  }, []);

  const flush = useCallback(() => {
    const w = waiting.current;
    if (!w) return;
    window.clearTimeout(w.timer);
    waiting.current = null;
    setUndoable(null);
    void send(w.decision);
  }, [send]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
    };
  }, [flush]);

  const decide = (decision: RecommendationDecision) => {
    flush();
    setOutcome(null);
    setDecided((prev) => new Set(prev).add(decision.rec.id));
    setUndoable(decision);
    waiting.current = { decision, timer: window.setTimeout(flush, UNDO_MS) };
  };

  /** Takes the last decision back; returns it, or null when it was already sent. */
  const undo = (): RecommendationDecision | null => {
    const w = waiting.current;
    if (!w) return null;
    window.clearTimeout(w.timer);
    waiting.current = null;
    setUndoable(null);
    bringBack(w.decision.rec.id);
    return w.decision;
  };

  return { undoable, decided, outcome, decide, undo };
}
