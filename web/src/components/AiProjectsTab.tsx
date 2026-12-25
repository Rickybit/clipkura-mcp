import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, Sparkles } from 'lucide-react';
import { AI_PROJECT_MIN_ITEMS } from '../../../src/core/aiProjects';
import type { AiProjectsState, Project } from '../../../src/types';
import { api } from '../api';
import { useFold } from '../hooks/useFold';
import { ProjectMark } from '../projectIcons';
import { ProjectCard } from './ProjectCard';

const POLL_MS = 3000;
const GROWING_OPEN_KEY = 'clipkura_growing_projects_open';

interface AiProjectsTabProps {
  /** AI projects with enough items to be shown. */
  projects: Project[];
  /** AI projects still growing, folded at the end. */
  growing: Project[];
  onOpen: (slug: string) => void;
  /** A build finished: the project list changed. */
  onBuilt: () => void;
}

/**
 * The AI's projects in the projects tab: those grown enough as cards, those still growing folded below, and, while
 * there are none, the one-time build from the whole vault.
 */
export function AiProjectsTab({ projects, growing, onOpen, onBuilt }: AiProjectsTabProps) {
  const [state, setState] = useState<AiProjectsState | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  /** A build was started from this page, so its outcome is worth a word. */
  const [watching, setWatching] = useState(false);
  const [growingOpen, setGrowingOpen] = useState(() => localStorage.getItem(GROWING_OPEN_KEY) === '1');
  const fold = useFold(growingOpen);
  const lastStatus = useRef<AiProjectsState['job']['status'] | null>(null);
  const onBuiltRef = useRef(onBuilt);
  onBuiltRef.current = onBuilt;

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await api.getAiProjects(signal);
      if (lastStatus.current === 'running' && next.job.status !== 'running') onBuiltRef.current();
      lastStatus.current = next.job.status;
      setState(next);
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

  const build = async () => {
    if (starting || running) return;
    setStarting(true);
    setError('');
    try {
      const next = await api.buildAiProjects();
      lastStatus.current = next.job.status;
      setState(next);
      setWatching(true);
    } catch (err) {
      setError(`作り始められませんでした: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStarting(false);
    }
  };

  const toggleGrowing = () => {
    setGrowingOpen((open) => {
      localStorage.setItem(GROWING_OPEN_KEY, open ? '0' : '1');
      return !open;
    });
  };

  const minItems = state?.minItems ?? AI_PROJECT_MIN_ITEMS;
  const job = state?.job;
  const none = projects.length === 0 && growing.length === 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="ai-note row" style={{ gap: 6, alignItems: 'flex-start', flexWrap: 'nowrap' }}>
        <Sparkles size={13} style={{ flexShrink: 0, marginTop: 3 }} />
        <span>
          保存したアイテムを AI がテーマごとにまとめます。アイテムが {minItems} 件集まったプロジェクトから、こことサイドバーに並びます。気に入ったものは開いて「自分のプロジェクトにする」を押すと、自分のプロジェクトに移せます。
        </span>
      </div>

      {state && !state.enabled && (
        <div className="ai-note">
          AI 要約を有効にすると、保存したアイテムから AI がプロジェクトを作ります（設定 → 4. AI 要約・AIのプロジェクト）。
        </div>
      )}
      {error && <div className="alert alert-err">{error}</div>}
      {running && (
        <div className="ai-note row" style={{ gap: 6, alignItems: 'flex-start', flexWrap: 'nowrap' }}>
          <Loader2 size={13} className="spin" style={{ flexShrink: 0, marginTop: 3 }} />
          <span>AI が保管庫を読んでいます… 1〜2分かかることがあります。この画面を離れても続きます。</span>
        </div>
      )}
      {watching && job?.status === 'failed' && <div className="alert alert-err">作れませんでした: {job.error}</div>}
      {watching && job?.status === 'done' && (
        <div className={`alert ${job.created ? 'alert-ok' : 'alert-warn'}`}>
          {job.created
            ? `AIのプロジェクトを ${job.created} 件作り、アイテムを ${job.assigned} 件入れました。`
            : 'まとまりは見つかりませんでした。これから保存するアイテムで、AIのプロジェクトが育っていきます。'}
        </div>
      )}

      {none && state?.enabled && !running && !(watching && job?.status === 'done') && (
        <div className="info-panel">
          <div style={{ fontSize: 'var(--text-body)' }}>まだAIのプロジェクトはありません。これから保存するアイテムから育っていきます。</div>
          <div style={{ fontSize: 'var(--text-note)', color: 'var(--ink-subtle)' }}>
            今あるアイテムからまとめて作ることもできます。AI を1回呼び、新しい順に最大300件を読みます。
          </div>
          <div>
            <button type="button" className="btn btn-sm btn-primary" disabled={starting} onClick={() => void build()}>
              {starting ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
              今あるアイテムから作る
            </button>
          </div>
        </div>
      )}

      {projects.length > 0 && (
        <div className="project-grid">
          {projects.map((p) => (
            <ProjectCard key={p.slug} project={p} onOpen={onOpen} />
          ))}
        </div>
      )}

      {growing.length > 0 && (
        <section className="growing-projects" aria-label="育ち中のプロジェクト">
          <button type="button" className="growing-head" onClick={toggleGrowing} aria-expanded={growingOpen}>
            育ち中
            <span className="pill-count">{growing.length}</span>
            {growingOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            <span className="growing-hint">アイテムが {minItems} 件集まると、上に並びます</span>
          </button>
          {fold.shown && (
            <div ref={fold.ref} inert={!growingOpen}>
              <ul className="growing-list">
                {growing.map((p) => (
                  <li key={p.slug}>
                    <button type="button" className="growing-row" onClick={() => onOpen(p.slug)}>
                      <ProjectMark project={p} />
                      <span className="growing-name">{p.name}</span>
                      <span className="mono">{p.itemCount ?? 0}件</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
