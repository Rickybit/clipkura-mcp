import { useCallback, useEffect, useState } from 'react';
import type { Project, TagCount, VaultStats } from '../../../src/types';
import { api } from '../api';

/** Stats, tags and projects shown around the item list; loaded on mount and by reload(). */
export function useVaultMeta(setError: (message: string) => void) {
  const [stats, setStats] = useState<VaultStats | null>(null);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);

  const reload = useCallback(async () => {
    try {
      const [s, t, p] = await Promise.all([api.getStats(), api.getTags(), api.listProjects()]);
      setStats(s);
      setTags(t.tags);
      setProjects(p.projects);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [setError]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { stats, tags, projects, reload };
}
