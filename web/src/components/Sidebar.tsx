import { Archive, FolderKanban, House, Settings } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Project, TagCount } from '../../../src/types';
import { TAB_LABELS, type TabView } from '../labels';
import { SlidingThumb } from './SlidingThumb';
import { TagChips } from './TagChips';

const NAV_ICONS: Record<TabView, LucideIcon> = {
  home: House,
  explore: Archive,
  projects: FolderKanban,
  settings: Settings,
};

interface SidebarProps {
  view: TabView;
  onChangeView: (view: TabView) => void;
  projects: Project[];
  selectedProject: string;
  onToggleProject: (slug: string) => void;
  tags: TagCount[];
  selectedTags: string[];
  onToggleTag: (tag: string) => void;
}

/** Desktop sidebar: brand, views, project filters and frequent tags. */
export function Sidebar({
  view,
  onChangeView,
  projects,
  selectedProject,
  onToggleProject,
  tags,
  selectedTags,
  onToggleTag,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-left">
          <img className="brand-icon" src="/favicon.svg" alt="" width={30} height={30} />
          <div>
            <div className="brand-title">ClipKura</div>
            <div className="brand-sub">Knowledge × AI Agent</div>
          </div>
        </div>
        <span className="mono" style={{ color: 'var(--ink-tertiary)', fontSize: 11 }}>
          v{__APP_VERSION__}
        </span>
      </div>

      <nav className="nav-list">
        <SlidingThumb />
        {(Object.keys(TAB_LABELS) as TabView[]).map((tab) => {
          const Icon = NAV_ICONS[tab];
          return (
            <button
              key={tab}
              type="button"
              className={`nav-btn ${view === tab ? 'active' : ''}`}
              onClick={() => onChangeView(tab)}
            >
              <span className="nav-left">
                <Icon size={15} /> {TAB_LABELS[tab]}
              </span>
            </button>
          );
        })}
      </nav>

      <div>
        <div className="sidebar-section-title">プロジェクトで絞り込む</div>
        <div className="nav-list">
          {projects.map((p) => (
            <button
              type="button"
              key={p.slug}
              className={`nav-btn ${view === 'explore' && selectedProject === p.slug ? 'active' : ''}`}
              style={{ padding: '6px 12px', fontSize: 13 }}
              onClick={() => onToggleProject(p.slug)}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {p.name}
              </span>
              <span className="pill-count">{p.itemCount ?? 0}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="sidebar-section-title">よく使うタグ</div>
        <div className="tag-cloud">
          <TagChips tags={tags} limit={26} selectedTags={selectedTags} onToggleTag={onToggleTag} />
        </div>
      </div>
    </aside>
  );
}
