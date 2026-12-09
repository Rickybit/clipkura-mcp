import type { VaultStats } from '../../../src/types';
import type { ThemePreference } from '../hooks/useTheme';
import { TAB_LABELS, type TabView } from '../labels';
import { ThemeIcon } from './ThemeIcon';

/** View switcher and theme button shown instead of the sidebar on narrow screens. */
export function MobileNavBar({
  view,
  onChangeView,
  stats,
  themePref,
  onCycleTheme,
}: {
  view: TabView;
  onChangeView: (view: TabView) => void;
  stats: VaultStats | null;
  themePref: ThemePreference;
  onCycleTheme: () => void;
}) {
  const counts: Record<TabView, number | null> = {
    explore: stats?.totalItems ?? 0,
    projects: stats?.totalProjects ?? 0,
    settings: null,
  };

  return (
    <div className="mobile-nav-bar">
      <div className="seg-group">
        {(Object.keys(TAB_LABELS) as TabView[]).map((tab) => (
          <button
            key={tab}
            type="button"
            className={`seg-btn ${view === tab ? 'active' : ''}`}
            onClick={() => onChangeView(tab)}
          >
            {TAB_LABELS[tab]}
            {counts[tab] !== null && ` (${counts[tab]})`}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="btn btn-sm btn-icon"
        onClick={onCycleTheme}
        title={`テーマ切替 (現在: ${themePref})`}
        aria-label={`テーマ切替（現在: ${themePref}）`}
      >
        <ThemeIcon pref={themePref} size={14} />
      </button>
    </div>
  );
}
