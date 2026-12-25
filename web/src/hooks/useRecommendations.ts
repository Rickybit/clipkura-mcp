import { useCallback, useEffect, useState } from 'react';
import type { RecommendationsState } from '../../../src/types';
import { api } from '../api';

const POLL_MS = 3000;

/** The last answer. Another view starts with it, so the picks do not push its cards down a moment later. */
let lastState: RecommendationsState | null = null;

/** Today's recommended X posts: loaded on mount, polled while a run is going, and refreshed on demand. */
export function useRecommendations() {
  const [state, setState] = useState(lastState);
  useEffect(() => {
    lastState = state;
  }, [state]);
  /** True until the first answer (or failure) arrives. */
  const [loading, setLoading] = useState(lastState === null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setState(await api.getRecommendations(signal));
    } catch (err) {
      if (signal?.aborted) return;
      setError(err instanceof Error ? err.message : String(err));
    }
    if (!signal?.aborted) setLoading(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const running = state?.running ?? false;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [running, load]);

  const refresh = async () => {
    if (starting || running) return;
    setStarting(true);
    setError('');
    try {
      setState(await api.runRecommendations());
    } catch (err) {
      setError(`更新できませんでした: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStarting(false);
    }
  };

  return { state, setState, loading, starting, running, error, refresh };
}
