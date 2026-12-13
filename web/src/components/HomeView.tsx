import { useEffect, useState, type ReactNode } from 'react';
import {
  Archive,
  BookOpen,
  Check,
  ChevronRight,
  Clock,
  Compass,
  FolderKanban,
  FolderPlus,
  Inbox,
  Lightbulb,
  Loader2,
  MessageSquareText,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type {
  ItemKind,
  ItemStatus,
  Project,
  ProjectProposalsState,
  RecommendationsState,
  VaultItem,
  VaultStats,
} from '../../../src/types';
import { api } from '../api';
import { useRecommendations } from '../hooks/useRecommendations';
import { KIND_LABELS, KIND_ORDER } from '../labels';
import { ago, formatDateTime } from '../utils';
import { RecommendationCard } from './RecommendationsStrip';
import { SampleNotice } from './SampleNotice';
import { VaultImage } from './VaultImage';

const KIND_ICONS: Record<ItemKind, LucideIcon> = {
  tweet: MessageSquareText,
  article: BookOpen,
  idea: Lightbulb,
};

/** Picks listed under the featured one; the vault tab shows every pick. */
const MAX_MORE_PICKS = 4;
const MAX_PROPOSALS_SHOWN = 3;
/** Statuses listed under the inbox count. */
const SORTED_STATUSES: ItemStatus[] = ['active', 'reference', 'done'];

export interface ItemFilter {
  kind?: ItemKind;
  status?: ItemStatus;
}

interface HomeViewProps {
  stats: VaultStats | null;
  projects: Project[];
  /** Changes whenever the vault did; the lists loaded here are fetched again. */
  revision: number;
  onOpenItem: (id: number) => void;
  onOpenProject: (slug: string) => void;
  onShowItems: (filter: ItemFilter) => void;
  onShowProjects: () => void;
  onOpenCapture: () => void;
  onChanged: () => void;
}

/**
 * The home tab: a bento grid over the whole vault. Recommendations take the
 * large tile; where they are off, the latest items do. Tiles whose feature is
 * off are left out and the others widen, so every row stays full.
 */
export function HomeView({
  stats,
  projects,
  revision,
  onOpenItem,
  onOpenProject,
  onShowItems,
  onShowProjects,
  onOpenCapture,
  onChanged,
}: HomeViewProps) {
  const rec = useRecommendations();
  const [recent, setRecent] = useState<VaultItem[] | null>(null);
  const [recentError, setRecentError] = useState('');
  const [proposals, setProposals] = useState<ProjectProposalsState | null>(null);
  const [proposalsLoading, setProposalsLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api.searchItems({ sort: 'newest', limit: 8 }, signal).then(
      (res) => {
        if (signal.aborted) return;
        setRecent(res.items);
        setRecentError('');
      },
      (err) => !signal.aborted && setRecentError(err instanceof Error ? err.message : String(err))
    );
    api
      .getProjectProposals(signal)
      // Optional tile: without an answer it is left out, as when the AI is off.
      .then((state) => !signal.aborted && setProposals(state), () => undefined)
      .finally(() => !signal.aborted && setProposalsLoading(false));
    return () => controller.abort();
  }, [revision]);

  // Which tiles exist decides the layout, so wait for both answers before drawing it.
  if (rec.loading || proposalsLoading || !stats) return <HomeSkeleton />;

  const hasRec = rec.state?.enabled ?? false;
  const hasProposals = proposals?.enabled ?? false;
  const projectSpan = hasProposals === hasRec ? (hasRec ? 3 : 2) : 4;

  const recentTile = (
    <RecentTile
      key="recent"
      className={hasRec ? 'tile-2' : 'tile-hero'}
      items={recent?.slice(0, hasRec ? 4 : 8) ?? null}
      error={recentError}
      onOpenItem={onOpenItem}
      onShowAll={() => onShowItems({})}
      onOpenCapture={onOpenCapture}
    />
  );
  const projectsTile = (
    <ProjectsTile
      key="projects"
      className={`tile-${projectSpan}`}
      projects={projects}
      limit={projectSpan}
      onOpenProject={onOpenProject}
      onShowAll={onShowProjects}
    />
  );
  const proposalsTile = hasProposals && proposals && (
    <ProposalsTile
      key="proposals"
      className={hasRec ? 'tile-1 tile-fill' : 'tile-2'}
      state={proposals}
      onShowProjects={onShowProjects}
    />
  );

  return (
    <div className="home">
      <SampleNotice stats={stats} />
      <div className="home-grid">
        {hasRec && rec.state ? (
          <RecommendTile rec={{ ...rec, state: rec.state }} projects={projects} onOpenItem={onOpenItem} onSaved={onChanged} />
        ) : (
          recentTile
        )}
        <StatsTile stats={stats} onShowItems={onShowItems} />
        <InboxTile stats={stats} onShowItems={onShowItems} />
        {hasRec ? [recentTile, projectsTile, proposalsTile] : [proposalsTile, projectsTile]}
      </div>
    </div>
  );
}

