import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Pencil, RefreshCw, Save, Sparkles, Trash2 } from 'lucide-react';
import { api, type ItemImageDescriptionState } from '../api';

const POLL_MS = 4000;

interface ImageDescriptionPanelProps {
  itemId: number;
  /** Tells the drawer about text that is not saved yet, so that it asks before closing. */
  onDirtyChange: (dirty: boolean) => void;
}

/**
 * What the AI wrote about the item's images, for searching: read, rewrite, make again or delete. Hidden when the
 * server does not describe images and there is no text from before.
 */
export function ImageDescriptionPanel({ itemId, onDirtyChange }: ImageDescriptionPanelProps) {
  const [data, setData] = useState<ItemImageDescriptionState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  /** The text being edited; null when not editing. */
  const [draft, setDraft] = useState<string | null>(null);
  const seqRef = useRef(0);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++seqRef.current;
      try {
        const next = await api.getImageDescription(itemId, signal);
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
    setData(null);
    setError('');
    setOpen(false);
    setDraft(null);
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const description = data?.description ?? null;
  const status = description?.status ?? null;
  const text = description?.text ?? '';
  const inProgress = Boolean(data?.enabled) && (status === 'pending' || status === 'running');

  useEffect(() => {
    if (!inProgress) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [inProgress, load]);

  const dirty = draft !== null && draft.trim() !== text;
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const run = async (what: string, action: () => Promise<ItemImageDescriptionState>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    // An answer to an earlier poll must not overwrite this one.
    seqRef.current += 1;
    try {
      setData(await action());
      setDraft(null);
    } catch (err) {
      setError(`${what}に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const make = () => {
    if (description?.edited && !confirm('自分で書き直した説明を、AI が作り直したものに置き換えますか？')) return;
    void run('作成', () => api.requestImageDescription(itemId));
  };

  const remove = () => {
    if (!confirm('画像の説明を削除しますか？「作成」を押すまで、このアイテムの画像に説明は付きません。')) return;
    void run('削除', () => api.deleteImageDescription(itemId));
  };

  if (!data || (!data.enabled && !text)) return null;

  // The first line says what the images show; the rest is there for searching.
  const lead = text.split('\n')[0];

  return (
    <div className="image-description">
      <div className="row-wrap image-description-head">
        <h4>
          {!description?.edited && <Sparkles size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />}
          画像の説明{description?.edited ? '（自分で編集）' : ''}
        </h4>
        {draft === null && !inProgress && (
          <div className="row" style={{ gap: 6 }}>
            {text && (
              <button
                type="button"
                className="btn btn-sm btn-icon"
                disabled={busy}
                onClick={() => setDraft(text)}
                title="説明を編集"
                aria-label="画像の説明を編集"
              >
                <Pencil size={13} />
              </button>
            )}
            {text && (
              <button
                type="button"
                className="btn btn-sm btn-icon"
                disabled={busy}
                onClick={remove}
                title="説明を削除"
                aria-label="画像の説明を削除"
              >
                <Trash2 size={13} />
              </button>
            )}
            {data.enabled && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={make}
                title="画像を AI に送って、検索用の説明を作ります"
              >
                {busy ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
                {text ? '作り直す' : '作成'}
              </button>
            )}
          </div>
        )}
      </div>

      {error && <div className="alert alert-err">{error}</div>}

      {draft !== null ? (
        <>
          <textarea
            className="textarea"
            style={{ minHeight: 200 }}
            aria-label="画像の説明"
            maxLength={8000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setDraft(null)}>
              キャンセル
            </button>
            <button
              type="button"
              className="btn btn-sm btn-save"
              disabled={busy || !dirty || !draft.trim()}
              onClick={() => void run('保存', () => api.saveImageDescription(itemId, draft.trim()))}
            >
              {busy ? <Loader2 size={13} className="spin" /> : <Save size={13} />} 保存
            </button>
          </div>
        </>
      ) : text ? (
        <div className={description?.edited ? 'ai-summary is-own' : 'ai-summary'}>
          {open ? text : lead}
          {lead !== text && (
            <button type="button" className="image-description-more" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? '短く表示' : 'すべて表示'}
            </button>
          )}
        </div>
      ) : null}

      {inProgress && (
        <div className="ai-note row">
          <Loader2 size={13} className="spin" />
          {text ? '説明を作り直しています…' : 'AI が画像の説明を作っています…'}
        </div>
      )}
      {inProgress && description?.error && (
        <div className="alert alert-warn">前回は失敗しました（{description.error}）。自動で再試行します。</div>
      )}
      {status === 'failed' && (
        <div className="alert alert-err">説明を作れませんでした: {description?.error || '不明なエラー'}</div>
      )}
      {!text && status === null && <div className="ai-note">まだ説明はありません。「作成」を押して説明を付けると、画像の中身も検索できます。</div>}
      {!text && status === 'done' && <div className="ai-note">AI が読める画像（JPEG・PNG・WebP）がありません。</div>}
      {status === 'excluded' && <div className="ai-note">説明は削除しました。「作成」を押すまで、自動では付けません。</div>}
    </div>
  );
}
