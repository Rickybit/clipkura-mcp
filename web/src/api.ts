import type {
  AiProjectsState,
  CaptureFetchResult,
  EmbeddingStatus,
  EnrichmentQueueStats,
  ItemEnrichment,
  ImageDescriptionStats,
  ItemImage,
  ItemImageDescription,
  ItemMediaQueueStats,
  ItemMediaStatus,
  ShareLink,
  ShareLinksState,
  ItemKind,
  ItemLinkView,
  ItemStatus,
  LinkRelation,
  Project,
  ProjectContextPack,
  ProjectDetail,
  ProjectItemRole,
  ProjectStatus,
  RecommendationsState,
  RecommendSourceKind,
  RecommendSourcesState,
  SearchItemsParams,
  SearchItemsResult,
  SearchMode,
  TagCount,
  VaultItemDetail,
  VaultStats,
  XFetchStatus,
} from '../../src/types';

// Kept from the old IdeaVault name so settings saved in the browser survive the rename.
const TOKEN_STORAGE_KEY = 'ideavault_api_token';

export function getSavedToken(): string {
  return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
}

export function setSavedToken(token: string): void {
  if (token.trim()) localStorage.setItem(TOKEN_STORAGE_KEY, token.trim());
  else localStorage.removeItem(TOKEN_STORAGE_KEY);
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const token = getSavedToken();
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (init?.body && !headers['content-type']) {
    headers['content-type'] = 'application/json';
  }
  if (token) {
    headers['authorization'] = `Bearer ${token}`;
  }
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: string };
      if (errJson.error) msg = errJson.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export interface ItemImagesState {
  enabled: boolean;
  status: ItemMediaStatus | null;
  error: string | null;
  images: ItemImage[];
}

export interface ItemImageDescriptionState {
  /** Whether this server has the AI describe images. */
  enabled: boolean;
  description: ItemImageDescription | null;
}

/**
 * The address to put in <img src> for a file under /media/. Without an API
 * token that is the path itself; with one, an <img> cannot send the header,
 * so the file is fetched with it and shown from a blob URL (cached per path).
 */
const mediaBlobCache = new Map<string, Promise<string>>();

export function mediaSrc(path: string): Promise<string> {
  const token = getSavedToken();
  if (!token) return Promise.resolve(path);
  const key = `${token}\n${path}`;
  let pending = mediaBlobCache.get(key);
  if (!pending) {
    pending = fetch(path, { headers: { authorization: `Bearer ${token}` } }).then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return URL.createObjectURL(await res.blob());
    });
    pending.catch(() => mediaBlobCache.delete(key));
    mediaBlobCache.set(key, pending);
  }
  return pending;
}

export type ShareSourceInput =
  | { type: 'project'; slug: string }
  | { type: 'tags'; tags: string[] }
  | {
      type: 'search';
      mode: SearchMode;
      query: string;
      tags?: string[];
      kind?: ItemKind;
      status?: ItemStatus;
      projectSlug?: string;
      hasMemo?: boolean;
    };

export interface ShareOptionsInput {
  includeIdeaBody?: boolean;
  includeImportedBody?: boolean;
  includeMemo?: boolean;
  title?: string;
  note?: string;
}

