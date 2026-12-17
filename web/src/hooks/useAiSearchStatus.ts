import { useEffect, useState } from 'react';
import type { EmbeddingStatus } from '../../../src/types';
import { api } from '../api';

/** Whether the server has AI search on (read once; the settings section reads it again for the counts). */
export function useAiSearchStatus(): EmbeddingStatus | null {
  const [status, setStatus] = useState<EmbeddingStatus | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    api
      .getEmbeddingStatus(controller.signal)
      .then(setStatus)
      .catch(() => {
        // An older server has no such route, or the token is missing: AI search simply stays hidden.
      });
    return () => controller.abort();
  }, []);
  return status;
}
