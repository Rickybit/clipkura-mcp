import { useCallback, useEffect, useRef, useState } from 'react';
import type { ItemKind, ItemStatus, VaultItem } from '../../../src/types';
import { api } from '../api';
import type { ListSort } from '../labels';

const PAGE_SIZE = 50;

/**
 * Search box + filters and the paged item results. The query is debounced;
 * each new search aborts the previous request, and stale responses are dropped.
 */
export function useItemSearch(setError: (message: string) => void) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [kind, setKind] = useState<ItemKind | ''>('');
  const [statusFilter, setStatusFilter] = useState<ItemStatus | ''>('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [selectedProject, setSelectedProject] = useState('');
  const [hasMemoOnly, setHasMemoOnly] = useState(false);
  const [sort, setSort] = useState<ListSort>('newest');

  const [items, setItems] = useState<VaultItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const reqIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 180);
    return () => clearTimeout(t);
  }, [query]);

  const loadItems = useCallback(
    async (opts?: { append?: boolean; offset?: number }) => {
      const append = Boolean(opts?.append);
      const offset = opts?.offset ?? 0;

      const reqId = ++reqIdRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError('');

      try {
        const res = await api.searchItems(
          {
            q: debouncedQuery || undefined,
            kind,
            status: statusFilter,
            tags: selectedTags,
            project: selectedProject || undefined,
            hasMemo: hasMemoOnly || undefined,
            sort: debouncedQuery ? 'relevance' : sort,
            limit: PAGE_SIZE,
            offset,
          },
          controller.signal
        );
        if (reqId !== reqIdRef.current) return;
        if (append) {
          setItems((prev) => {
            const seen = new Set(prev.map((i) => i.id));
            return [...prev, ...res.items.filter((i) => !seen.has(i.id))];
          });
        } else {
          setItems(res.items);
        }
        setTotal(res.total);
      } catch (err) {
        if (controller.signal.aborted || reqId !== reqIdRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqId === reqIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [debouncedQuery, kind, statusFilter, selectedTags, selectedProject, hasMemoOnly, sort, setError]
  );

  useEffect(() => {
    void loadItems({ append: false, offset: 0 });
    return () => {
      abortRef.current?.abort();
    };
  }, [loadItems]);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const clearFilters = () => {
    setQuery('');
    setKind('');
    setStatusFilter('');
    setSelectedTags([]);
    setSelectedProject('');
    setHasMemoOnly(false);
  };

  const hasActiveFilters = Boolean(
    query || kind || statusFilter || selectedTags.length > 0 || selectedProject || hasMemoOnly
  );

  const reload = () => {
    void loadItems({ append: false, offset: 0 });
  };

  const loadMore = () => {
    if (loadingMore || items.length >= total) return;
    void loadItems({ append: true, offset: items.length });
  };

  return {
    query,
    setQuery,
    debouncedQuery,
    kind,
    setKind,
    statusFilter,
    setStatusFilter,
    selectedTags,
    toggleTag,
    selectedProject,
    setSelectedProject,
    hasMemoOnly,
    setHasMemoOnly,
    sort,
    setSort,
    clearFilters,
    hasActiveFilters,
    items,
    total,
    loading,
    loadingMore,
    reload,
    loadMore,
  };
}

export type ItemSearch = ReturnType<typeof useItemSearch>;
