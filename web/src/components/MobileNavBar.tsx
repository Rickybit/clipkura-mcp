import type { ThemePreference } from '../hooks/useTheme';
import { TAB_LABELS, type TabView } from '../labels';
import { SlidingThumb } from './SlidingThumb';
import { ThemeIcon } from './ThemeIcon';

/**
 * View switcher and theme button shown instead of the sidebar on narrow screens.
 * Without item counts: four tabs fill a phone's width, and the views show them.
 */
export function MobileNavBar({
  view,
  onChangeView,
  themePref,
  onCycleTheme,
}: {
  view: TabView;
  onChangeView: (view: TabView, from?: Element) => void;
  themePref: ThemePreference;
  onCycleTheme: () => void;
}) {
  return (
    <div className="mobile-nav-bar">
      <div className="seg-group">
        <SlidingThumb />
        {(Object.keys(TAB_LABELS) as TabView[]).map((tab) => (
          <button
            key={tab}
            type="button"
            className={`seg-btn ${view === tab ? 'active' : ''}`}
            onClick={(e) => onChangeView(tab, e.currentTarget)}
          >
            {TAB_LABELS[tab]}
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
