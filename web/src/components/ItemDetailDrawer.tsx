import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Edit3,
  ExternalLink,
  FolderPlus,
  Link2,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ItemStatus,
  LinkRelation,
  Project,
  ProjectAssignmentSummary,
  ProjectItemRole,
  VaultItemDetail,
} from '../../../src/types';
import { api } from '../api';
import {
  ITEM_STATUS_ORDER,
  RELATION_LABELS,
  RELATION_SELECT_ORDER,
  ROLE_LABELS,
  ROLE_SELECT_ORDER,
} from '../labels';
import { splitProjects } from '../projectLists';
import { useScrollLock } from '../hooks/useScrollLock';
import { kindLabel, onActivateKeyDown, safeExternalHref, titleWithoutAuthor } from '../utils';
import { EnrichmentPanel } from './EnrichmentPanel';
import { ItemImagesPanel } from './ItemImagesPanel';

interface ItemDetailDrawerProps {
  itemId: number;
  projects: Project[];
  isTopLayer?: boolean;
  /** Already closed, only sliding out: it takes no more input. */
  closing?: boolean;
  onClose: () => void;
  onSelectItem: (id: number) => void;
  onChanged: () => void;
}

export function ItemDetailDrawer({
  itemId,
  projects,
  isTopLayer = true,
  closing = false,
  onClose,
  onSelectItem,
  onChanged,
}: ItemDetailDrawerProps) {
  useScrollLock(!closing);
  const [item, setItem] = useState<VaultItemDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);

  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [memo, setMemo] = useState('');
  const [status, setStatus] = useState<ItemStatus>('reference');
  const [tagsText, setTagsText] = useState('');

  const [assignSlug, setAssignSlug] = useState('');
  const [assignRole, setAssignRole] = useState<ProjectItemRole>('reference');

  const [linkTargetInput, setLinkTargetInput] = useState('');
  const [linkRelation, setLinkRelation] = useState<LinkRelation>('related');

  const loadSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const itemDirty = Boolean(
    editing &&
      item &&
      (title !== item.title ||
        body !== item.body ||
        memo !== (item.memo || '') ||
        status !== item.status ||
        tagsText !== item.tags.join(', '))
  );
  const [imageTextDirty, setImageTextDirty] = useState(false);
  const isDirty = itemDirty || imageTextDirty;

  const requestClose = useCallback(() => {
    if (isDirty && !confirm('未保存の編集内容があります。破棄して閉じますか？')) {
      return;
    }
    onClose();
  }, [isDirty, onClose]);

  const requestSelectItem = useCallback(
    (nextId: number) => {
      if (isDirty && !confirm('未保存の編集内容があります。破棄して別アイテムを開きますか？')) {
        return;
      }
      onSelectItem(nextId);
    },
    [isDirty, onSelectItem]
  );

  useEffect(() => {
    if (!isTopLayer || closing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isTopLayer, closing, requestClose]);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError('');
    try {
      const detail = await api.getItem(itemId, controller.signal);
      if (seq !== loadSeqRef.current) return;
      setItem(detail);
      setTitle(detail.title);
      setBody(detail.body);
      setMemo(detail.memo || '');
      setStatus(detail.status);
      setTagsText(detail.tags.join(', '));
    } catch (err) {
      if (controller.signal.aborted || seq !== loadSeqRef.current) return;
      setItem(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [itemId]);

  useEffect(() => {
    setEditing(false);
    setLinkTargetInput('');
    void load();
    return () => {
      abortRef.current?.abort();
    };
  }, [load]);

  const handleCancelEdit = () => {
    if (item) {
      setTitle(item.title);
      setBody(item.body);
      setMemo(item.memo || '');
      setStatus(item.status);
      setTagsText(item.tags.join(', '));
    }
    setEditing(false);
    setError('');
  };

  const handleSaveEdit = async () => {
    if (!item || busy) return;
    if (!title.trim()) {
      setError('タイトルを入力してください。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const tags = tagsText
        .split(/[,、\n]/)
        .map((t) => t.trim())
        .filter(Boolean);
      const updated = await api.updateItem(item.id, {
        title: title.trim(),
        body,
        memo: memo || null,
        status,
        tags,
      });
      setItem(updated);
      setTitle(updated.title);
      setBody(updated.body);
      setMemo(updated.memo || '');
      setStatus(updated.status);
      setTagsText(updated.tags.join(', '));
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(`保存に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  /** The AI changed the item (tags it added, or an accepted or undone suggestion). */
  const applyUpdatedItem = (updated: VaultItemDetail) => {
    const before = item?.tags ?? [];
    setItem(updated);
    if (!editing) {
      setTitle(updated.title);
      setBody(updated.body);
      setMemo(updated.memo || '');
      setStatus(updated.status);
      setTagsText(updated.tags.join(', '));
    } else {
      // Tags the AI added while the form is open go into the form too, so saving keeps them.
      const known = new Set(before.map((t) => t.toLowerCase()));
      const added = updated.tags.filter((t) => !known.has(t.toLowerCase()));
      if (added.length > 0) {
        setTagsText((text) => {
          const inForm = new Set(text.split(/[,、\n]/).map((t) => t.trim().toLowerCase()).filter(Boolean));
          const missing = added.filter((t) => !inForm.has(t.toLowerCase()));
          if (missing.length === 0) return text;
          return text.trim() ? `${text.trim().replace(/[,、]\s*$/, '')}, ${missing.join(', ')}` : missing.join(', ');
        });
      }
    }
    onChanged();
  };

  const handleDelete = async () => {
    if (!item || busy) return;
    if (!confirm(`#${item.id}「${item.title}」を削除しますか？`)) return;
    setBusy(true);
    setError('');
    try {
      await api.deleteItem(item.id);
      onChanged();
      onClose();
    } catch (err) {
      setError(`削除に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleAssignProject = async () => {
    if (!item || !assignSlug || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.assignItemToProject(assignSlug, item.id, assignRole);
      setAssignSlug('');
      await load();
      onChanged();
    } catch (err) {
      setError(`プロジェクト紐付けに失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveProject = async (slug: string) => {
    if (!item || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.removeItemFromProject(slug, item.id);
      await load();
      onChanged();
    } catch (err) {
      setError(`プロジェクト解除に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const projectChoices = splitProjects(projects);
  const myItemProjects = item?.projects.filter((p) => p.origin !== 'ai') ?? [];
  const aiItemProjects = item?.projects.filter((p) => p.origin === 'ai') ?? [];

  const projectBadge = (p: ProjectAssignmentSummary) => (
    <span key={p.slug} className="proj-badge row" style={{ gap: 5, padding: '4px 9px' }}>
      {p.origin === 'ai' && <Sparkles size={11} aria-hidden="true" />}
      {p.name} · {ROLE_LABELS[p.role] || p.role}
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleRemoveProject(p.slug)}
        style={{
          border: 'none',
          background: 'transparent',
          cursor: 'pointer',
          padding: 0,
          display: 'inline-flex',
          color: 'inherit',
        }}
        title="解除"
        aria-label={`プロジェクト ${p.name} から解除`}
      >
        <X size={12} />
      </button>
    </span>
  );

  const handleAddLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item || busy) return;
    const raw = linkTargetInput.replace(/^#/, '').trim();
    const targetId = Number.parseInt(raw, 10);
    if (!Number.isFinite(targetId) || targetId <= 0 || String(targetId) !== raw) {
      setError('リンク先のアイテムIDを正の整数で入力してください（例: 42）。');
      return;
    }
    if (targetId === item.id) {
      setError('自分自身へのリンクは追加できません。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.linkItems(item.id, targetId, linkRelation);
      setLinkTargetInput('');
      await load();
      onChanged();
    } catch (err) {
      setError(`リンク追加に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleUnlink = async (otherId: number) => {
    if (!item || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.unlinkItems(item.id, otherId);
      await load();
      onChanged();
    } catch (err) {
      setError(`リンク解除に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const safeHref = item ? safeExternalHref(item.url) : null;

  return (
    <div className={`drawer-backdrop ${closing ? 'is-closing' : ''}`} inert={closing} onClick={requestClose}>
      <div
        className="drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label={item ? `アイテム #${item.id}: ${item.title}` : 'アイテム詳細'}
        onClick={(e) => e.stopPropagation()}
      >
        {loading ? (
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div style={{ padding: 12, color: 'var(--ink-subtle)' }}>読み込み中...</div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={requestClose}
              aria-label="閉じる"
            >
              <X size={14} />
            </button>
          </div>
        ) : !item ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>読み込みエラー</h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={requestClose}
                aria-label="閉じる"
              >
                <X size={14} />
              </button>
            </div>
            <div className="alert alert-err">
              {error || 'アイテムの取得に失敗しました。'}
            </div>
            <div>
              <button type="button" className="btn btn-sm" onClick={() => void load()}>
                再試行
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="drawer-header">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                <div className="row-wrap">
                  <span className={`kind-badge kind-${item.kind}`}>
                    <span className="kind-dot" />
                    {kindLabel(item.kind)}
                  </span>
                  <span className="mono" style={{ color: 'var(--ink-tertiary)' }}>#{item.id}</span>
                  <span className="mini-tag mono">{item.status}</span>
                  {item.author && (
                    <span style={{ fontSize: 'var(--text-note)', fontWeight: 500, color: 'var(--ink-muted)' }}>
                      {item.author}
                    </span>
                  )}
                  {item.sourceDate && (
                    <span className="mono" style={{ color: 'var(--ink-tertiary)' }}>{item.sourceDate}</span>
                  )}
                </div>
                {!editing && (
                  <h2 style={{ margin: 0, fontSize: 'var(--text-display)', letterSpacing: '-0.02em', lineHeight: 1.4 }}>
                    {titleWithoutAuthor(item)}
                  </h2>
                )}
              </div>

              <div className="row" style={{ flexShrink: 0 }}>
                {!editing ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy || imageTextDirty}
                    title={imageTextDirty ? '先に画像の説明を保存してください' : undefined}
                    onClick={() => setEditing(true)}
                  >
                    <Edit3 size={13} /> 編集
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={handleCancelEdit}
                    >
                      キャンセル
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busy}
                      onClick={() => void handleSaveEdit()}
                    >
                      <Save size={13} /> 保存
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={busy}
                  onClick={() => void handleDelete()}
                  title="削除"
                  aria-label="アイテムを削除"
                >
                  <Trash2 size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={requestClose}
                  aria-label="閉じる"
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            {error && <div className="alert alert-err">{error}</div>}

            {item.url &&
              (safeHref ? (
                <a
                  href={safeHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="row"
                  style={{ fontSize: 'var(--text-small)', wordBreak: 'break-all' }}
                >
                  <ExternalLink size={14} style={{ flexShrink: 0 }} />
                  <span>{item.url}</span>
                </a>
              ) : (
                <div
                  className="row"
                  style={{ fontSize: 'var(--text-small)', wordBreak: 'break-all', color: 'var(--warn-fg)' }}
                  title="http/https 以外のURLのためリンクを無効化しています"
                >
                  <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                  <span>{item.url}</span>
                </div>
              ))}

            {editing ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="field">
                  <label>タイトル</label>
                  <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
                </div>
                <div className="row">
                  <div className="field" style={{ flex: 1 }}>
                    <label>一言メモ</label>
                    <input className="input" value={memo} onChange={(e) => setMemo(e.target.value)} />
                  </div>
                  <div className="field field-fixed" style={{ width: 150 }}>
                    <label>ステータス</label>
                    <select
                      className="select-input"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as ItemStatus)}
                    >
                      {ITEM_STATUS_ORDER.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="field">
                  <label>タグ（カンマ区切り）</label>
                  <input className="input" value={tagsText} onChange={(e) => setTagsText(e.target.value)} />
                </div>
                <div className="field">
                  <label>本文</label>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 220 }}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                  />
                </div>
              </div>
            ) : (
              <>
                {item.memo && <div className="card-memo">{item.memo}</div>}
                <ItemImagesPanel
                  itemId={item.id}
                  hasUrl={Boolean(item.url)}
                  title={item.title}
                  onDescriptionDirtyChange={setImageTextDirty}
                />
                <div className="detail-body">{item.body || '（本文なし）'}</div>
                <div className="mini-tags">
                  {item.tags.map((t) => (
                    <span key={t} className="mini-tag">
                      #{t}
                    </span>
                  ))}
                </div>
              </>
            )}

            <EnrichmentPanel
              itemId={item.id}
              itemUpdatedAt={item.updatedAt}
              disabled={editing || busy}
              onItemUpdated={applyUpdatedItem}
            />

            {/* Projects assignment */}
            <div className="detail-section">
              <h4>所属プロジェクト ({item.projects.length})</h4>
              {myItemProjects.length > 0 && <div className="row-wrap">{myItemProjects.map((p) => projectBadge(p))}</div>}
              {aiItemProjects.length > 0 && (
                <div className="ai-suggestions">
                  <div className="ai-note">AIのプロジェクト（× で外したプロジェクトには、AI はこのアイテムを戻しません）</div>
                  <div className="row-wrap">{aiItemProjects.map((p) => projectBadge(p))}</div>
                </div>
              )}
              <div className="row" style={{ marginTop: 4 }}>
                <select
                  className="select-input"
                  aria-label="追加先プロジェクト"
                  style={{ flex: 1, minWidth: 140 }}
                  value={assignSlug}
                  onChange={(e) => setAssignSlug(e.target.value)}
                >
                  <option value="">プロジェクトに追加...</option>
                  {projectChoices.mine.map((p) => (
                    <option key={p.slug} value={p.slug}>
                      {p.name}
                    </option>
                  ))}
                  {projectChoices.ai.length > 0 && (
                    <optgroup label="AIのプロジェクト">
                      {projectChoices.ai.map((p) => (
                        <option key={p.slug} value={p.slug}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <select
                  className="select-input"
                  aria-label="プロジェクト内の役割"
                  value={assignRole}
                  onChange={(e) => setAssignRole(e.target.value as ProjectItemRole)}
                >
                  {ROLE_SELECT_ORDER.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!assignSlug || busy}
                  onClick={() => void handleAssignProject()}
                >
                  <FolderPlus size={13} /> 追加
                </button>
              </div>
            </div>

            {/* Related / Linked Items */}
            <div className="detail-section">
              <h4>
                <Link2 size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                紐づくアイテム ({item.links.length})
              </h4>
              {item.links.length === 0 ? (
                <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-tertiary)' }}>
                  まだ紐づくアイテムはありません（本文に保存済みURLがあると自動で繋がります）。
                </div>
              ) : (
                item.links.map((link) => (
                  <div
                    key={`${link.id}-${link.direction}`}
                    className="linked-card"
                    role="button"
                    tabIndex={0}
                    onClick={() => requestSelectItem(link.otherItem.id)}
                    onKeyDown={onActivateKeyDown(() => requestSelectItem(link.otherItem.id))}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="row-wrap" style={{ marginBottom: 3 }}>
                        <span className={`kind-badge kind-${link.otherItem.kind}`}>
                          <span className="kind-dot" />
                          {kindLabel(link.otherItem.kind)}
                        </span>
                        <span style={{ fontSize: 'var(--text-micro)', color: 'var(--accent-fg)', fontWeight: 600 }}>
                          {RELATION_LABELS[link.relation] || link.relation}
                        </span>
                        <span className="mono" style={{ fontSize: 'var(--text-micro)', color: 'var(--ink-tertiary)' }}>
                          #{link.otherItem.id}
                        </span>
                      </div>
                      <div style={{ fontSize: 'var(--text-body)', fontWeight: 550 }}>{link.otherItem.title}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      disabled={busy}
                      title="リンク解除"
                      aria-label={`#${link.otherItem.id} とのリンクを解除`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleUnlink(link.otherItem.id);
                      }}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))
              )}

              {/* Manual link addition form */}
              <form className="row" style={{ marginTop: 4 }} onSubmit={(e) => void handleAddLink(e)}>
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 120 }}
                  placeholder="アイテムID（例: 42 または #42）"
                  aria-label="リンク先アイテムID"
                  value={linkTargetInput}
                  onChange={(e) => setLinkTargetInput(e.target.value)}
                />
                <select
                  className="select-input"
                  aria-label="リンク関係"
                  value={linkRelation}
                  onChange={(e) => setLinkRelation(e.target.value as LinkRelation)}
                >
                  {RELATION_SELECT_ORDER.map((r) => (
                    <option key={r} value={r}>
                      {RELATION_LABELS[r]} ({r})
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="btn btn-sm"
                  disabled={!linkTargetInput.trim() || busy}
                >
                  <Plus size={13} /> リンク追加
                </button>
              </form>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
