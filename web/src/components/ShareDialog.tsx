import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Eye, Link2, Loader2, Share2, X } from 'lucide-react';
import type { ShareLink } from '../../../src/types';
import { api, type ShareSourceInput } from '../api';
import { useGlidingHeight } from '../hooks/useGlidingHeight';
import { useGrowFrom } from '../hooks/useGrowFrom';
import { useScrollLock } from '../hooks/useScrollLock';
import { reducedMotion } from '../motion';
import { copyToClipboard, formatDateTime } from '../utils';

const LINK_DAYS = [1, 3, 7, 30] as const;

/** The dialog's opening: which items go on the page, and for a search, in what order and with which filters. */
function whatIsShared(source: ShareSourceInput, label: string): string {
  const page = '読むだけのページ（HTML ファイル1つ）にまとめます。';
  if (source.type !== 'search') return `「${label}」のアイテムを、${page}`;
  const narrowed = Boolean(source.tags?.length || source.kind || source.status || source.projectSlug || source.hasMemo);
  const how = source.mode === 'semantic' ? 'AI 検索' : 'キーワード検索';
  const order = source.mode === 'semantic' ? '意味の近い順' : '登録が新しい順';
  return `「${source.query}」の${how}で見つかったアイテムを、${order}に並べて、${page}${narrowed ? 'いまの絞り込みも使います。' : ''}`;
}

/** An open share dialog: what it shares, and the button it grows out of. Kept as it was when the button was pressed. */
export interface ShareRequest {
  id: number;
  source: ShareSourceInput;
  /** Project name, the tags, or the search words, as shown to the user. */
  label: string;
  from: Element | null;
}

interface ShareDialogProps {
  source: ShareSourceInput;
  /** Project name, the tags, or the search words, as shown to the user. */
  label: string;
  /** The button it grows out of and goes back into. */
  from: Element | null;
  /** Already closed, only on its way back: it takes no more input. */
  closing: boolean;
  onClose: () => void;
}

/**
 * Builds a read-only page from a project, some tags or a search: as a file to hand over,
 * or, when the server has GitHub Pages set up, as an encrypted time-limited link.
 */
export function ShareDialog({ source, label, from, closing, onClose }: ShareDialogProps) {
  const scrimRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const linkRef = useRef<HTMLDivElement>(null);
  useGrowFrom(closing, { box: () => cardRef.current, scrim: () => scrimRef.current, origin: () => from });
  useScrollLock(!closing);

  const [includeIdeaBody, setIncludeIdeaBody] = useState(true);
  const [includeImportedBody, setIncludeImportedBody] = useState(false);
  const [includeMemo, setIncludeMemo] = useState(false);
  const [title, setTitle] = useState(label);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'preview' | 'download' | null>(null);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ html: string; itemCount: number } | null>(null);
  const [linksEnabled, setLinksEnabled] = useState<boolean | null>(null);
  const [days, setDays] = useState<(typeof LINK_DAYS)[number]>(7);
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState<ShareLink | null>(null);
  const [copied, setCopied] = useState(false);

  // What comes and goes inside (the link settings once known, an error, the preview, a new link) grows or folds the dialog.
  const { settled } = useGlidingHeight(cardRef, [linksEnabled, error, preview !== null, published?.id].join('|'), closing);
  /** Once the dialog has its new height, what just came is brought into sight, also when it lies below the fold. */
  const bringIntoSight = (el: HTMLElement | null) =>
    void settled().then(() => el?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }));
  // Only when a preview or a link came, not on every render.
  useEffect(() => {
    if (preview) bringIntoSight(previewRef.current);
  }, [preview]);
  useEffect(() => {
    if (published) bringIntoSight(linkRef.current);
  }, [published]);

  useEffect(() => {
    const controller = new AbortController();
    api
      .listShares(controller.signal)
      .then((state) => setLinksEnabled(state.enabled))
      .catch(() => {
        if (!controller.signal.aborted) setLinksEnabled(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (closing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closing, onClose]);

  // Options changed: the preview no longer matches.
  useEffect(() => setPreview(null), [includeIdeaBody, includeImportedBody, includeMemo, title, note]);

  const currentOptions = () => ({
    includeIdeaBody,
    includeImportedBody,
    includeMemo,
    title: title.trim() || undefined,
    note: note.trim() || undefined,
  });

  const publish = async () => {
    if (publishing || busy) return;
    setPublishing(true);
    setError('');
    try {
      const res = await api.createShare(source, currentOptions(), days);
      setPublished(res.share);
      setCopied(false);
    } catch (err) {
      setError(`リンクを作れませんでした: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPublishing(false);
    }
  };

  const copyLink = async () => {
    if (!published?.link) return;
    if (await copyToClipboard(published.link)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } else {
      setError('コピーできませんでした。リンクを選んで手動でコピーしてください。');
    }
  };

  const render = async (mode: 'preview' | 'download') => {
    if (busy) return;
    setBusy(mode);
    setError('');
    try {
      const res = await api.renderShare(source, currentOptions());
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
    <div className="modal-backdrop" ref={scrimRef} inert={closing} onClick={onClose}>
      <div
        ref={cardRef}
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

        <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)', lineHeight: 1.6 }}>
          {whatIsShared(source, label)}タイトル・元のリンク・AI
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

        <div className="share-link-box">
          <div className="row" style={{ gap: 6, fontWeight: 600, fontSize: 'var(--text-base)' }}>
            <Link2 size={14} /> 期限付きのリンクで共有（GitHub Pages）
          </div>
          {linksEnabled === null ? null : linksEnabled ? (
            <>
              <div style={{ fontSize: 'var(--text-note)', color: 'var(--ink-subtle)', lineHeight: 1.6 }}>
                ページは暗号化して置かれ、読むための鍵はリンクの <code>#</code> から後ろにだけ入ります。期限が来ると自動で消えます。リンクを受け取った人は誰でも読めるので、渡す相手に気をつけてください。
              </div>
              <div className="row-wrap">
                <select
                  className="input"
                  style={{ width: 'auto' }}
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value) as (typeof LINK_DAYS)[number])}
                  aria-label="公開する期間"
                >
                  {LINK_DAYS.map((d) => (
                    <option key={d} value={d}>
                      {d} 日間
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={publishing || busy !== null}
                  onClick={() => void publish()}
                >
                  {publishing ? <Loader2 size={14} className="spin" /> : <Link2 size={14} />} リンクを作る
                </button>
              </div>
              {published?.link && (
                <div ref={linkRef} className="alert alert-ok" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div>
                    リンクを作りました（{published.itemCount} 件、{formatDateTime(published.expiresAt)} まで）。GitHub Pages
                    に反映されて開けるようになるまで、1〜2分かかります。
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <input
                      className="input mono"
                      readOnly
                      value={published.link}
                      onFocus={(e) => e.currentTarget.select()}
                      aria-label="共有リンク"
                    />
                    <button type="button" className="btn btn-sm" onClick={() => void copyLink()}>
                      {copied ? <Check size={13} /> : <Copy size={13} />} コピー
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div style={{ fontSize: 'var(--text-note)', color: 'var(--ink-subtle)' }}>
              使うには GitHub Pages の設定が必要です。「MCP・設定」の「5. 共有リンク」に手順があります。
            </div>
          )}
        </div>

        {preview && (
          <div ref={previewRef} className="share-preview">
            <div style={{ fontSize: 'var(--text-note)', color: 'var(--ink-subtle)' }}>プレビュー（{preview.itemCount} 件）</div>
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
