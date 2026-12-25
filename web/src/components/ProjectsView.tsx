import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Compass,
  Copy,
  FolderInput,
  FolderKanban,
  Pin,
  Plus,
  Share2,
  Sparkles,
  Target,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { AI_PROJECT_MIN_ITEMS } from '../../../src/core/aiProjects';
import type { Project, ProjectContextPack, ProjectDetail } from '../../../src/types';
import type { ProjectIconName } from '../../../src/core/projectIcons';
import { api } from '../api';
import { useLingering } from '../hooks/useLingering';
import { ROLE_SECTION_LABELS, ROLE_SECTION_ORDER } from '../labels';
import { LEAVE_MS } from '../motion';
import { copyToClipboard, kindLabel, onActivateKeyDown } from '../utils';
import { PROJECT_ICON_ORDER, PROJECT_ICONS, projectIconLabel } from '../projectIcons';
import { splitProjects } from '../projectLists';
import { AiProjectsTab } from './AiProjectsTab';
import { ProjectCard } from './ProjectCard';
import { ShareDialog, type ShareRequest } from './ShareDialog';
import { SlidingThumb } from './SlidingThumb';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';

/**
 * Asks before leaving the projects tab while its edit form has edits not saved; `leave` runs once they are saved or
 * dropped, `onStay` when the user goes back to them. Set while there are such edits, null otherwise.
 */
export type LeaveGuard = (leave: () => void, options: { from: Element | null; onStay?: () => void }) => void;

interface LeaveRequest {
  from: Element | null;
  /** 戻る (to the list) or 移動 (to another tab). */
  leaveWord: string;
  leave: () => void;
  onStay?: () => void;
}

/** The two lists of the projects tab: the user's own projects, and those the AI made. */
export type ProjectsTab = 'mine' | 'ai';

interface ProjectsViewProps {
  projects: Project[];
  /** The list to show first (the AI's, when reached from its tile on the home tab). */
  initialTab?: ProjectsTab;
  /** Hears which list is shown, so that coming back shows it again. */
  onTabChange?: (tab: ProjectsTab) => void;
  /** Gets the guard while there are edits not saved, and null once there are none. */
  onLeaveGuardChange?: (guard: LeaveGuard | null) => void;
  /** Project to open first (chosen on the home tab); the list when null. */
  initialSlug?: string | null;
  onRefreshProjects: () => void;
  onSelectItem: (id: number) => void;
}

