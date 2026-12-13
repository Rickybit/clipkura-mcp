import { Archive, FolderKanban, House, Monitor, Moon, Settings, Sun } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Project, TagCount, VaultStats } from '../../../src/types';
import type { ThemePreference } from '../hooks/useTheme';
import { TAB_LABELS, type TabView } from '../labels';
import { SlidingThumb } from './SlidingThumb';
import { TagChips } from './TagChips';

const NAV_ICONS: Record<TabView, LucideIcon> = {
  home: House,
  explore: Archive,
  projects: FolderKanban,
  settings: Settings,
};

const THEME_OPTIONS: Array<{ pref: ThemePreference; label: string; title: string; Icon: LucideIcon }> = [
  { pref: 'dark', label: 'Dark', title: 'ダークテーマ', Icon: Moon },
  { pref: 'light', label: 'Light', title: 'ライトテーマ', Icon: Sun },
  { pref: 'system', label: 'Auto', title: 'OS設定に合わせる', Icon: Monitor },
];

interface SidebarProps {
  view: TabView;
  onChangeView: (view: TabView) => void;
  stats: VaultStats | null;
  projects: Project[];
  selectedProject: string;
  onToggleProject: (slug: string) => void;
  tags: TagCount[];
  selectedTags: string[];
  onToggleTag: (tag: string) => void;
  themePref: ThemePreference;
  onChangeTheme: (pref: ThemePreference) => void;
}

/** Desktop sidebar: brand, views, project filters, frequent tags and theme switcher. */
export function Sidebar({
  view,
  onChangeView,
  stats,
  projects,
  selectedProject,
  onToggleProject,
  tags,
  selectedTags,
  onToggleTag,
  themePref,
  onChangeTheme,
}: SidebarProps) {
  const counts: Record<TabView, number | null> = {
    home: null,
    explore: stats?.totalItems ?? 0,
    projects: stats?.totalProjects ?? 0,
    settings: null,
  };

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
              {counts[tab] !== null && <span className="pill-count">{counts[tab]}</span>}
            </button>
          );
        })}
      </nav>

      <div>
        <div className="sidebar-section-title">プロジェクト</div>
        <div className="nav-list">
          {projects.map((p) => (
            <button
              type="button"
              key={p.slug}
              className={`nav-btn ${view === 'explore' && selectedProject === p.slug ? 'active' : ''}`}
              style={{ padding: '6px 10px', fontSize: 13 }}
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

      <div className="sidebar-footer">
        <div className="theme-switcher" role="radiogroup" aria-label="テーマ切替">
          {THEME_OPTIONS.map(({ pref, label, title, Icon }) => (
            <button
              key={pref}
              type="button"
              className={`theme-opt ${themePref === pref ? 'active' : ''}`}
              onClick={() => onChangeTheme(pref)}
              title={title}
            >
              <Icon size={12} /> {label}
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}