export const api = {
  getStats: () => apiFetch<VaultStats>('/api/stats'),
  getTags: () => apiFetch<{ tags: TagCount[] }>('/api/tags'),
  getEmbeddingStatus: (signal?: AbortSignal) => apiFetch<EmbeddingStatus>('/api/embeddings/status', { signal }),
  getXFetchStatus: (signal?: AbortSignal) => apiFetch<XFetchStatus>('/api/fetch/status', { signal }),

  searchItems: (
    params: {
      q?: string;
      kind?: ItemKind | '';
      status?: ItemStatus | '';
      project?: string;
      tags?: string[];
      hasMemo?: boolean;
      sort?: SearchItemsParams['sort'];
      limit?: number;
      offset?: number;
      /** semantic: AI search, by meaning (falls back to keywords when the server cannot). */
      mode?: SearchMode;
    },
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.mode === 'semantic' && params.q) qs.set('mode', 'semantic');
    if (params.kind) qs.set('kind', params.kind);
    if (params.status) qs.set('status', params.status);
    if (params.project) qs.set('project', params.project);
    if (params.tags && params.tags.length > 0) qs.set('tags', params.tags.join(','));
    if (params.hasMemo) qs.set('hasMemo', 'true');
    if (params.sort) qs.set('sort', params.sort);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.offset) qs.set('offset', String(params.offset));
    return apiFetch<SearchItemsResult>(`/api/items?${qs.toString()}`, { signal });
  },

  getItem: (id: number, signal?: AbortSignal) => apiFetch<VaultItemDetail>(`/api/items/${id}`, { signal }),

  createItem: (payload: {
    kind: ItemKind;
    title: string;
    body: string;
    url?: string | null;
    author?: string | null;
    memo?: string | null;
    sourceDate?: string | null;
    status?: ItemStatus;
    tags?: string[];
    rawMetadata?: Record<string, unknown> | null;
    projectSlugs?: Array<{ slug: string; role?: ProjectItemRole; note?: string | null }>;
    pairedIdea?: { title: string; body: string; tags?: string[] };
  }) =>
    apiFetch<{ item: VaultItemDetail; pairedIdea: VaultItemDetail | null }>('/api/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateItem: (
    id: number,
    patch: {
      kind?: ItemKind;
      title?: string;
      body?: string;
      url?: string | null;
      author?: string | null;
      memo?: string | null;
      sourceDate?: string | null;
      status?: ItemStatus;
      tags?: string[];
    }
  ) =>
    apiFetch<VaultItemDetail>(`/api/items/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteItem: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/items/${id}`, { method: 'DELETE' }),

  linkItems: (sourceId: number, targetId: number, relation: LinkRelation = 'related') =>
    apiFetch<{ links: ItemLinkView[] }>(`/api/items/${sourceId}/links`, {
      method: 'POST',
      body: JSON.stringify({ targetId, relation }),
    }),

  unlinkItems: (sourceId: number, targetId: number) =>
    apiFetch<{ ok: boolean }>(`/api/items/${sourceId}/links/${targetId}`, { method: 'DELETE' }),

  fetchUrl: (
    url: string,
    mode: 'thread' | 'post' = 'thread',
    /** Left out: the server's ALLOW_FXTWITTER_FALLBACK decides. */
    allowFxTwitterFallback?: boolean,
    signal?: AbortSignal
  ) =>
    apiFetch<CaptureFetchResult>('/api/fetch', {
      method: 'POST',
      body: JSON.stringify({ url, mode, allowFxTwitterFallback }),
      signal,
    }),

  listProjects: () => apiFetch<{ projects: Project[] }>('/api/projects'),
  getProject: (slug: string) => apiFetch<ProjectDetail>(`/api/projects/${slug}`),
  upsertProject: (payload: {
    slug?: string;
    name: string;
    description?: string;
    goal?: string;
    constraints?: string;
    status?: ProjectStatus;
    /** An icon the user chose, or null to have it follow the name again; left out, it stays as it is. */
    icon?: Project['icon'];
  }) =>
    apiFetch<Project>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteProject: (slug: string) =>
    apiFetch<{ ok: boolean }>(`/api/projects/${slug}`, { method: 'DELETE' }),

  /** Makes an AI project the user's: it moves to their list, and the AI stops adding to it. */
  adoptProject: (slug: string) => apiFetch<Project>(`/api/projects/${slug}/adopt`, { method: 'POST' }),
  getAiProjects: (signal?: AbortSignal) => apiFetch<AiProjectsState>('/api/ai-projects', { signal }),
  /** Starts the one-time build of AI projects from the whole vault; poll getAiProjects until it is done. */
  buildAiProjects: () => apiFetch<AiProjectsState>('/api/ai-projects/build', { method: 'POST' }),

  getRecommendations: (signal?: AbortSignal) => apiFetch<RecommendationsState>('/api/recommendations', { signal }),
  runRecommendations: (regenerateKeywords = false) =>
    apiFetch<RecommendationsState>('/api/recommendations/run', {
      method: 'POST',
      body: JSON.stringify({ regenerateKeywords }),
    }),
  saveRecommendation: (id: number, projectSlug: string | null) =>
    apiFetch<{ itemId: number; created: boolean; fetchError: string | null; state: RecommendationsState }>(
      `/api/recommendations/${id}/save`,
      // keepalive: a decision may be sent as the page is being closed.
      { method: 'POST', body: JSON.stringify({ projectSlug }), keepalive: true }
    ),
  dismissRecommendation: (id: number) =>
    apiFetch<{ state: RecommendationsState }>(`/api/recommendations/${id}/dismiss`, {
      method: 'POST',
      keepalive: true,
    }),
  getRecommendSources: (signal?: AbortSignal) =>
    apiFetch<RecommendSourcesState>('/api/recommendations/sources', { signal }),
  addRecommendSource: (kind: RecommendSourceKind, value: string) =>
    apiFetch<RecommendSourcesState>('/api/recommendations/sources', {
      method: 'POST',
      body: JSON.stringify({ kind, value }),
    }),
  setRecommendSourceEnabled: (kind: RecommendSourceKind, value: string, enabled: boolean) =>
    apiFetch<RecommendSourcesState>('/api/recommendations/sources', {
      method: 'PATCH',
      body: JSON.stringify({ kind, value, enabled }),
    }),
  deleteRecommendSource: (kind: RecommendSourceKind, value: string) =>
    apiFetch<RecommendSourcesState>(
      `/api/recommendations/sources?kind=${encodeURIComponent(kind)}&value=${encodeURIComponent(value)}`,
      { method: 'DELETE' }
    ),

  assignItemToProject: (slug: string, itemId: number, role: ProjectItemRole, note?: string) =>
    apiFetch<{ ok: boolean; project: ProjectDetail | null }>(`/api/projects/${slug}/items`, {
      method: 'POST',
      body: JSON.stringify({ itemId, role, note: note || null }),
    }),
  removeItemFromProject: (slug: string, itemId: number) =>
    apiFetch<{ ok: boolean }>(`/api/projects/${slug}/items/${itemId}`, { method: 'DELETE' }),

  renderShare: (source: ShareSourceInput, options: ShareOptionsInput) =>
    apiFetch<{ filename: string; itemCount: number; html: string }>('/api/share/render', {
      method: 'POST',
      body: JSON.stringify({ source, options }),
    }),

  listShares: (signal?: AbortSignal) => apiFetch<ShareLinksState>('/api/shares', { signal }),
  createShare: (source: ShareSourceInput, options: ShareOptionsInput, days: number) =>
    apiFetch<{ share: ShareLink }>('/api/shares', {
      method: 'POST',
      body: JSON.stringify({ source, options, days }),
    }),
  revokeShare: (id: string) => apiFetch<{ share: ShareLink }>(`/api/shares/${id}`, { method: 'DELETE' }),

  getEnrichmentStatus: (signal?: AbortSignal) =>
    apiFetch<EnrichmentQueueStats>('/api/enrichment/status', { signal }),
  getEnrichment: (itemId: number, signal?: AbortSignal) =>
    apiFetch<ItemEnrichment>(`/api/items/${itemId}/enrichment`, { signal }),
  requestEnrichment: (itemId: number) =>
    apiFetch<ItemEnrichment>(`/api/items/${itemId}/enrichment`, { method: 'POST' }),
  decideSuggestion: (itemId: number, suggestionId: number, decision: 'accept' | 'dismiss') =>
    apiFetch<{ item: VaultItemDetail | null; enrichment: ItemEnrichment }>(
      `/api/items/${itemId}/suggestions/${suggestionId}/${decision}`,
      { method: 'POST' }
    ),
  revertAppliedTag: (itemId: number, suggestionId: number) =>
    apiFetch<{ item: VaultItemDetail | null; enrichment: ItemEnrichment }>(
      `/api/items/${itemId}/suggestions/${suggestionId}/revert`,
      { method: 'POST' }
    ),

  getItemImages: (itemId: number, signal?: AbortSignal) =>
    apiFetch<ItemImagesState>(`/api/items/${itemId}/images`, { signal }),
  refetchItemImages: (itemId: number) =>
    apiFetch<ItemImagesState>(`/api/items/${itemId}/images`, { method: 'POST' }),
  getImagesStatus: (signal?: AbortSignal) => apiFetch<ItemMediaQueueStats>('/api/images/status', { signal }),
  backfillImages: () =>
    apiFetch<{ queued: number; status: ItemMediaQueueStats }>('/api/images/backfill', { method: 'POST' }),

  getImageDescription: (itemId: number, signal?: AbortSignal) =>
    apiFetch<ItemImageDescriptionState>(`/api/items/${itemId}/image-description`, { signal }),
  requestImageDescription: (itemId: number) =>
    apiFetch<ItemImageDescriptionState>(`/api/items/${itemId}/image-description`, { method: 'POST' }),
  saveImageDescription: (itemId: number, text: string) =>
    apiFetch<ItemImageDescriptionState>(`/api/items/${itemId}/image-description`, {
      method: 'PUT',
      body: JSON.stringify({ text }),
    }),
  deleteImageDescription: (itemId: number) =>
    apiFetch<ItemImageDescriptionState>(`/api/items/${itemId}/image-description`, { method: 'DELETE' }),
  getImageDescriptionsStatus: (signal?: AbortSignal) =>
    apiFetch<ImageDescriptionStats>('/api/image-descriptions/status', { signal }),
  backfillImageDescriptions: () =>
    apiFetch<{ queued: number; status: ImageDescriptionStats }>('/api/image-descriptions/backfill', { method: 'POST' }),

  getProjectBrief: (slug: string, focus?: string) => {
    const qs = new URLSearchParams();
    if (focus) qs.set('focus', focus);
    return apiFetch<ProjectContextPack>(`/api/projects/${slug}/brief?${qs.toString()}`);
  },

  importJson: (data: unknown, bootstrapProjects: boolean) =>
    apiFetch<{
      ok: boolean;
      imported: number;
      skipped: number;
      linksCreated: number;
      projectsCreated: number;
      stats: VaultStats;
    }>(
      '/api/import',
      {
        method: 'POST',
        body: JSON.stringify({ data, autoLink: true, bootstrapProjects }),
      }
    ),

  downloadExport: async (format: 'v2' | 'legacy' = 'v2'): Promise<{ filename: string }> => {
    const token = getSavedToken();
    const headers: Record<string, string> = {};
    if (token) {
      headers['authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(`/api/export?format=${encodeURIComponent(format)}`, {
      method: 'GET',
      headers,
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: string };
        if (errJson.error) msg = errJson.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }

    const disposition = res.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^";\n]+)"?/i);
    const fallbackName = `clipkura-${format}-${new Date().toISOString().slice(0, 10)}.json`;
    const filename = match?.[1] || fallbackName;

    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    }
    return { filename };
  },
};
