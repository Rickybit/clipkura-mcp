import { useEffect, useState } from 'react';
import { Download, Eye, Loader2, Share2, X } from 'lucide-react';
import { api, type ShareSourceInput } from '../api';

interface ShareDialogProps {
  source: ShareSourceInput;
  /** Project name, or the tags, as shown to the user. */
  label: string;
  onClose: () => void;
}

/**
 * Builds a read-only page from a project or some tags. The page is made on the
 * server and handed back here; nothing is uploaded anywhere.
 */
export function ShareDialog({ source, label, onClose }: ShareDialogProps) {
  const [includeIdeaBody, setIncludeIdeaBody] = useState(true);
  const [includeImportedBody, setIncludeImportedBody] = useState(false);
  const [includeMemo, setIncludeMemo] = useState(false);
  const [title, setTitle] = useState(label);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'preview' | 'download' | null>(null);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ html: string; itemCount: number } | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Options changed: the preview no longer matches.
  useEffect(() => setPreview(null), [includeIdeaBody, includeImportedBody, includeMemo, title, note]);

  const render = async (mode: 'preview' | 'download') => {
    if (busy) return;
    setBusy(mode);
    setError('');
    try {
      const res = await api.renderShare(source, {
        includeIdeaBody,
        includeImportedBody,
        includeMemo,
        title: title.trim() || undefined,
        note: note.trim() || undefined,
      });
      if (mode === 'preview') {
        setPreview({ html: res.html, itemCount: res.itemCount });
      } else {
        const url = URL.createObjectURL(new Blob([res.html], { type: 'text/html;charset=utf-8' }));
        try {
          const a = document.createElement('a');
          a.href = url;
          a.download = res.filename;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
        } finally {
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card share-card"
        role="dialog"
        aria-modal="true"
        aria-label="共有ページを作る"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: 18 }}>
            <Share2 size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
            共有ページを作る
          </h3>
          <button className="btn btn-sm" onClick={onClose} type="button" aria-label="閉じる">
            <X size={15} />
          </button>
        </div>

        <div style={{ fontSize: 13, color: 'var(--ink-subtle)', lineHeight: 1.6 }}>
          「{label}」のアイテムを、読むだけのページ（HTML ファイル1つ）にまとめます。タイトル・元のリンク・AI
          要約・タグが入ります。ファイルはメールやチャットでそのまま相手に渡せます。
        </div>

        <div className="field">
          <label htmlFor="share-title">タイトル</label>
          <input id="share-title" className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="share-note">ひとこと（任意・ページの最初に載ります）</label>
          <textarea
            id="share-note"
            className="input"
            rows={2}
            maxLength={2000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="例: キーボード自作で参考になった記事をまとめました"
          />
        </div>

        <div className="share-options">
          <label className="row">
            <input type="checkbox" checked={includeIdeaBody} onChange={(e) => setIncludeIdeaBody(e.target.checked)} />
            自分のアイデアの本文を載せる
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={includeImportedBody}
              onChange={(e) => setIncludeImportedBody(e.target.checked)}
            />
            取り込んだ記事・ポストの本文も載せる（他人の文章なので、初期設定では載せません）
          </label>
          <label className="row">
            <input type="checkbox" checked={includeMemo} onChange={(e) => setIncludeMemo(e.target.checked)} />
            自分のメモも載せる
          </label>
        </div>

        {error && <div className="alert alert-err">{error}</div>}

        <div className="row-wrap">
          <button type="button" className="btn" disabled={busy !== null} onClick={() => void render('preview')}>
            {busy === 'preview' ? <Loader2 size={14} className="spin" /> : <Eye size={14} />} プレビュー
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null}
            onClick={() => void render('download')}
          >
            {busy === 'download' ? <Loader2 size={14} className="spin" /> : <Download size={14} />} HTML ファイルを保存
          </button>
        </div>

        {preview && (
          <div className="share-preview">
            <div style={{ fontSize: 12.5, color: 'var(--ink-subtle)' }}>プレビュー（{preview.itemCount} 件）</div>
            {/* No scripts in the page; links may open in a new tab. */}
            <iframe
              title="共有ページのプレビュー"
              srcDoc={preview.html}
              sandbox="allow-popups allow-popups-to-escape-sandbox"
            />
          </div>
        )}
      </div>
    </div>
  );
}
