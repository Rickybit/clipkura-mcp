import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  ExternalLink,
  Heart,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import type { Project, Recommendation, RecommendationsState } from '../../../src/types';
import { api } from '../api';
import { formatDateTime, onActivateKeyDown } from '../utils';

const POLL_MS = 3000;
const COLLAPSED_KEY = 'clipkura_recommend_collapsed';
const MAX_RELATED_SHOWN = 2;

interface RecommendationsStripProps {
  projects: Project[];
  onOpenItem: (id: number) => void;
  /** A pick was saved to the vault (refresh counts and the list). */
  onSaved: () => void;
}

/** "3時間前" style age of a post. */
function ago(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (mins < 60) return `${mins}分前`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours}時間前`;
  return `${Math.round(hours / 24)}日前`;
}

function compact(n: number): string {
  return n >= 10000 ? `${(n / 10000).toFixed(1)}万` : n.toLocaleString('ja-JP');
}

/**
 * Today's recommended X posts, at the top of the vault. Shown only when the
 * server has recommendations on; each pick can be saved (to the inbox, and
 * optionally a project) or dismissed, which the next runs learn from.
 */
export function RecommendationsStrip({ projects, onOpenItem, onSaved }: RecommendationsStripProps) {
  const [state, setState] = useState<RecommendationsState | null>(null);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === '1');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setState(await api.getRecommendations(signal));
    } catch (err) {
      if (signal?.aborted) return;
      setError(err instanceof Error ? err.message : String(err));
    }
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

  const toggleCollapsed = () => {
    setCollapsed((v) => {
      localStorage.setItem(COLLAPSED_KEY, v ? '0' : '1');
      return !v;
    });
  };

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

  if (!state || !state.enabled) return null;

  const { items, lastRun } = state;
  const pending = items.filter((r) => r.status === 'pending').length;
  const lastFailed = lastRun?.status === 'failed';

  return (
    <section className="rec-strip" aria-label="今日のおすすめ">
      <div className="rec-head">
        <button type="button" className="rec-title" onClick={toggleCollapsed} aria-expanded={!collapsed}>
          <Sparkles size={14} />
          今日のおすすめ
          {pending > 0 && <span className="pill-count">{pending}</span>}
          {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
        </button>
        <div className="rec-meta">
          {running ? (
            <span className="row" style={{ gap: 5 }}>
              <Loader2 size={12} className="spin" /> X を検索して選んでいます…（1〜2分）
            </span>
          ) : lastRun?.finishedAt ? (
            <span title={lastRun.error ?? undefined}>
              {formatDateTime(lastRun.finishedAt)} 更新{lastRun.usedAi ? '' : '（AIなし・点数順）'}
            </span>
          ) : (
            <span>毎日 {state.scheduleTime} に更新</span>
          )}
          <button
            type="button"
            className="btn btn-sm btn-icon"
            disabled={starting || running}
            onClick={() => void refresh()}
            title="いま X を検索して選び直す"
            aria-label="おすすめを今すぐ更新"
          >
            {starting ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          {error && <div className="alert alert-err">{error}</div>}
          {lastFailed && !running && (
            <div className="alert alert-err">前回の更新に失敗しました: {lastRun?.error}</div>
          )}
          {!lastFailed && lastRun?.status === 'done' && lastRun.error && (
            <div className="ai-note">{lastRun.error}</div>
          )}
          {items.length === 0 && !running && !lastFailed && (
            <div className="ai-note">
              {lastRun
                ? '前回の更新では、保管庫に合いそうな新しい投稿は見つかりませんでした。'
                : `まだおすすめはありません。毎日 ${state.scheduleTime} に X を検索して選びます（右のボタンで今すぐ実行できます）。`}
            </div>
          )}
          {items.length > 0 && (
            <div className="rec-grid">
              {items.map((r) => (
                <RecommendationCard
                  key={r.id}
                  rec={r}
                  projects={projects}
                  onOpenItem={onOpenItem}
                  onState={setState}
                  onSaved={onSaved}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

interface RecommendationCardProps {
  rec: Recommendation;
  projects: Project[];
  onOpenItem: (id: number) => void;
  onState: (state: RecommendationsState) => void;
  onSaved: () => void;
}

function RecommendationCard({ rec: r, projects, onOpenItem, onState, onSaved }: RecommendationCardProps) {
  const [projectSlug, setProjectSlug] = useState('');
  const [busy, setBusy] = useState<'save' | 'dismiss' | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [expanded, setExpanded] = useState(false);

  const save = async () => {
    if (busy) return;
    setBusy('save');
    setError('');
    try {
      const res = await api.saveRecommendation(r.id, projectSlug || null);
      if (res.fetchError) setNote(`スレッドを取得できなかったため、検索結果の本文で保存しました（${res.fetchError}）`);
      onState(res.state);
      onSaved();
    } catch (err) {
      setError(`保存できませんでした: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const dismiss = async () => {
    if (busy) return;
    setBusy('dismiss');
    setError('');
    try {
      onState((await api.dismissRecommendation(r.id)).state);
    } catch (err) {
      setError(`見送れませんでした: ${err instanceof Error ? err.message : String(err)}`);
      setBusy(null);
    }
  };

  const saved = r.status === 'saved';
  // Account picks already show the author; their badge says why the account is searched instead.
  const source = r.sourceKind === 'account' ? 'よく保存' : r.sourceValue;

  return (
    <article className={`rec-card ${r.slot === 'explore' ? 'rec-explore' : ''} ${saved ? 'rec-saved' : ''}`}>
      <div className="card-meta-top">
        <span className="rec-author" title={r.authorName ?? undefined}>
          @{r.author}
          <span className="rec-dim"> ・ {ago(r.postedAt)}</span>
        </span>
        {r.slot === 'explore' && (
          <span
            className="rec-badge rec-badge-explore"
            style={{ flexShrink: 0 }}
            title="保管庫の中心から少し外れた、関心を広げるための1件"
          >
            <Compass size={11} /> 意外枠
          </span>
        )}
      </div>

      <p
        className={`rec-text ${expanded ? 'rec-text-open' : ''}`}
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        title={expanded ? '折りたたむ' : '全文を表示'}
        onClick={() => setExpanded((v) => !v)}
        onKeyDown={onActivateKeyDown(() => setExpanded((v) => !v))}
      >
        {r.text}
      </p>
      {r.quotedText && <div className="rec-quote">{r.quotedText}</div>}

      <div className="rec-stats">
        <span>
          <Heart size={11} /> {compact(r.likes)}
        </span>
        {r.mediaCount > 0 && (
          <span>
            <ImageIcon size={11} /> {r.mediaCount}
          </span>
        )}
        {/* Here rather than next to the author, which narrow cards would cut short. */}
        <span
          className="rec-badge rec-badge-source"
          title={r.sourceKind === 'account' ? '保管庫に投稿が多いアカウントから' : `検索語「${r.sourceValue}」から`}
        >
          {source}
        </span>
      </div>

      {r.reason && <div className="rec-reason">{r.reason}</div>}
      {r.relatedItems.length > 0 && (
        <div className="rec-related">
          <span className="rec-dim">近い:</span>
          {r.relatedItems.slice(0, MAX_RELATED_SHOWN).map((i) => (
            <button
              key={i.itemId}
              type="button"
              className="mini-tag rec-related-link"
              onClick={() => onOpenItem(i.itemId)}
              title={i.title}
            >
              #{i.itemId} {i.title}
            </button>
          ))}
        </div>
      )}

      {error && <div className="alert alert-err">{error}</div>}
      {note && <div className="ai-note">{note}</div>}

      <div className="rec-actions">
        {saved ? (
          <>
            <span className="row rec-saved-label" style={{ gap: 5 }}>
              <Check size={13} /> 保存しました
            </span>
            {r.itemId !== null && (
              <button type="button" className="btn btn-sm" onClick={() => onOpenItem(r.itemId!)}>
                開く
              </button>
            )}
          </>
        ) : (
          <>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy !== null} onClick={() => void save()}>
              {busy === 'save' ? <Loader2 size={13} className="spin" /> : <Check size={13} />} 保存
            </button>
            {projects.length > 0 && (
              <select
                className="select-input rec-project"
                value={projectSlug}
                disabled={busy !== null}
                onChange={(e) => setProjectSlug(e.target.value)}
                aria-label="保存と同時に追加するプロジェクト"
                title="保存と同時に追加するプロジェクト"
              >
                <option value="">プロジェクトなし</option>
                {projects.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="btn btn-sm btn-icon"
              disabled={busy !== null}
              onClick={() => void dismiss()}
              title="見送る（似た投稿は今後出にくくなります）"
              aria-label="このおすすめを見送る"
            >
              {busy === 'dismiss' ? <Loader2 size={13} className="spin" /> : <X size={13} />}
            </button>
          </>
        )}
        <a className="btn btn-sm btn-icon rec-open" href={r.url} target="_blank" rel="noopener noreferrer" title="X で開く" aria-label="X で開く">
          <ExternalLink size={13} />
        </a>
      </div>
    </article>
  );
}
