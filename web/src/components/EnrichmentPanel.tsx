import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, FolderPlus, Loader2, RefreshCw, Sparkles, Tag, X } from 'lucide-react';
import type { EnrichmentSuggestion, ItemEnrichment, VaultItemDetail } from '../../../src/types';
import { api } from '../api';
import { ROLE_LABELS } from '../labels';

const POLL_MS = 4000;

interface EnrichmentPanelProps {
  itemId: number;
  /** Changes when the item was saved, so a re-queued summary is picked up. */
  itemUpdatedAt: string;
  /** Suggestions cannot be applied while the item is being edited (the edit would overwrite them). */
  disabled: boolean;
  onItemUpdated: (item: VaultItemDetail) => void;
}

/**
 * AI summary and the project/tag suggestions for one item. Hidden entirely
 * when the server has enrichment off and the item never had any.
 */
export function EnrichmentPanel({ itemId, itemUpdatedAt, disabled, onItemUpdated }: EnrichmentPanelProps) {
  const [data, setData] = useState<ItemEnrichment | null>(null);
  const [busyId, setBusyId] = useState<number | 'rerun' | null>(null);
  const [error, setError] = useState('');
  const seqRef = useRef(0);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++seqRef.current;
      try {
        const next = await api.getEnrichment(itemId, signal);
        if (seq === seqRef.current) setData(next);
      } catch (err) {
        if (signal?.aborted || seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [itemId]
  );

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void load(controller.signal);
    return () => controller.abort();
  }, [load, itemUpdatedAt]);

  const inProgress = data?.status === 'pending' || data?.status === 'running';
  const willProgress = inProgress && Boolean(data?.enabled);
  useEffect(() => {
    if (!willProgress) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [willProgress, load]);

  const decide = async (s: EnrichmentSuggestion, decision: 'accept' | 'dismiss') => {
    if (busyId !== null) return;
    setBusyId(s.id);
    setError('');
    try {
      const res = await api.decideSuggestion(itemId, s.id, decision);
      setData(res.enrichment);
      if (decision === 'accept' && res.item) onItemUpdated(res.item);
    } catch (err) {
      setError(`${decision === 'accept' ? '適用' : '却下'}に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
      void load();
    } finally {
      setBusyId(null);
    }
  };

  const rerun = async () => {
    if (busyId !== null) return;
    setBusyId('rerun');
    setError('');
    try {
      setData(await api.requestEnrichment(itemId));
    } catch (err) {
      setError(`再実行に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  if (!data || (!data.enabled && data.status === null)) return null;

  const retrying = data.status === 'pending' && data.error;

  return (
    <div className="detail-section">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h4>
          <Sparkles size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
          AI 要約
          {data.model && <span className="ai-model mono">{data.model}</span>}
        </h4>
        {data.enabled && !inProgress && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busyId !== null}
            onClick={() => void rerun()}
            title="この内容で要約と提案を作り直す"
          >
            {busyId === 'rerun' ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            {data.status === null ? '作成' : '作り直す'}
          </button>
        )}
      </div>

      {error && <div className="alert alert-err">{error}</div>}

      {data.summary ? (
        <div className="ai-summary">{data.summary}</div>
      ) : data.status === null ? (
        <div className="ai-note">まだ要約はありません。</div>
      ) : null}

      {willProgress && (
        <div className="ai-note row">
          <Loader2 size={13} className="spin" />
          {data.summary ? '新しい内容で作り直しています…' : 'AI が要約と提案を作っています…'}
        </div>
      )}
      {retrying && <div className="alert alert-warn">前回は失敗しました（{data.error}）。自動で再試行します。</div>}
      {data.status === 'failed' && (
        <div className="alert alert-err">
          要約を作れませんでした: {data.error || '不明なエラー'}
          {!data.enabled && '（このサーバーでは AI 要約が無効です）'}
        </div>
      )}
      {inProgress && !data.enabled && (
        <div className="ai-note">このサーバーでは AI 要約が無効のため、処理されません。</div>
      )}

      {data.suggestions.length > 0 && (
        <div className="ai-suggestions">
          <div className="ai-note">AI の提案（承認するまで反映されません）</div>
          {data.suggestions.map((s) => (
            <div key={s.id} className="ai-suggestion">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="row" style={{ gap: 6 }}>
                  {s.kind === 'project' ? <FolderPlus size={13} /> : <Tag size={13} />}
                  <span style={{ fontWeight: 550 }}>
                    {s.kind === 'project'
                      ? `${s.project?.name ?? '?'} に追加 · ${s.role ? ROLE_LABELS[s.role] : ROLE_LABELS.reference}`
                      : `#${s.tag}`}
                  </span>
                </div>
                {s.reason && <div className="ai-reason">{s.reason}</div>}
              </div>
              <div className="row" style={{ flexShrink: 0 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={disabled || busyId !== null}
                  onClick={() => void decide(s, 'accept')}
                  title={disabled ? '編集中は適用できません' : '提案を適用する'}
                  aria-label={s.kind === 'project' ? `${s.project?.name} に追加` : `タグ ${s.tag} を追加`}
                >
                  {busyId === s.id ? <Loader2 size={13} className="spin" /> : <Check size={13} />} 承認
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  disabled={busyId !== null}
                  onClick={() => void decide(s, 'dismiss')}
                  title="却下（同じ提案は今後出しません）"
                  aria-label="提案を却下"
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
