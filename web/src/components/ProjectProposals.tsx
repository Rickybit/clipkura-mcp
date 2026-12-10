import { useCallback, useEffect, useState } from 'react';
import { Check, FolderPlus, Loader2, Pencil, Sparkles, Target, X } from 'lucide-react';
import type { ProjectDetail, ProjectProposal, ProjectProposalsState, ProposalScope } from '../../../src/types';
import { api } from '../api';
import { ROLE_LABELS } from '../labels';
import { kindLabel } from '../utils';

const POLL_MS = 3000;

interface ProjectProposalsProps {
  onCreated: (project: ProjectDetail) => void;
  onOpenProject: (slug: string) => void;
  onSelectItem: (id: number) => void;
}

/**
 * Asks the AI for new projects built from the vault's items, and lets the
 * user create or dismiss each proposal. Nothing changes until "作成".
 */
export function ProjectProposals({ onCreated, onOpenProject, onSelectItem }: ProjectProposalsProps) {
  const [state, setState] = useState<ProjectProposalsState | null>(null);
  const [includeAssigned, setIncludeAssigned] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{ name: string; slug: string; assigned: number } | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setState(await api.getProjectProposals(signal));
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

  const running = state?.job.status === 'running';
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [running, load]);

  const generate = async () => {
    if (starting || running) return;
    setStarting(true);
    setError('');
    setCreated(null);
    try {
      const scope: ProposalScope = includeAssigned ? 'all' : 'unassigned';
      setState(await api.generateProjectProposals(scope));
    } catch (err) {
      setError(`提案を始められませんでした: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStarting(false);
    }
  };

  if (!state) return null;

  if (!state.enabled) {
    return (
      <div className="ai-note" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <Sparkles size={13} style={{ flexShrink: 0 }} />
        AI 要約を有効にすると、保管庫のアイテムから新しいプロジェクトの案を作れます（設定 → 4. AI 要約・提案）。
      </div>
    );
  }

  const { job, proposals } = state;
  const lastRunFoundNothing = job.status === 'done' && job.proposed === 0 && proposals.length === 0;

  return (
    <div className="info-panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>
            <Sparkles size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />
            保管庫からプロジェクトを提案
          </h3>
          <div style={{ fontSize: 12.5, color: 'var(--ink-subtle)', marginTop: 3 }}>
            {includeAssigned
              ? 'すべてのアイテム'
              : `プロジェクトに入っていないアイテム ${state.unassignedCount} 件`}
            を AI が読み、まとまりを新しいプロジェクトとして提案します。「作成」を押すまで何も変わりません。
          </div>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          disabled={starting || running}
          onClick={() => void generate()}
          title={proposals.length > 0 ? '今ある案は新しい案に置き換わります' : undefined}
        >
          {starting || running ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
          {proposals.length > 0 ? '提案を作り直す' : '提案を作る'}
        </button>
      </div>
      <label className="row" style={{ gap: 6, fontSize: 12.5, color: 'var(--ink-subtle)', cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={includeAssigned}
          disabled={running}
          onChange={(e) => setIncludeAssigned(e.target.checked)}
        />
        プロジェクトに入っているアイテムも読む
      </label>

      {error && <div className="alert alert-err">{error}</div>}
      {running && (
        <div className="ai-note row">
          <Loader2 size={13} className="spin" />
          AI が保管庫を読んでいます…（1〜2分かかることがあります。この画面を離れても続きます）
        </div>
      )}
      {job.status === 'failed' && <div className="alert alert-err">提案を作れませんでした: {job.error}</div>}
      {lastRunFoundNothing && (
        <div className="ai-note">
          {job.candidateCount} 件を読みましたが、新しいプロジェクトにできるまとまりは見つかりませんでした。
        </div>
      )}
      {created && (
        <div className="alert alert-ok row" style={{ justifyContent: 'space-between' }}>
          <span>
            「{created.name}」を作成し、{created.assigned} 件を追加しました。
          </span>
          <button type="button" className="btn btn-sm" onClick={() => onOpenProject(created.slug)}>
            開く
          </button>
        </div>
      )}

      {proposals.length > 0 && (
        <div className="ai-suggestions">
          {proposals.map((p) => (
            <ProposalCard
              key={p.id}
              proposal={p}
              disabled={running}
              onSelectItem={onSelectItem}
              onAccepted={(res) => {
                setState(res.state);
                setCreated({ name: res.project.name, slug: res.project.slug, assigned: res.assigned });
                onCreated(res.project);
              }}
              onDismissed={(next) => setState(next)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface ProposalCardProps {
  proposal: ProjectProposal;
  disabled: boolean;
  onSelectItem: (id: number) => void;
  onAccepted: (res: { project: ProjectDetail; assigned: number; state: ProjectProposalsState }) => void;
  onDismissed: (state: ProjectProposalsState) => void;
}

function ProposalCard({ proposal: p, disabled, onSelectItem, onAccepted, onDismissed }: ProposalCardProps) {
  const [checked, setChecked] = useState<Set<number>>(() => new Set(p.items.map((i) => i.itemId)));
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(p.name);
  const [slug, setSlug] = useState(p.slug);
  const [description, setDescription] = useState(p.description);
  const [goal, setGoal] = useState(p.goal);
  const [busy, setBusy] = useState<'accept' | 'dismiss' | null>(null);
  const [error, setError] = useState('');

  const toggle = (id: number) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const accept = async () => {
    if (busy || checked.size === 0 || !name.trim()) return;
    setBusy('accept');
    setError('');
    try {
      const allChecked = checked.size === p.items.length;
      const res = await api.acceptProjectProposal(p.id, {
        name: name.trim() !== p.name ? name.trim() : undefined,
        slug: slug.trim() && slug.trim() !== p.slug ? slug.trim() : undefined,
        description: description !== p.description ? description : undefined,
        goal: goal !== p.goal ? goal : undefined,
        itemIds: allChecked ? undefined : [...checked],
      });
      onAccepted(res);
    } catch (err) {
      setError(`作成できませんでした: ${err instanceof Error ? err.message : String(err)}`);
      setBusy(null);
    }
  };

  const dismiss = async () => {
    if (busy) return;
    setBusy('dismiss');
    setError('');
    try {
      onDismissed((await api.dismissProjectProposal(p.id)).state);
    } catch (err) {
      setError(`見送れませんでした: ${err instanceof Error ? err.message : String(err)}`);
      setBusy(null);
    }
  };

  return (
    <div className="ai-suggestion" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          {editing ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="row" style={{ gap: 8 }}>
                <div className="field" style={{ flex: 1, minWidth: 160 }}>
                  <label>プロジェクト名</label>
                  <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="field field-fixed" style={{ width: 180 }}>
                  <label>slug</label>
                  <input className="input" value={slug} onChange={(e) => setSlug(e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label>概要</label>
                <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
              </div>
              <div className="field">
                <label>ゴール</label>
                <input className="input" value={goal} onChange={(e) => setGoal(e.target.value)} />
              </div>
            </div>
          ) : (
            <>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <FolderPlus size={14} style={{ flexShrink: 0 }} />
                <strong style={{ fontSize: 14 }}>{name}</strong>
                <span className="proj-badge">{slug}</span>
              </div>
              {description && <div style={{ fontSize: 13, marginTop: 4 }}>{description}</div>}
              {goal && (
                <div className="row" style={{ gap: 6, alignItems: 'flex-start', fontSize: 13, marginTop: 2 }}>
                  <Target size={13} color="var(--primary-hover)" style={{ marginTop: 3, flexShrink: 0 }} />
                  <span>{goal}</span>
                </div>
              )}
              {p.reason && <div className="ai-reason">{p.reason}</div>}
            </>
          )}
        </div>
        <div className="row" style={{ flexShrink: 0, gap: 6 }}>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            disabled={busy !== null}
            onClick={() => setEditing((v) => !v)}
            title={editing ? '編集を閉じる' : '名前やゴールを直す'}
            aria-label={editing ? '編集を閉じる' : '名前やゴールを直す'}
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={disabled || busy !== null || checked.size === 0 || !name.trim()}
            onClick={() => void accept()}
            title="このプロジェクトを作り、チェックしたアイテムを追加する"
          >
            {busy === 'accept' ? <Loader2 size={13} className="spin" /> : <Check size={13} />} 作成
          </button>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            disabled={disabled || busy !== null}
            onClick={() => void dismiss()}
            title="見送る（同じ案は今後出しません）"
            aria-label="この案を見送る"
          >
            {busy === 'dismiss' ? <Loader2 size={13} className="spin" /> : <X size={13} />}
          </button>
        </div>
      </div>

      {error && <div className="alert alert-err">{error}</div>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <div className="ai-note">
          追加するアイテム（{checked.size} / {p.items.length} 件）
        </div>
        {p.items.map((i) => (
          <div key={i.itemId} className="row" style={{ gap: 6, fontSize: 13, minWidth: 0 }}>
            <input
              type="checkbox"
              checked={checked.has(i.itemId)}
              onChange={() => toggle(i.itemId)}
              aria-label={`#${i.itemId} を追加する`}
            />
            <span className="mini-tag" style={{ flexShrink: 0 }}>
              {ROLE_LABELS[i.role] ?? i.role}
            </span>
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-tertiary)', flexShrink: 0 }}>
              {kindLabel(i.kind)}
            </span>
            <button
              type="button"
              className="proposal-item-link"
              onClick={() => onSelectItem(i.itemId)}
              style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}
              title={i.title}
            >
              {i.title}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
