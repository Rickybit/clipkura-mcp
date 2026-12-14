import { Archive, FolderKanban, House, PanelLeft, Settings } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Project, TagCount } from '../../../src/types';
import { useLingering } from '../hooks/useLingering';
import { TAB_LABELS, type TabView } from '../labels';
import { SlidingThumb } from './SlidingThumb';
import { TagChips } from './TagChips';

const NAV_ICONS: Record<TabView, LucideIcon> = {
  home: House,
  explore: Archive,
  projects: FolderKanban,
  settings: Settings,
};
/** The settings have their own place at the lower end. */
const MAIN_TABS = (Object.keys(TAB_LABELS) as TabView[]).filter((tab) => tab !== 'settings');

/** How many --project-N colors styles.css has. */
const PROJECT_COLORS = 6;
/** How long the sidebar takes to close (--dur-leave). */
const CLOSE_MS = 240;

interface SidebarProps {
  /** Closed, only the icons are left. */
  open: boolean;
  onToggle: () => void;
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
  open,
  onToggle,
  view,
  onChangeView,
  projects,
  selectedProject,
  onToggleProject,
  tags,
  selectedTags,
  onToggleTag,
}: SidebarProps) {
  const showTags = useLingering(open || null, CLOSE_MS);
  const toggleLabel = open ? 'メニューを閉じる' : 'メニューを開く';

  const tabButton = (tab: TabView) => {
    const Icon = NAV_ICONS[tab];
    return (
      <button
        key={tab}
        type="button"
        className={`nav-btn ${view === tab ? 'active' : ''}`}
        title={open ? undefined : TAB_LABELS[tab]}
        onClick={() => onChangeView(tab)}
      >
        <Icon size={16} aria-hidden="true" />
        <span className="nav-label">{TAB_LABELS[tab]}</span>
        {tab === 'settings' && (
          <span className="pill-count" aria-hidden="true">
            v{__APP_VERSION__}
          </span>
        )}
      </button>
    );
  };

  return (
    <aside className="sidebar" id="sidebar">
      <div className="sidebar-panel">
        <div className="brand">
          <div className="brand-name">
            <img src="/favicon.svg" alt="" width={28} height={28} />
            ClipKura
          </div>
          <button
            type="button"
            className="sidebar-toggle"
            onClick={onToggle}
            aria-expanded={open}
            aria-controls="sidebar"
            aria-label={toggleLabel}
            title={toggleLabel}
          >
            <PanelLeft size={16} />
          </button>
        </div>

        <nav className="nav-list">
          <SlidingThumb />
          {MAIN_TABS.map(tabButton)}
        </nav>

        <div className="sidebar-scroll">
          <div>
            <div className="sidebar-section-title">プロジェクトで絞り込む</div>
            <div className="nav-list">
              {projects.map((p) => (
                <button
                  type="button"
                  key={p.slug}
                  className={`nav-btn ${view === 'explore' && selectedProject === p.slug ? 'active' : ''}`}
                  title={open ? undefined : p.name}
                  onClick={() => onToggleProject(p.slug)}
                >
                  <span
                    className="project-mark"
                    style={{ background: `var(--project-${(p.id % PROJECT_COLORS) + 1})` }}
                    aria-hidden="true"
                  >
                    {[...p.name][0]}
                  </span>
                  <span className="nav-label">{p.name}</span>
                  <span className="pill-count">{p.itemCount ?? 0}</span>
                </button>
              ))}
            </div>
          </div>

          {showTags && (
            <div inert={!open}>
              <div className="sidebar-section-title">よく使うタグ</div>
              <div className="tag-cloud">
                <TagChips tags={tags} limit={26} selectedTags={selectedTags} onToggleTag={onToggleTag} />
              </div>
            </div>
          )}
        </div>

        <nav className="nav-list" aria-label="設定">
          <SlidingThumb />
          {tabButton('settings')}
        </nav>
      </div>
    </aside>
  );
}