interface TileProps {
  className: string;
  title: string;
  Icon: LucideIcon;
  /** Right side of the heading: a link, a date or a button. */
  aside?: ReactNode;
  children: ReactNode;
}

function Tile({ className, title, Icon, aside, children }: TileProps) {
  return (
    <section className={`home-tile ${className}`} aria-label={title}>
      <div className="home-tile-head">
        <h2 className="home-tile-title">
          <Icon size={14} aria-hidden="true" /> {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function MoreLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="home-more" onClick={onClick}>
      {label} <ChevronRight size={13} aria-hidden="true" />
    </button>
  );
}

type LoadedRecommendations = Omit<ReturnType<typeof useRecommendations>, 'state'> & { state: RecommendationsState };

/** One pick in full, to save or pass on; the others wait below it. */
function RecommendTile({
  rec: { state, setState, starting, running, error, refresh },
  projects,
  onOpenItem,
  onSaved,
}: {
  rec: LoadedRecommendations;
  projects: Project[];
  onOpenItem: (id: number) => void;
  onSaved: () => void;
}) {
  const [featuredId, setFeaturedId] = useState<number | null>(null);
  const { items, lastRun } = state;
  const pending = items.filter((r) => r.status === 'pending');
  const featured = items.find((r) => r.id === featuredId) ?? pending[0] ?? items[0];
  const others = pending.filter((r) => r.id !== featured?.id);

  return (
    <Tile
      className="tile-hero tile-accent"
      title="今日のおすすめ"
      Icon={Sparkles}
      aside={
        <div className="rec-meta">
          {running ? (
            <span>選んでいます…（1〜2分）</span>
          ) : (
            <span>{lastRun?.finishedAt ? `${formatDateTime(lastRun.finishedAt)} 更新` : `毎日 ${state.scheduleTime} に更新`}</span>
          )}
          <button
            type="button"
            className="btn btn-sm btn-icon"
            disabled={starting || running}
            onClick={() => void refresh()}
            title="いま X を検索して選び直す"
            aria-label="おすすめを今すぐ更新"
          >
            {starting || running ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
          </button>
        </div>
      }
    >
      {error && <div className="alert alert-err">{error}</div>}
      {lastRun?.status === 'failed' && !running && (
        <div className="alert alert-err">前回の更新に失敗しました: {lastRun.error}</div>
      )}
      {featured ? (
        <RecommendationCard
          key={featured.id}
          rec={featured}
          projects={projects}
          onOpenItem={onOpenItem}
          onState={setState}
          onSaved={() => {
            // Stay on the saved pick, so its confirmation is seen before moving on.
            setFeaturedId(featured.id);
            onSaved();
          }}
        />
      ) : (
        <p className="home-empty">
          {lastRun
            ? '保管庫に合いそうな新しい投稿は、いまはありません。'
            : `まだおすすめはありません。毎日 ${state.scheduleTime} に X を検索して選びます。`}
        </p>
      )}
      {others.length > 0 && (
        <ul className="home-list" aria-label="ほかのおすすめ">
          {others.slice(0, MAX_MORE_PICKS).map((r) => (
            <li key={r.id}>
              <button type="button" className="home-pick" onClick={() => setFeaturedId(r.id)}>
                <span className="home-pick-author">
                  {r.slot === 'explore' && <Compass size={11} aria-label="意外枠" />}@{r.author}
                </span>
                <span className="home-pick-text">{r.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Tile>
  );
}

/** Total, and how it splits by kind; each kind opens the vault filtered to it. */
function StatsTile({ stats, onShowItems }: { stats: VaultStats; onShowItems: (filter: ItemFilter) => void }) {
  const share = (kind: ItemKind) => (stats.totalItems ? Math.round((stats.byKind[kind] / stats.totalItems) * 100) : 0);
  return (
    <Tile className="tile-1" title="保管庫" Icon={Archive}>
      <div className="home-number">
        {stats.totalItems.toLocaleString('ja-JP')}
        <span className="home-unit">件</span>
      </div>
      {stats.totalItems > 0 && (
        <div className="home-split" aria-hidden="true">
          {KIND_ORDER.filter((k) => stats.byKind[k] > 0).map((k) => (
            <span
              key={k}
              className={`kind-${k}`}
              style={{ flexGrow: stats.byKind[k] }}
              title={`${KIND_LABELS[k]} ${stats.byKind[k]}件（${share(k)}%）`}
            />
          ))}
        </div>
      )}
      <ul className="home-list home-list-end">
        {KIND_ORDER.map((k) => (
          <li key={k}>
            <button type="button" className="home-count" onClick={() => onShowItems({ kind: k })}>
              <span className={`home-count-label kind-${k}`}>
                <span className="kind-dot" /> {KIND_LABELS[k]}
              </span>
              <span className="mono">{stats.byKind[k]}</span>
            </button>
          </li>
        ))}
      </ul>
    </Tile>
  );
}

/** What was saved but not sorted yet. */
function InboxTile({ stats, onShowItems }: { stats: VaultStats; onShowItems: (filter: ItemFilter) => void }) {
  const waiting = stats.byStatus.inbox;
  return (
    <Tile
      className="tile-1"
      title="未整理"
      Icon={Inbox}
      aside={waiting > 0 && <MoreLink label="整理する" onClick={() => onShowItems({ status: 'inbox' })} />}
    >
      <div className="home-number">
        {waiting.toLocaleString('ja-JP')}
        <span className="home-unit">件</span>
      </div>
      <p className="home-note">
        {waiting > 0 ? (
          'inbox に入ったままのアイテム'
        ) : (
          <>
            <Check size={13} aria-hidden="true" /> すべて整理済みです
          </>
        )}
      </p>
      <ul className="home-list home-list-end">
        {SORTED_STATUSES.map((s) => (
          <li key={s}>
            <button type="button" className="home-count" onClick={() => onShowItems({ status: s })}>
              <span className="home-count-label">{s}</span>
              <span className="mono">{stats.byStatus[s]}</span>
            </button>
          </li>
        ))}
      </ul>
    </Tile>
  );
}

function RecentTile({
  className,
  items,
  error,
  onOpenItem,
  onShowAll,
  onOpenCapture,
}: {
  className: string;
  items: VaultItem[] | null;
  error: string;
  onOpenItem: (id: number) => void;
  onShowAll: () => void;
  onOpenCapture: () => void;
}) {
  return (
    <Tile
      className={className}
      title="最近保存したもの"
      Icon={Clock}
      aside={items && items.length > 0 && <MoreLink label="すべて" onClick={onShowAll} />}
    >
      {error && <div className="alert alert-err">読み込めませんでした: {error}</div>}
      {items?.length === 0 && (
        <div className="home-empty">
          <p>まだ何も保存されていません。</p>
          <button type="button" className="btn btn-sm btn-primary" onClick={onOpenCapture}>
            <Plus size={13} /> 最初の1件を追加
          </button>
        </div>
      )}
      {items && items.length > 0 && (
        <ul className="home-list">
          {items.map((item) => {
            const Icon = KIND_ICONS[item.kind];
            return (
              <li key={item.id}>
                <button type="button" className="home-recent" onClick={() => onOpenItem(item.id)}>
                  <span className={`home-thumb kind-${item.kind}`}>
                    {item.images?.length ? <VaultImage src={item.images[0].url} alt="" /> : <Icon size={15} aria-hidden="true" />}
                  </span>
                  <span className="home-recent-main">
                    <span className="home-recent-title">{item.title}</span>
                    <span className="home-recent-sub">
                      {KIND_LABELS[item.kind]}
                      {item.author && ` ・ ${item.author}`}
                    </span>
                  </span>
                  <span className="home-recent-age mono">{ago(item.createdAt)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Tile>
  );
}

function ProjectsTile({
  className,
  projects,
  limit,
  onOpenProject,
  onShowAll,
}: {
  className: string;
  projects: Project[];
  limit: number;
  onOpenProject: (slug: string) => void;
  onShowAll: () => void;
}) {
  return (
    <Tile
      className={className}
      title="プロジェクト"
      Icon={FolderKanban}
      aside={<MoreLink label={projects.length > limit ? `すべて（${projects.length}）` : 'すべて'} onClick={onShowAll} />}
    >
      {projects.length === 0 ? (
        <p className="home-empty">まだプロジェクトがありません。作りたいものごとに、参考になるアイテムをまとめられます。</p>
      ) : (
        <div className="home-projects">
          {projects.slice(0, limit).map((p) => (
            <button key={p.slug} type="button" className="home-project" onClick={() => onOpenProject(p.slug)}>
              <span className="home-project-name">{p.name}</span>
              <span className="home-project-goal">{p.goal || p.description}</span>
              <span className="home-project-meta mono">
                {p.itemCount ?? 0} 件<span>{ago(p.updatedAt)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </Tile>
  );
}

/** Points at the proposals waiting in the projects tab; nothing is generated from here. */
function ProposalsTile({
  className,
  state,
  onShowProjects,
}: {
  className: string;
  state: ProjectProposalsState;
  onShowProjects: () => void;
}) {
  const { proposals, unassignedCount, job } = state;
  return (
    <Tile
      className={className}
      title="AIの提案"
      Icon={FolderPlus}
      aside={<MoreLink label={proposals.length > 0 ? '確認する' : '開く'} onClick={onShowProjects} />}
    >
      {proposals.length > 0 ? (
        <>
          <p className="home-note">新しいプロジェクトの案が {proposals.length} 件</p>
          <ul className="home-list">
            {proposals.slice(0, MAX_PROPOSALS_SHOWN).map((p) => (
              <li key={p.id} className="home-proposal">
                <span>{p.name}</span>
                <span className="mono">{p.items.length}件</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="home-empty">
          {job.status === 'running'
            ? 'AI が保管庫を読んでいます…'
            : unassignedCount > 0
              ? `どのプロジェクトにも入っていないアイテムが ${unassignedCount} 件あります。AI にまとめ方を提案させられます。`
              : 'すべてのアイテムがプロジェクトに入っています。'}
        </p>
      )}
    </Tile>
  );
}

const SKELETON_TILES = ['tile-hero', 'tile-1', 'tile-1', 'tile-2', 'tile-3', 'tile-1 tile-fill'];

/** The same grid with blank bars, held until it is known which tiles there are. */
function HomeSkeleton() {
  return (
    <div className="home" role="status" aria-label="読み込み中">
      <div className="home-grid" aria-hidden="true">
        {SKELETON_TILES.map((className, i) => (
          <div key={i} className={`home-tile home-skeleton ${className}`}>
            <span style={{ width: '38%' }} />
            <span style={{ width: '82%' }} />
            <span style={{ width: '64%' }} />
          </div>
        ))}
      </div>
    </div>
  );
}
