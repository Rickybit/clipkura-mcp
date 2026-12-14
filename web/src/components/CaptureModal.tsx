import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Globe,
  Lightbulb,
  Link2,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import type { ItemKind, Project, ProjectItemRole } from '../../../src/types';
import { api } from '../api';
import { useGrowFrom } from '../hooks/useGrowFrom';
import { KIND_LABELS, KIND_ORDER, ROLE_LABELS, ROLE_SELECT_ORDER } from '../labels';

interface CaptureModalProps {
  /** The button it grows out of and goes back into. */
  from: Element | null;
  /** Already closed, only on its way back: it takes no more input. */
  closing: boolean;
  projects: Project[];
  onClose: () => void;
  onSaved: (itemId: number) => void;
}

export function CaptureModal({ from, closing, projects, onClose, onSaved }: CaptureModalProps) {
  const scrimRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  useGrowFrom(closing, { box: () => cardRef.current, scrim: () => scrimRef.current, origin: () => from });

  const [tab, setTab] = useState<'url' | 'idea'>('url');
  const [urlInput, setUrlInput] = useState('');
  const [allowFxTwitterFallback, setAllowFxTwitterFallback] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [fetchInfo, setFetchInfo] = useState<{
    source: string;
    duplicate?: { id: number; title: string } | null;
    linkedExisting?: Array<{ id: number; title: string }>;
    notes?: string[];
  } | null>(null);
  // rawMetadata from the last fetch; saved only while the URL field still holds the fetched URL.
  const [fetchedCapture, setFetchedCapture] = useState<{
    url: string;
    rawMetadata: Record<string, unknown>;
  } | null>(null);

  const [kind, setKind] = useState<ItemKind>('tweet');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [author, setAuthor] = useState('');
  const [sourceDate, setSourceDate] = useState('');
  const [memo, setMemo] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [projectSlug, setProjectSlug] = useState('');
  const [projectRole, setProjectRole] = useState<ProjectItemRole>('reference');

  const [createPairedIdea, setCreatePairedIdea] = useState(false);
  const [ideaTitle, setIdeaTitle] = useState('');
  const [ideaBody, setIdeaBody] = useState('');

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const isDirty = Boolean(
    urlInput.trim() ||
      title.trim() ||
      body.trim() ||
      author.trim() ||
      memo.trim() ||
      tagsText.trim() ||
      ideaTitle.trim() ||
      ideaBody.trim()
  );

  const requestClose = useCallback(() => {
    if (isDirty && !confirm('入力中の内容が破棄されます。閉じますか？')) {
      return;
    }
    onClose();
  }, [isDirty, onClose]);

  useEffect(() => {
    if (closing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closing, requestClose]);

  const handleFetch = async () => {
    if (!urlInput.trim()) return;
    setFetching(true);
    setFetchError('');
    setFetchInfo(null);
    setFetchedCapture(null);
    try {
      const res = await api.fetchUrl(urlInput.trim(), 'thread', allowFxTwitterFallback);
      const draft = res.data.suggestedDraft;
      const canonical = draft.url || (res.type === 'x_thread' ? res.data.canonicalUrl : '') || urlInput.trim();
      if (canonical) setUrlInput(canonical);
      if (res.rawMetadata) setFetchedCapture({ url: canonical.trim(), rawMetadata: res.rawMetadata });
      setKind(draft.kind);
      setTitle(draft.title || '');
      setBody(draft.body || '');
      setAuthor(draft.author || '');
      setSourceDate(draft.sourceDate || '');
      setTagsText((draft.tags || []).join(', '));
      setFetchInfo({
        source: res.type === 'x_thread' ? `X Thread (${res.data.source})` : `Web (${res.data.source})`,
        duplicate: res.existingItem ? { id: res.existingItem.id, title: res.existingItem.title } : null,
        linkedExisting: (res.existingLinkedItems || []).map((i) => ({ id: i.id, title: i.title })),
        notes: res.type === 'x_thread' ? res.data.notes : [],
      });
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : String(err));
    } finally {
      setFetching(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setSaveError('タイトルを入力してください');
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      const tags = tagsText
        .split(/[,、\n]/)
        .map((t) => t.trim())
        .filter(Boolean);
      const effectiveKind: ItemKind = tab === 'idea' ? 'idea' : kind;
      const rawMetadata =
        tab === 'url' && fetchedCapture && fetchedCapture.url === urlInput.trim() ? fetchedCapture.rawMetadata : undefined;
      if (effectiveKind === 'idea' && !tags.includes('アイデア')) {
        tags.unshift('アイデア');
      }

      const res = await api.createItem({
        kind: effectiveKind,
        title: title.trim(),
        body,
        url: tab === 'idea' ? null : urlInput.trim() || null,
        author: tab === 'idea' ? null : author.trim() || null,
        memo: memo.trim() || null,
        sourceDate: tab === 'idea' ? null : sourceDate.trim() || null,
        tags,
        rawMetadata,
        projectSlugs: projectSlug
          ? [{ slug: projectSlug, role: effectiveKind === 'idea' ? 'idea' : projectRole, note: memo.trim() || null }]
          : undefined,
        pairedIdea:
          tab === 'url' && createPairedIdea && ideaTitle.trim()
            ? {
                title: ideaTitle.trim(),
                body:
                  ideaBody.trim() ||
                  `保存した「${title.trim()}」（${urlInput.trim()}）をもとにしたアイデア。`,
                tags,
              }
            : undefined,
      });
      onSaved(res.item.id);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" ref={scrimRef} inert={closing} onClick={requestClose}>
      <div
        ref={cardRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="ナレッジを追加"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: 18 }}>ナレッジを追加</h3>
          <button
            className="btn btn-sm"
            onClick={requestClose}
            type="button"
            aria-label="閉じる"
          >
            <X size={15} />
          </button>
        </div>

        <div className="seg-group" style={{ width: 'fit-content', maxWidth: '100%', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`seg-btn ${tab === 'url' ? 'active' : ''}`}
            onClick={() => setTab('url')}
          >
            <Globe size={13} />
            URLから取得（X / GitHub / Web）
          </button>
          <button
            type="button"
            className={`seg-btn ${tab === 'idea' ? 'active' : ''}`}
            onClick={() => {
              setTab('idea');
              setKind('idea');
            }}
          >
            <Lightbulb size={13} />
            アイデアをメモ
          </button>
        </div>

        {tab === 'url' && (
          <div className="field">
            <label>URL（Xポスト / スレッド / GitHub / Hugging Face / ブログ等）</label>
            <div className="row">
              <input
                className="input"
                style={{ flex: 1, minWidth: 180 }}
                placeholder="https://x.com/... または https://github.com/..."
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleFetch();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleFetch}
                disabled={fetching || !urlInput.trim()}
              >
                {fetching ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                {fetching ? '取得中...' : '自動取得'}
              </button>
            </div>
            <label
              className="row"
              style={{ fontSize: 12.5, color: 'var(--ink-subtle)', cursor: 'pointer', gap: 6, marginTop: 4 }}
            >
              <input
                type="checkbox"
                checked={allowFxTwitterFallback}
                onChange={(e) => setAllowFxTwitterFallback(e.target.checked)}
              />
              取得失敗時に fxtwitter フォールバックを許可
            </label>
          </div>
        )}

        {fetchError && <div className="alert alert-err">取得エラー: {fetchError}</div>}

        {fetchInfo && (
          <div className={`alert ${fetchInfo.duplicate ? 'alert-warn' : 'alert-ok'}`}>
            <div>取得元: {fetchInfo.source}</div>
            {fetchInfo.duplicate && (
              <div className="row" style={{ marginTop: 4, fontWeight: 600, gap: 6 }}>
                <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                <span>
                  このURLは既に #{fetchInfo.duplicate.id}「{fetchInfo.duplicate.title}」として保存済みです。
                </span>
              </div>
            )}
            {fetchInfo.linkedExisting && fetchInfo.linkedExisting.length > 0 && (
              <div className="row" style={{ marginTop: 4, gap: 6 }}>
                <Link2 size={14} style={{ flexShrink: 0 }} />
                <span>
                  関連URLが保管庫にあります:{' '}
                  {fetchInfo.linkedExisting.map((l) => `#${l.id} ${l.title}`).join(' / ')}
                </span>
              </div>
            )}
            {fetchInfo.notes && fetchInfo.notes.length > 0 && (
              <div style={{ marginTop: 4, fontSize: 12 }}>注意: {fetchInfo.notes.join(' ')}</div>
            )}
          </div>
        )}

        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {tab === 'url' && (
            <div className="row">
              <div className="field field-fixed" style={{ width: 150 }}>
                <label>種別</label>
                <select
                  className="select-input"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as ItemKind)}
                >
                  {KIND_ORDER.map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ flex: 1, minWidth: 160 }}>
                <label>著者 / @ハンドル</label>
                <input
                  className="input"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  placeholder="@handle またはサイト名"
                />
              </div>
              <div className="field field-fixed" style={{ width: 150 }}>
                <label>元の日付</label>
                <input
                  className="input"
                  value={sourceDate}
                  onChange={(e) => setSourceDate(e.target.value)}
                  placeholder="YYYY-MM-DD"
                />
              </div>
            </div>
          )}

          <div className="field">
            <label>タイトル *</label>
            <input
              className="input"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tab === 'idea' ? '例：自作キーボードにレイヤー表示のLEDを付ける' : '分かりやすいタイトル'}
            />
          </div>

          <div className="field">
            <label>本文・要約・技術メモ</label>
            <textarea
              className="textarea"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="要点、スペック、URL、気づきなど"
            />
          </div>

          <div className="row">
            <div className="field" style={{ flex: 1, minWidth: 180 }}>
              <label>一言メモ（用途・アクション）</label>
              <input
                className="input"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="例：自作キーボードの参考に / 家庭菜園で使う / 後でやる"
              />
            </div>
            <div className="field" style={{ flex: 1, minWidth: 180 }}>
              <label>タグ（カンマ区切り）</label>
              <input
                className="input"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="自作キーボード, ローカルLLM, 献立"
              />
            </div>
          </div>

          <div className="row">
            <div className="field" style={{ flex: 1, minWidth: 180 }}>
              <label>プロジェクトへ紐付け（任意）</label>
              <select
                className="select-input"
                value={projectSlug}
                onChange={(e) => setProjectSlug(e.target.value)}
              >
                <option value="">指定なし</option>
                {projects.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name} ({p.slug})
                  </option>
                ))}
              </select>
            </div>
            {projectSlug && tab === 'url' && (
              <div className="field field-fixed" style={{ width: 180 }}>
                <label>プロジェクト内の役割</label>
                <select
                  className="select-input"
                  value={projectRole}
                  onChange={(e) => setProjectRole(e.target.value as ProjectItemRole)}
                >
                  {ROLE_SELECT_ORDER.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {tab === 'url' && (
            <div className="sub-panel">
              <label className="row" style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={createPairedIdea}
                  onChange={(e) => {
                    setCreatePairedIdea(e.target.checked);
                    if (e.target.checked && !ideaTitle && memo) {
                      setIdeaTitle(`${memo}`);
                    }
                  }}
                />
                この情報から「アイデア」アイテムも同時作成して紐付ける
              </label>
              {createPairedIdea && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <input
                    className="input"
                    placeholder="アイデアのタイトル（例：〇〇を家庭菜園ログで使ってみる）"
                    value={ideaTitle}
                    onChange={(e) => setIdeaTitle(e.target.value)}
                  />
                  <textarea
                    className="textarea"
                    style={{ minHeight: 70 }}
                    placeholder="どう活かすか（空欄なら元URLへの参照文を自動入力）"
                    value={ideaBody}
                    onChange={(e) => setIdeaBody(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}

          {saveError && <div className="alert alert-err">{saveError}</div>}

          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
            <button type="button" className="btn" onClick={requestClose}>
              キャンセル
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? '保存中...' : '保管庫へ保存'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