export function ProjectsView({
  projects,
  initialTab = 'mine',
  onTabChange,
  onLeaveGuardChange,
  initialSlug = null,
  onRefreshProjects,
  onSelectItem,
}: ProjectsViewProps) {
  const [selectedSlug, setSelectedSlug] = useState<string | null>(initialSlug);
  const [tab, setTab] = useState<ProjectsTab>(initialTab);
  useEffect(() => onTabChange?.(tab), [tab, onTabChange]);
  /** The open share dialog, which is still there for a moment after it was closed. */
  const [sharing, setSharing] = useState<ShareRequest | null>(null);
  const shareOnPage = useLingering(sharing, LEAVE_MS);
  /** Asking whether to save before going back to the list, which is still there for a moment after it was closed. */
  const [leaving, setLeaving] = useState<(LeaveRequest & { id: number; name: string }) | null>(null);
  const leaveOnPage = useLingering(leaving, LEAVE_MS);
  const [leaveSaving, setLeaveSaving] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [brief, setBrief] = useState<ProjectContextPack | null>(null);
  const [focusQuery, setFocusQuery] = useState('');
  const [copied, setCopied] = useState(false);
  const [loadingProject, setLoadingProject] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [newGoal, setNewGoal] = useState('');
  const [newConstraints, setNewConstraints] = useState('');

  const [editingMeta, setEditingMeta] = useState(false);
  const [editGoal, setEditGoal] = useState('');
  const [editConstraints, setEditConstraints] = useState('');
  const [editDesc, setEditDesc] = useState('');
  /** The icon the user chose; null while it follows the name. */
  const [editIcon, setEditIcon] = useState<ProjectIconName | null>(null);

  const loadSeqRef = useRef(0);

  /** The edit form back to what is saved. */
  const resetEdits = useCallback((p: Project) => {
    setEditDesc(p.description);
    setEditGoal(p.goal);
    setEditConstraints(p.constraints);
    setEditIcon(chosenIcon(p));
  }, []);

  const loadProject = useCallback(async (slug: string, focus?: string) => {
    const seq = ++loadSeqRef.current;
    setLoadingProject(true);
    setError('');
    try {
      const [p, b] = await Promise.all([api.getProject(slug), api.getProjectBrief(slug, focus)]);
      if (seq !== loadSeqRef.current) return;
      setDetail(p);
      setBrief(b);
      resetEdits(p);
      // Back from it is the list it belongs to.
      setTab(p.origin === 'ai' ? 'ai' : 'mine');
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(`プロジェクトの読み込みに失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (seq === loadSeqRef.current) {
        setLoadingProject(false);
      }
    }
  }, [resetEdits]);

  useEffect(() => {
    if (selectedSlug) {
      // Reset focusQuery & edit state when switching to a different project
      setFocusQuery('');
      setEditingMeta(false);
      setCopied(false);
      void loadProject(selectedSlug, undefined);
    } else {
      setDetail(null);
      setBrief(null);
      setFocusQuery('');
      setEditingMeta(false);
      setError('');
    }
  }, [selectedSlug, loadProject]);

  const handleRefreshBrief = async () => {
    if (!selectedSlug || busy) return;
    setBusy(true);
    setError('');
    try {
      const b = await api.getProjectBrief(selectedSlug, focusQuery.trim() || undefined);
      setBrief(b);
    } catch (err) {
      setError(`ブリーフ生成に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyBrief = async () => {
    if (!brief) return;
    setError('');
    const ok = await copyToClipboard(brief.markdown);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } else {
      setError('クリップボードへのコピーに失敗しました。ブリーフを手動で選択してコピーしてください。');
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const p = await api.upsertProject({
        name: newName.trim(),
        slug: newSlug.trim() || undefined,
        goal: newGoal.trim(),
        constraints: newConstraints.trim(),
      });
      setCreating(false);
      setNewName('');
      setNewSlug('');
      setNewGoal('');
      setNewConstraints('');
      onRefreshProjects();
      setSelectedSlug(p.slug);
    } catch (err) {
      setError(`プロジェクト作成に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  /** Edits in the form that are not saved yet. */
  const unsaved =
    editingMeta &&
    detail !== null &&
    (editDesc !== detail.description ||
      editGoal !== detail.goal ||
      editConstraints !== detail.constraints ||
      editIcon !== chosenIcon(detail));

  // Closing the tab or reloading asks too (the browser words it).
  useEffect(() => {
    if (!unsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [unsaved]);

  const cancelEdit = () => {
    if (detail) resetEdits(detail);
    setEditingMeta(false);
  };

  /** Saves the form; returns the error to show, or '' once saved. */
  const handleSaveMeta = async (): Promise<string> => {
    if (!detail || busy) return '';
    setBusy(true);
    setError('');
    try {
      await api.upsertProject({
        slug: detail.slug,
        name: detail.name,
        description: editDesc,
        goal: editGoal,
        constraints: editConstraints,
        status: detail.status,
        // Sent only when changed: going back to automatic picks the icon again.
        ...(editIcon !== chosenIcon(detail) ? { icon: editIcon } : {}),
      });
      setEditingMeta(false);
      onRefreshProjects();
      await loadProject(detail.slug, focusQuery.trim() || undefined);
      return '';
    } catch (err) {
      const message = `プロジェクト更新に失敗しました: ${err instanceof Error ? err.message : String(err)}`;
      setError(message);
      return message;
    } finally {
      setBusy(false);
    }
  };

  const askBeforeLeaving = (request: LeaveRequest) => {
    if (!detail) return;
    setLeaveError('');
    setLeaving((open) => open ?? { ...request, id: Date.now(), name: detail.name });
  };

  // The tabs, the sidebar and the search box ask through the app, which leaves this tab once answered.
  const askRef = useRef(askBeforeLeaving);
  askRef.current = askBeforeLeaving;
  useEffect(() => {
    if (!onLeaveGuardChange) return;
    onLeaveGuardChange(
      unsaved ? (leave, { from, onStay }) => askRef.current({ from, leaveWord: '移動', leave, onStay }) : null
    );
    return () => onLeaveGuardChange(null);
  }, [unsaved, onLeaveGuardChange]);

  /** Back to the list: asks first when the form has edits that are not saved. */
  const handleBackToList = (from: Element) => {
    if (!unsaved) setSelectedSlug(null);
    else askBeforeLeaving({ from, leaveWord: '戻る', leave: () => setSelectedSlug(null) });
  };

  const saveAndLeave = async () => {
    const request = leaving;
    setLeaveSaving(true);
    const failed = await handleSaveMeta();
    setLeaveSaving(false);
    if (failed) {
      setLeaveError(failed);
      return;
    }
    setLeaving(null);
    request?.leave();
  };

  const discardAndLeave = () => {
    const request = leaving;
    setLeaving(null);
    cancelEdit();
    request?.leave();
  };

  const stay = () => {
    const request = leaving;
    setLeaving(null);
    request?.onStay?.();
  };

  const leaveDialog = leaveOnPage && (
    <UnsavedChangesDialog
      key={leaveOnPage.id}
      name={leaveOnPage.name}
      leaveWord={leaveOnPage.leaveWord}
      from={leaveOnPage.from}
      closing={leaving === null}
      saving={leaveSaving}
      error={leaveError}
      onSave={() => void saveAndLeave()}
      onDiscard={discardAndLeave}
      onStay={stay}
    />
  );
  /** The dialog sits at the same place on both pages, so it can close once the list is back. */
  const withLeaveDialog = (page: React.ReactNode) => (
    <>
      {leaveDialog}
      {page}
    </>
  );

  const handleDeleteProject = async () => {
    if (!detail || busy) return;
    const question =
      detail.origin === 'ai'
        ? `AIのプロジェクト「${detail.name}」を削除しますか？（含まれるアイテム自体は削除されません。AI は同じプロジェクトをもう作りません）`
        : `プロジェクト「${detail.name}」(${detail.slug}) を削除しますか？（含まれるアイテム自体は削除されません）`;
    if (!confirm(question)) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.deleteProject(detail.slug);
      setSelectedSlug(null);
      onRefreshProjects();
    } catch (err) {
      setError(`プロジェクト削除に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  /** Makes an AI project the user's: it moves to their list, and the AI stops adding to it. */
  const handleAdopt = async () => {
    if (!detail || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.adoptProject(detail.slug);
      await loadProject(detail.slug, focusQuery.trim() || undefined);
      onRefreshProjects();
    } catch (err) {
      setError(`自分のプロジェクトにできませんでした: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  if (selectedSlug) {
    if (loadingProject && !detail) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <button type="button" className="btn btn-sm" onClick={() => setSelectedSlug(null)}>
              <ArrowLeft size={14} /> プロジェクト一覧へ
            </button>
          </div>
          <div style={{ padding: 32, color: 'var(--ink-subtle)' }}>プロジェクトを読み込み中...</div>
        </div>
      );
    }

    if (!detail) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <button type="button" className="btn btn-sm" onClick={() => setSelectedSlug(null)}>
              <ArrowLeft size={14} /> プロジェクト一覧へ
            </button>
          </div>
          {error && <div className="alert alert-err">{error}</div>}
        </div>
      );
    }

    return withLeaveDialog(
      <div key={detail.slug} className="view" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sm" onClick={(e) => handleBackToList(e.currentTarget)}>
            <ArrowLeft size={14} /> プロジェクト一覧へ
          </button>
          <span style={{ fontSize: 'var(--text-note)', color: 'var(--ink-subtle)' }}>
            MCP Tool: <code>vault_get_project_context(projectSlug=&quot;{detail.slug}&quot;)</code>
          </span>
        </div>

        {error && <div className="alert alert-err">{error}</div>}

        {shareOnPage && (
          <ShareDialog
            key={shareOnPage.id}
            source={shareOnPage.source}
            label={shareOnPage.label}
            from={shareOnPage.from}
            closing={sharing === null}
            onClose={() => setSharing(null)}
          />
        )}
        <div className="info-panel">
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <div>
              <div className="row" style={{ gap: 8 }}>
                <h2 style={{ margin: 0, fontSize: 20, letterSpacing: '-0.02em' }}>{detail.name}</h2>
                {detail.origin === 'ai' && (
                  <span className="ai-origin">
                    <Sparkles size={11} aria-hidden="true" />
                    {detail.items.length < AI_PROJECT_MIN_ITEMS ? 'AIのプロジェクト・育ち中' : 'AIのプロジェクト'}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 'var(--text-note)', color: 'var(--ink-subtle)', marginTop: 3 }}>
                slug: <code>{detail.slug}</code> · <span className="mono">{detail.items.length}</span> アイテム
              </div>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {detail.origin === 'ai' && !editingMeta && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => void handleAdopt()}
                  title="自分のプロジェクトの一覧へ移します。AI はこのプロジェクトにアイテムをもう足しません"
                >
                  <FolderInput size={13} /> 自分のプロジェクトにする
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy || detail.items.length === 0}
                onClick={(e) => {
                  const from = e.currentTarget;
                  const source = { type: 'project', slug: detail.slug } as const;
                  setSharing((open) => open ?? { id: Date.now(), source, label: detail.name, from });
                }}
                title="このプロジェクトを読むだけのページにまとめる"
              >
                <Share2 size={13} /> 共有
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => (editingMeta ? cancelEdit() : setEditingMeta(true))}
              >
                {editingMeta ? 'キャンセル' : '編集'}
              </button>
              {editingMeta && (
                <button type="button" className="btn btn-sm btn-save" disabled={busy} onClick={() => void handleSaveMeta()}>
                  <Check size={13} /> 保存
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={busy}
                onClick={() => void handleDeleteProject()}
                title="プロジェクトを削除"
                aria-label="プロジェクトを削除"
              >
                <Trash2 size={13} /> 削除
              </button>
            </div>
          </div>

          {editingMeta ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="field">
                <span className="field-label" id="project-icon-label">
                  サイドバーのアイコン
                </span>
                <IconPicker
                  value={editIcon}
                  autoIcon={detail.iconSource === 'auto' ? detail.icon : null}
                  onChange={setEditIcon}
                />
              </div>
              <div className="field">
                <label>概要</label>
                <input className="input" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} />
              </div>
              <div className="field">
                <label>ゴール</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 70 }}
                  value={editGoal}
                  onChange={(e) => setEditGoal(e.target.value)}
                />
              </div>
              <div className="field">
                <label>制約・設計方針（AIエージェントが最優先で参照します）</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 90 }}
                  value={editConstraints}
                  onChange={(e) => setEditConstraints(e.target.value)}
                />
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 'var(--text-body)' }}>
              {detail.description && <p style={{ margin: 0 }}>{detail.description}</p>}
              {detail.goal && (
                <div className="row" style={{ gap: 6, alignItems: 'flex-start' }}>
                  <Target size={14} color="var(--accent-fg)" style={{ marginTop: 3, flexShrink: 0 }} />
                  <div>
                    <strong>ゴール:</strong> {detail.goal}
                  </div>
                </div>
              )}
              {detail.constraints && (
                <div className="row" style={{ gap: 6, alignItems: 'flex-start', color: 'var(--ink-subtle)' }}>
                  <Compass size={14} style={{ marginTop: 3, flexShrink: 0 }} />
                  <div style={{ whiteSpace: 'pre-wrap' }}>
                    <strong>制約・方針:</strong>
                    {'\n'}
                    {detail.constraints}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* AI Agent Context Pack Studio */}
        <div className="info-panel">
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <div className="row">
              <Sparkles size={15} color="var(--accent-fg)" />
              <h3 style={{ margin: 0, fontSize: 'max(15.5px, var(--text-title))', letterSpacing: '-0.015em' }}>
                AIエージェント向けコンテキストブリーフ
              </h3>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void handleCopyBrief()}
              disabled={!brief}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? 'コピーしました' : 'Markdownをコピー'}
            </button>
          </div>
          <div className="row">
            <input
              className="input"
              style={{ flex: 1, minWidth: 180 }}
              placeholder="タスクのフォーカス語で絞り込み（例：キーマップ レイヤー / 水やり 通知 / 省電力）"
              value={focusQuery}
              onChange={(e) => setFocusQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleRefreshBrief();
              }}
            />
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void handleRefreshBrief()}
            >
              絞り込み生成
            </button>
          </div>
          {brief && (
            <>
              <div style={{ fontSize: 'var(--text-caption)', color: 'var(--ink-subtle)' }}>
                対象アイテム: <span className="mono">{brief.includedItems.length}</span> 件（紐づく元ツイート・記事の自動展開を含む）
              </div>
              <div className="brief-box">{brief.markdown}</div>
            </>
          )}
        </div>

        {/* Grouped items */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {ROLE_SECTION_ORDER.map((role) => {
            const entries = detail.items.filter((e) => e.role === role);
            if (entries.length === 0) return null;
            return (
              <div key={role} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 'max(15px, var(--text-title))' }}>
                  {ROLE_SECTION_LABELS[role]} ({entries.length})
                </h3>
                <div className="cards-grid">
                  {entries.map((entry) => (
                    <div
                      key={entry.item.id}
                      className="item-card"
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectItem(entry.item.id)}
                      onKeyDown={onActivateKeyDown(() => onSelectItem(entry.item.id))}
                    >
                      <div className="card-meta-top">
                        <span className={`kind-badge kind-${entry.item.kind}`}>
                          <span className="kind-dot" />
                          {kindLabel(entry.item.kind)}
                        </span>
                        <span className="mono" style={{ color: 'var(--ink-tertiary)' }}>
                          #{entry.item.id} {entry.item.author || ''}
                        </span>
                      </div>
                      <h4 className="card-title">{entry.item.title}</h4>
                      {staleNotes(brief, entry.item.id).map((note) => (
                        <div
                          key={note}
                          className="card-memo"
                          style={{ color: 'var(--warn-fg)', background: 'var(--warn-bg)' }}
                        >
                          <TriangleAlert size={11} style={{ flexShrink: 0 }} />
                          <span>{note}</span>
                        </div>
                      ))}
                      {(entry.note || entry.item.memo) && (
                        <div className="card-memo">
                          <Pin size={11} style={{ flexShrink: 0 }} />
                          <span>{entry.note || entry.item.memo}</span>
                        </div>
                      )}
                      <p className="card-excerpt">{entry.item.body}</p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const lists = splitProjects(projects);

  return withLeaveDialog(
    <div key="list" className="view" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="row page-head" style={{ justifyContent: 'space-between' }}>
        <div>
          {/* A narrow screen has the name of the tab above the search box. */}
          <h2 className="desktop-only" style={{ margin: 0, fontSize: 20, letterSpacing: '-0.02em' }}>
            プロジェクト
          </h2>
          <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
            関連するツイート・記事・アイデアを束ねて、AIエージェントへ高精度な設計コンテキストを渡せます。
          </div>
        </div>
        {tab === 'mine' && (
          <button type="button" className="btn btn-primary" onClick={() => setCreating((v) => !v)}>
            <Plus size={15} /> 新規プロジェクト
          </button>
        )}
      </div>

      <div className="seg-group seg-fill projects-tabs" role="tablist" aria-label="プロジェクトの一覧">
        <SlidingThumb />
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'mine'}
          className={`seg-btn ${tab === 'mine' ? 'active' : ''}`}
          onClick={() => setTab('mine')}
        >
          <FolderKanban size={13} />
          自分のプロジェクト <span className="mono" style={{ opacity: 0.7 }}>{lists.mine.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ai'}
          className={`seg-btn ${tab === 'ai' ? 'active' : ''}`}
          onClick={() => setTab('ai')}
        >
          <Sparkles size={13} />
          AIのプロジェクト <span className="mono" style={{ opacity: 0.7 }}>{lists.ai.length}</span>
        </button>
      </div>

      {error && <div className="alert alert-err">{error}</div>}

      {tab === 'mine' ? (
        <>
          {creating && (
            <form className="info-panel" onSubmit={handleCreateProject}>
              <div className="row">
                <div className="field" style={{ flex: 1, minWidth: 180 }}>
                  <label>プロジェクト名 *</label>
                  <input
                    className="input"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="例：自作キーボード"
                  />
                </div>
                <div className="field field-fixed" style={{ width: 200 }}>
                  <label>slug（英数字・MCP指定用）</label>
                  <input
                    className="input"
                    value={newSlug}
                    onChange={(e) => setNewSlug(e.target.value)}
                    placeholder="keyboard"
                  />
                </div>
              </div>
              <div className="field">
                <label>ゴール</label>
                <input
                  className="input"
                  value={newGoal}
                  onChange={(e) => setNewGoal(e.target.value)}
                  placeholder="このプロジェクトで実現したいこと"
                />
              </div>
              <div className="field">
                <label>制約・設計方針</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 72 }}
                  value={newConstraints}
                  onChange={(e) => setNewConstraints(e.target.value)}
                  placeholder="ハード制約、好みの技術スタック、注意点など"
                />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn" onClick={() => setCreating(false)}>
                  キャンセル
                </button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  作成
                </button>
              </div>
            </form>
          )}

          <div className="project-grid">
            {lists.mine.map((p) => (
              <ProjectCard key={p.slug} project={p} onOpen={setSelectedSlug} />
            ))}
          </div>
        </>
      ) : (
        <AiProjectsTab projects={lists.ai} growing={lists.growing} onOpen={setSelectedSlug} onBuilt={onRefreshProjects} />
      )}
    </div>
  );
}

/** The icon the user chose for a project; null while it follows the name. */
function chosenIcon(project: Project): ProjectIconName | null {
  return project.iconSource === 'user' ? project.icon : null;
}

/**
 * Choice of a project's sidebar icon: automatic (picked from the name, shown when there is one) or one of the list.
 * Arrow keys move between the choices, as in any group of radio buttons.
 */
function IconPicker({
  value,
  autoIcon,
  onChange,
}: {
  value: ProjectIconName | null;
  autoIcon: ProjectIconName | null;
  onChange: (icon: ProjectIconName | null) => void;
}) {
  const choices: Array<ProjectIconName | null> = [null, ...PROJECT_ICON_ORDER];
  const AutoIcon = autoIcon ? PROJECT_ICONS[autoIcon] : null;

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = choices[(choices.indexOf(value) + step + choices.length) % choices.length];
    onChange(next);
    const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    buttons[choices.indexOf(next)]?.focus();
  };

  return (
    <div className="icon-picker" role="radiogroup" aria-labelledby="project-icon-label" onKeyDown={onKeyDown}>
      <button
        type="button"
        role="radio"
        aria-checked={value === null}
        tabIndex={value === null ? 0 : -1}
        className={`icon-choice icon-choice-auto ${value === null ? 'selected' : ''}`}
        title="プロジェクト名から選ぶ"
        onClick={() => onChange(null)}
      >
        {AutoIcon && <AutoIcon size={15} aria-hidden="true" />}
        自動
      </button>
      {PROJECT_ICON_ORDER.map((name) => {
        const Icon = PROJECT_ICONS[name];
        const label = projectIconLabel(name);
        return (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={value === name}
            aria-label={label}
            tabIndex={value === name ? 0 : -1}
            className={`icon-choice ${value === name ? 'selected' : ''}`}
            title={label}
            onClick={() => onChange(name)}
          >
            <Icon size={16} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

/** Warning lines for a pinned decision, mirroring the brief's wording (see src/brief/staleness.ts). */
function staleNotes(brief: ProjectContextPack | null, itemId: number): string[] {
  const stale = brief?.includedItems.find((i) => i.id === itemId)?.stale;
  if (!stale) return [];
  const notes: string[] = [];
  if (stale.staleByAge) notes.push(`${stale.ageDays}日間見直されていません`);
  if (stale.updatedEvidence.length > 0) {
    const ids = stale.updatedEvidence.map((e) => `#${e.id}`).join(', ');
    notes.push(`根拠が決定後に更新されています（${ids}）`);
  }
  return notes;
}
