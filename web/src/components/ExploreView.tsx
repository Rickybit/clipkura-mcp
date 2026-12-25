import {
  BookOpen,
  LayoutGrid,
  Lightbulb,
  List,
  Loader2,
  MessageSquareText,
  Share2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { ItemKind, ItemStatus, Project, SemanticSearchInfo, TagCount, VaultStats } from '../../../src/types';
import type { DisplayMode } from '../hooks/useDisplayMode';
import type { ItemSearch } from '../hooks/useItemSearch';
import { useLingering } from '../hooks/useLingering';
import { useNarrowScreen } from '../hooks/useNarrowScreen';
import type { ShareSourceInput } from '../api';
import { ITEM_STATUS_ORDER, KIND_LABELS, KIND_ORDER, SORT_OPTIONS, type ListSort } from '../labels';
import { LEAVE_MS } from '../motion';
import { FilterPanel } from './FilterPanel';
import { ItemCard } from './ItemCard';
import { ItemListRow } from './ItemListRow';
import { RecommendationsStrip } from './RecommendationsStrip';
import { SampleNotice } from './SampleNotice';
import { ShareDialog, type ShareRequest } from './ShareDialog';
import { SlidingThumb } from './SlidingThumb';

const KIND_ICONS: Record<ItemKind, LucideIcon> = {
  tweet: MessageSquareText,
  article: BookOpen,
  idea: Lightbulb,
};

interface ExploreViewProps {
  search: ItemSearch;
  stats: VaultStats | null;
  tags: TagCount[];
  projects: Project[];
  displayMode: DisplayMode;
  onChangeDisplayMode: (mode: DisplayMode) => void;
  onToggleTag: (tag: string) => void;
  onOpenItem: (id: number) => void;
  /** A recommended post was saved into the vault. */
  onRecommendationSaved: () => void;
  /** The app opens with the home tab, which shows the picks: keep them folded here. */
  picksOnHome: boolean;
}

/** The vault tab: filters, active filter chips, and the item results as cards or a list. */
export function ExploreView({
  search,
  stats,
  tags,
  projects,
  displayMode,
  onChangeDisplayMode,
  onToggleTag,
  onOpenItem,
  onRecommendationSaved,
  picksOnHome,
}: ExploreViewProps) {
  const { items, total, loading, loadingMore, selectedTags, selectedProject, kind } = search;
  const narrow = useNarrowScreen();
  // Recommendations belong to the unfiltered vault view; any search or filter hides them.
  const unfiltered = !search.query.trim() && !search.hasActiveFilters;
  /** The open share dialog, which is still there for a moment after it was closed. */
  const [sharing, setSharing] = useState<ShareRequest | null>(null);
  const shareOnPage = useLingering(sharing, LEAVE_MS);
  const openShare = (source: ShareSourceInput, label: string, from: Element) =>
    setSharing((open) => open ?? { id: Date.now(), source, label, from });

  // A search can be shared once its results are on screen; an AI search that fell back to keywords cannot.
  const searchedFor = search.debouncedQuery.trim();
  const canShareSearch =
    searchedFor !== '' &&
    !loading &&
    items.length > 0 &&
    !(search.mode === 'semantic' && search.semantic && !search.semantic.used);
  const searchShareSource: ShareSourceInput = {
    type: 'search',
    mode: search.mode,
    query: searchedFor,
    tags: selectedTags.length > 0 ? selectedTags : undefined,
    kind: kind || undefined,
    status: search.statusFilter || undefined,
    projectSlug: selectedProject || undefined,
    hasMemo: search.hasMemoOnly || undefined,
  };

  const filterTotal = <span className="filter-total">{total.toLocaleString('ja-JP')} 件</span>;
  const clearFilters = (
    <button type="button" className="btn btn-sm" onClick={search.clearFilters}>
      クリア
    </button>
  );
  const filters = (
    <>
      <div className="seg-group seg-fill">
        <SlidingThumb />
        <button
          type="button"
          className={`seg-btn ${kind === '' ? 'active' : ''}`}
          onClick={() => search.setKind('')}
        >
          すべて <span className="mono" style={{ opacity: 0.7 }}>{stats?.totalItems ?? 0}</span>
        </button>
        {KIND_ORDER.map((k) => {
          const Icon = KIND_ICONS[k];
          return (
            <button
              key={k}
              type="button"
              className={`seg-btn ${kind === k ? 'active' : ''}`}
              onClick={() => search.setKind(k)}
            >
              <Icon size={12} />
              {KIND_LABELS[k]} <span className="mono" style={{ opacity: 0.7 }}>{stats?.byKind[k] ?? 0}</span>
            </button>
          );
        })}
      </div>

      <select
        className="select-input"
        aria-label="ステータス絞り込み"
        value={search.statusFilter}
        onChange={(e) => search.setStatusFilter(e.target.value as ItemStatus | '')}
      >
        <option value="">ステータス: すべて</option>
        {ITEM_STATUS_ORDER.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>

      <button
        type="button"
        className={`pill-toggle ${search.hasMemoOnly ? 'active' : ''}`}
        onClick={() => search.setHasMemoOnly((v) => !v)}
      >
        メモあり
      </button>
    </>
  );

  return (
    <>
      <SampleNotice stats={stats} />

      {/* Above the picks, which go once a filter is on: the panel stays under the finger. */}
      {narrow && (
        <FilterPanel
          search={search}
          tags={tags}
          projects={projects}
          onToggleTag={onToggleTag}
          aside={
            search.hasActiveFilters && (
              <>
                {filterTotal}
                {clearFilters}
              </>
            )
          }
        >
          {filters}
        </FilterPanel>
      )}

      {unfiltered && (
        <RecommendationsStrip
          projects={projects}
          startFolded={picksOnHome}
          onOpenItem={onOpenItem}
          onSaved={onRecommendationSaved}
        />
      )}

      <div className="filter-bar">
        {!narrow && <div className="filter-group">{filters}</div>}

        <div className="filter-group">
          {!narrow && search.hasActiveFilters && filterTotal}
          {!search.debouncedQuery && (
            <select
              className="select-input"
              aria-label="並び替え"
              value={search.sort}
              onChange={(e) => search.setSort(e.target.value as ListSort)}
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
          <div className="seg-group" title="表示切替">
            <SlidingThumb />
            <button
              type="button"
              className={`seg-btn ${displayMode === 'grid' ? 'active' : ''}`}
              onClick={() => onChangeDisplayMode('grid')}
              title="カード表示"
              aria-label="カード表示"
            >
              <LayoutGrid size={13} />
            </button>
            <button
              type="button"
              className={`seg-btn ${displayMode === 'list' ? 'active' : ''}`}
              onClick={() => onChangeDisplayMode('list')}
              title="リスト表示（高密度）"
              aria-label="リスト表示"
            >
              <List size={13} />
            </button>
          </div>
          {!narrow && search.hasActiveFilters && clearFilters}
        </div>
      </div>

      {search.debouncedQuery && search.semantic && <SemanticNote info={search.semantic} />}

      {(selectedTags.length > 0 || selectedProject || canShareSearch) && (
        <div className="row-wrap" style={{ marginBottom: 14 }}>
          {selectedProject && (
            <span className="proj-badge row" style={{ gap: 5, padding: '3px 9px' }}>
              project:{selectedProject}
              <button
                type="button"
                onClick={() => search.setSelectedProject('')}
                className="badge-clear"
                aria-label={`プロジェクト ${selectedProject} の絞り込みを解除`}
              >
                <X size={12} />
              </button>
            </span>
          )}
          {selectedTags.map((t) => (
            <button type="button" key={t} className="tag-chip selected" onClick={() => onToggleTag(t)}>
              #{t} <X size={11} />
            </button>
          ))}
          {canShareSearch ? (
            <button
              type="button"
              className="btn btn-sm"
              onClick={(e) => openShare(searchShareSource, searchedFor, e.currentTarget)}
              title="この検索の結果を読むだけのページにまとめる"
            >
              <Share2 size={13} /> この検索で共有
            </button>
          ) : (
            selectedTags.length > 0 &&
            !searchedFor && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={(e) =>
                  openShare({ type: 'tags', tags: selectedTags }, selectedTags.map((t) => `#${t}`).join(' '), e.currentTarget)
                }
                title="このタグのアイテムを読むだけのページにまとめる"
              >
                <Share2 size={13} /> このタグで共有
              </button>
            )
          )}
        </div>
      )}
      {shareOnPage && (
        <ShareDialog
          key={shareOnPage.id}
          source={shareOnPage.source}
          label={shareOnPage.label}
          from={shareOnPage.from}
          closing={sharing === null}
          onClose={() => setSharing(null)}
        />
      )}

      {loading ? (
        <div style={{ padding: 48, textAlign: 'center', color: 'var(--ink-subtle)' }}>検索中...</div>
      ) : items.length === 0 ? (
        <div className="info-panel" style={{ textAlign: 'center', padding: 44 }}>
          <div style={{ fontWeight: 600, color: 'var(--ink)' }}>一致するアイテムが見つかりませんでした</div>
          <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
            検索語を変えるか、
            <span className="desktop-only">
              右上の「追加 / URL取得」（ショートカット <span className="kbd">N</span>）
            </span>
            <span className="mobile-only">右下の「＋」</span>
            から登録できます。
          </div>
        </div>
      ) : displayMode === 'list' ? (
        <div className="list-panel">
          {items.map((item) => (
            <ItemListRow key={item.id} item={item} onOpen={onOpenItem} />
          ))}
        </div>
      ) : (
        <div className="cards-grid">
          {items.map((item) => (
            <ItemCard key={item.id} item={item} onOpen={onOpenItem} onToggleTag={onToggleTag} />
          ))}
        </div>
      )}

      {!loading && items.length > 0 && items.length < total && (
        <div className="load-more-bar">
          <button type="button" className="btn" onClick={search.loadMore} disabled={loadingMore}>
            {loadingMore && <Loader2 size={14} className="spin" />}
            {loadingMore ? '読み込み中...' : `さらに読み込む（${items.length} / ${total} 件）`}
          </button>
        </div>
      )}
    </>
  );
}

/** One line above the results of an AI search: how they are ordered, or why keywords were used instead. */
function SemanticNote({ info }: { info: SemanticSearchInfo }) {
  let text: string;
  if (info.used) {
    text = '意味の近い順に並べています。';
    if (info.pending) text += `準備中の ${info.pending.toLocaleString('ja-JP')} 件はまだキーワードでしか見つかりません。`;
  } else if (info.reason === 'unavailable') {
    text = 'AI 検索のサーバーにつながらなかったので、キーワードで探しました。';
  } else if (info.reason === 'disabled') {
    text = 'このサーバーでは AI 検索が有効になっていないので、キーワードで探しました。';
  } else {
    return null;
  }
  return (
    <p className="search-note" role="status">
      {text}
    </p>
  );
}
