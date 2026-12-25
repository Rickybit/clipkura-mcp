import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AtSign, Check, Copy, Loader2, Plus, Search, Sparkles, X } from 'lucide-react';
import type { RecommendationsState, RecommendSourceKind, RecommendSourcesState } from '../../../src/types';
import { api } from '../api';
import { formatDateTime } from '../utils';

const ENABLE_ENV = `RECOMMEND_ENABLED=true
# 任意（初期値）
# RECOMMEND_TIME=07:00
# RECOMMEND_COUNT=5
# RECOMMEND_MIN_LIKES=20
# RECOMMEND_AUTHOR_MIN_ITEMS=3`;

interface RecommendSettingsProps {
  copiedId: string;
  onCopy: (id: string, text: string) => void;
}

/** Settings section: whether recommendations are on, and what they search (terms and accounts). */
export function RecommendSettings({ copiedId, onCopy }: RecommendSettingsProps) {
  const [state, setState] = useState<RecommendationsState | null>(null);
  const [sources, setSources] = useState<RecommendSourcesState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [account, setAccount] = useState('');
  const [regenerating, setRegenerating] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const [s, src] = await Promise.all([api.getRecommendations(signal), api.getRecommendSources(signal)]);
      setState(s);
      setSources(src);
    } catch (err) {
      if (!signal?.aborted) setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // While a run regenerates the terms, poll until it is over, then show the new terms.
  useEffect(() => {
    if (!state?.running) {
      if (regenerating) {
        setRegenerating(false);
        void load();
      }
      return;
    }
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      void api.getRecommendations(controller.signal).then(
        (next) => {
          if (controller.signal.aborted) return;
          setState(next);
          setError('');
        },
        (err) => {
          if (controller.signal.aborted) return;
          setError(err instanceof Error ? err.message : String(err));
        }
      );
    }, 3000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [state?.running, regenerating, load]);

  const act = async (fn: () => Promise<RecommendSourcesState>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setSources(await fn());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const add = (kind: RecommendSourceKind, value: string, reset: () => void) => (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    void act(async () => {
      const next = await api.addRecommendSource(kind, value.trim());
      reset();
      return next;
    });
  };

  const regenerate = async () => {
    setError('');
    try {
      setState(await api.runRecommendations(true));
      setRegenerating(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="info-panel">
      <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>
        <Sparkles size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        7. おすすめ（X の投稿・任意）
      </h3>
      <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
        毎日決まった時刻に、保管庫のタグやプロジェクトから作った検索語と、よく保存するアカウントで Yahoo!
        リアルタイム検索を引き、保管庫に近い投稿を「ホーム」と「保管庫」に数件だけ表示します。AI 要約（4.）が有効なら、検索語づくりと最終的な選定・理由づけを AI が行います。保存した投稿は受信箱に入り、見送った投稿は次回から似たものが出にくくなります。
      </div>

      {error && <div className="alert alert-err">{error}</div>}
      {!state && !error && (
        <div className="row" style={{ fontSize: 'var(--text-small)', color: 'var(--ink-tertiary)' }}>
          <Loader2 size={13} className="spin" /> 状態を確認しています…
        </div>
      )}

      {state?.enabled && (
        <div className="alert alert-ok">
          有効です（毎日 {state.scheduleTime} ・{state.aiEnabled ? 'AI が選定' : 'AI なし（点数順）'}
          {state.nextRunAt ? ` ・ 次回 ${formatDateTime(state.nextRunAt)}` : ''}
          {state.lastRun ? ` ・ 前回 ${state.lastRun.status === 'failed' ? '失敗' : `${state.lastRun.picked ?? 0} 件`}` : ''}）
        </div>
      )}

      {state && !state.enabled && (
        <>
          {state.disabledReason ? (
            <div className="alert alert-warn">
              <code>RECOMMEND_ENABLED=true</code> ですが、設定に問題があるため無効になっています（{state.disabledReason}）。
            </div>
          ) : (
            <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-muted)' }}>
              今は無効です（初期設定）。使うには、次の1行をサーバーの <code>.env</code> に書いて再起動します。検索語とアカウント名は
              Yahoo! JAPAN に送られます。Yahoo! リアルタイム検索の非公式な API を使うため、仕様が変わると止まることがあります。
            </div>
          )}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-sm" onClick={() => onCopy('recommend-env', ENABLE_ENV)}>
              {copiedId === 'recommend-env' ? <Check size={13} /> : <Copy size={13} />} コピー
            </button>
          </div>
          <div className="brief-box">{ENABLE_ENV}</div>
        </>
      )}

      {sources && (
        <>
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', marginTop: 4 }}>
            <strong style={{ fontSize: 'var(--text-base)' }}>
              <Search size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
              検索語
            </strong>
            {state?.enabled && state.aiEnabled && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={state.running}
                onClick={() => void regenerate()}
                title="AI に検索語を作り直させて、そのままおすすめを更新します"
              >
                {state.running ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />} AI で作り直して更新
              </button>
            )}
          </div>
          <div style={{ fontSize: 'var(--text-note)', color: 'var(--ink-subtle)' }}>
            {sources.keywordsGeneratedAt
              ? `AI が ${formatDateTime(sources.keywordsGeneratedAt)} に作った語です（週に1回作り直します）。`
              : state?.aiEnabled
                ? '初回の更新で AI が作ります。'
                : 'よく使うタグから作ります。'}
            押すと使う／使わないを切り替えます。使わない語は AI にも伝え、次から提案されません。
          </div>
          <div className="rec-source-list">
            {sources.keywords.length === 0 && <span className="ai-note">（まだありません）</span>}
            {sources.keywords.map((k) => (
              <SourceChip
                key={`${k.origin}-${k.value}`}
                label={k.value}
                enabled={k.enabled}
                manual={k.origin === 'manual'}
                disabled={busy || k.id < 0}
                onToggle={() => void act(() => api.setRecommendSourceEnabled('keyword', k.value, !k.enabled))}
                onDelete={() => void act(() => api.deleteRecommendSource('keyword', k.value))}
              />
            ))}
          </div>
          <form className="row" onSubmit={add('keyword', keyword, () => setKeyword(''))}>
            <input
              className="input"
              placeholder="検索語を追加（例: MCP サーバー）"
              value={keyword}
              maxLength={40}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <button type="submit" className="btn btn-sm" disabled={busy || keyword.trim().length < 2}>
              <Plus size={13} /> 追加
            </button>
          </form>

          <strong style={{ fontSize: 'var(--text-base)', marginTop: 4 }}>
            <AtSign size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
            アカウント
          </strong>
          <div style={{ fontSize: 'var(--text-note)', color: 'var(--ink-subtle)' }}>
            保管庫に {sources.authorMinItems} 件以上ある投稿者は自動で追います（いいね数の下限なし）。押すと切り替えます。
          </div>
          <div className="rec-source-list">
            {sources.accounts.length === 0 && <span className="ai-note">（まだありません）</span>}
            {sources.accounts.map((a) => (
              <SourceChip
                key={a.handle}
                label={`@${a.handle}`}
                hint={a.savedCount > 0 ? `${a.savedCount}件` : undefined}
                enabled={a.enabled}
                manual={a.origin === 'manual'}
                disabled={busy}
                onToggle={() => void act(() => api.setRecommendSourceEnabled('account', a.handle, !a.enabled))}
                onDelete={() => void act(() => api.deleteRecommendSource('account', a.handle))}
              />
            ))}
          </div>
          <form className="row" onSubmit={add('account', account, () => setAccount(''))}>
            <input
              className="input"
              placeholder="アカウントを追加（例: @AnthropicAI）"
              value={account}
              maxLength={16}
              onChange={(e) => setAccount(e.target.value)}
            />
            <button type="submit" className="btn btn-sm" disabled={busy || !account.trim()}>
              <Plus size={13} /> 追加
            </button>
          </form>
        </>
      )}
    </div>
  );
}

interface SourceChipProps {
  label: string;
  hint?: string;
  enabled: boolean;
  manual: boolean;
  disabled: boolean;
  onToggle: () => void;
  onDelete: () => void;
}

function SourceChip({ label, hint, enabled, manual, disabled, onToggle, onDelete }: SourceChipProps) {
  return (
    <span className={`rec-source ${enabled ? 'active' : ''}`}>
      <button
        type="button"
        className="rec-source-toggle"
        disabled={disabled}
        onClick={onToggle}
        aria-pressed={enabled}
        title={enabled ? '使わないようにする' : '使うようにする'}
      >
        {label}
        {hint && <span className="rec-dim"> {hint}</span>}
        {manual && <span className="rec-dim"> ・手動</span>}
      </button>
      {manual && (
        <button type="button" className="rec-source-remove" disabled={disabled} onClick={onDelete} aria-label={`${label} を削除`} title="削除">
          <X size={11} />
        </button>
      )}
    </span>
  );
}
