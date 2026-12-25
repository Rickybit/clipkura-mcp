import { useLayoutEffect, useRef, useState } from 'react';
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
import { useFold } from '../hooks/useFold';
import { useGlidingPlaces } from '../hooks/useGlidingPlaces';
import type { RecommendationAction } from '../hooks/useRecommendationDecisions';
import { useRecommendations } from '../hooks/useRecommendations';
import { glideHeight, slideAway } from '../motion';
import { ago, formatRecent, onActivateKeyDown, safeExternalHref } from '../utils';

const COLLAPSED_KEY = 'clipkura_recommend_collapsed';
const MAX_RELATED_SHOWN = 2;

interface RecommendationsStripProps {
  projects: Project[];
  /** Used until the strip was opened or folded by hand. */
  startFolded: boolean;
  onOpenItem: (id: number) => void;
  /** A pick was saved to the vault (refresh counts and the list). */
  onSaved: () => void;
}

function compact(n: number): string {
  return n >= 10000 ? `${(n / 10000).toFixed(1)}万` : n.toLocaleString('ja-JP');
}

/**
 * Today's recommended X posts, at the top of the vault. Shown only when the
 * server has recommendations on; each pick can be saved (to the inbox, and
 * optionally a project) or dismissed, which the next runs learn from.
 */
export function RecommendationsStrip({ projects, startFolded, onOpenItem, onSaved }: RecommendationsStripProps) {
  const { state, setState, starting, running, error, refresh } = useRecommendations();
  const [collapsed, setCollapsed] = useState(() => (localStorage.getItem(COLLAPSED_KEY) ?? (startFolded ? '1' : '0')) === '1');
  const fold = useFold(!collapsed);
  const grid = useGlidingPlaces<HTMLDivElement>({ glideRoom: true });

  const toggleCollapsed = () => {
    setCollapsed((v) => {
      localStorage.setItem(COLLAPSED_KEY, v ? '0' : '1');
      return !v;
    });
  };

  if (!state || !state.enabled) return null;

  const { items, lastRun } = state;
  const pending = items.filter((r) => r.status === 'pending').length;
  const lastFailed = lastRun?.status === 'failed';

  return (
    <section className={`rec-strip ${collapsed ? '' : 'rec-strip-open'}`} aria-label="今日のおすすめ">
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
              {formatRecent(lastRun.finishedAt)} 更新{lastRun.usedAi ? '' : '（AIなし・点数順）'}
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

      {fold.shown && (
        <div className="rec-body" ref={fold.ref} inert={collapsed}>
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
            <div className="rec-grid" ref={grid.ref}>
              {items.map((r) => (
                <RecommendationCard
                  key={r.id}
                  rec={r}
                  projects={projects}
                  onOpenItem={onOpenItem}
                  onState={(next) => {
                    grid.mark();
                    setState(next);
                  }}
                  onSaved={onSaved}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

interface RecommendationCardProps {
  rec: Recommendation;
  projects: Project[];
  onOpenItem: (id: number) => void;
  /** Both needed unless `deck` is given: the card then sends its decisions itself. */
  onState?: (state: RecommendationsState) => void;
  onSaved?: () => void;
  /** Set by the home tab's deck, which animates and sends the decision (with undo). */
  deck?: {
    projectSlug: string;
    onProjectSlug: (slug: string) => void;
    onDecide: (action: RecommendationAction) => void;
  };
}

/** One pick with its reason and the save / dismiss actions (the vault strip and the home tab). */
export function RecommendationCard({ rec: r, projects, onOpenItem, onState, onSaved, deck }: RecommendationCardProps) {
  // The AI puts saved posts into its own projects; this offers the user's.
  const myProjects = projects.filter((p) => p.origin !== 'ai');
  const [ownProjectSlug, setOwnProjectSlug] = useState('');
  const projectSlug = deck?.projectSlug ?? ownProjectSlug;
  const setProjectSlug = deck?.onProjectSlug ?? setOwnProjectSlug;
  const [busy, setBusy] = useState<'save' | 'dismiss' | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [expanded, setExpanded] = useState(false);
  const card = useRef<HTMLElement>(null);
  const text = useRef<HTMLParagraphElement>(null);
  /** Height of the text when it was last opened or folded. */
  const textHeight = useRef<number | null>(null);
  const textGlide = useRef<Animation | null>(null);

  const toggleText = () => {
    textHeight.current = text.current!.offsetHeight;
    setExpanded((v) => !v);
  };

  useLayoutEffect(() => {
    if (textHeight.current === null) return;
    const el = text.current!;
    textGlide.current?.cancel();
    const glide = glideHeight(el, textHeight.current);
    textGlide.current = glide;
    if (!glide || expanded) return;
    // Cut to a few lines only once it has folded back to them.
    el.classList.add('rec-text-open');
    glide.onfinish = () => el.classList.remove('rec-text-open');
  }, [expanded]);

  const save = async () => {
    if (deck) return deck.onDecide('save');
    if (busy) return;
    setBusy('save');
    setError('');
    try {
      const res = await api.saveRecommendation(r.id, projectSlug || null);
      if (res.fetchError) setNote(`スレッドを取得できなかったため、検索結果の本文で保存しました（${res.fetchError}）`);
      onState?.(res.state);
      onSaved?.();
    } catch (err) {
      setError(`保存できませんでした: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const dismiss = async () => {
    if (deck) return deck.onDecide('dismiss');
    if (busy) return;
    setBusy('dismiss');
    setError('');
    try {
      const { state } = await api.dismissRecommendation(r.id);
      if (card.current) await slideAway(card.current);
      onState?.(state);
    } catch (err) {
      setError(`見送れませんでした: ${err instanceof Error ? err.message : String(err)}`);
      setBusy(null);
    }
  };

  const saved = r.status === 'saved';
  const safeUrl = safeExternalHref(r.url);
  // Account picks already show the author; their badge says why the account is searched instead.
  const source = r.sourceKind === 'account' ? 'よく保存' : r.sourceValue;

  return (
    <article ref={card} className={`rec-card ${r.slot === 'explore' ? 'rec-explore' : ''} ${saved ? 'rec-saved' : ''}`}>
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
        ref={text}
        className={`rec-text ${expanded ? 'rec-text-open' : ''}`}
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        title={expanded ? '折りたたむ' : '全文を表示'}
        onClick={toggleText}
        onKeyDown={onActivateKeyDown(toggleText)}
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
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-decide="save"
              disabled={busy !== null}
              onClick={() => void save()}
            >
              {busy === 'save' ? <Loader2 size={13} className="spin" /> : <Check size={13} />} 保存
            </button>
            {myProjects.length > 0 && (
              <select
                className="select-input rec-project"
                value={projectSlug}
                disabled={busy !== null}
                onChange={(e) => setProjectSlug(e.target.value)}
                aria-label="保存と同時に追加するプロジェクト"
                title="保存と同時に追加するプロジェクト"
              >
                <option value="">プロジェクトなし</option>
                {myProjects.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="btn btn-sm btn-icon"
              data-decide="dismiss"
              disabled={busy !== null}
              onClick={() => void dismiss()}
              title="見送る（似た投稿は今後出にくくなります）"
              aria-label="このおすすめを見送る"
            >
              {busy === 'dismiss' ? <Loader2 size={13} className="spin" /> : <X size={13} />}
              <span className="mobile-only">見送る</span>
            </button>
          </>
        )}
        {safeUrl && (
          <a
            className="btn btn-sm btn-icon rec-open"
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="X で開く"
            aria-label="X で開く"
          >
            <ExternalLink size={13} />
          </a>
        )}
      </div>
    </article>
  );
}
