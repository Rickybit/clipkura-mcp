import type { ThemePreference } from '../hooks/useTheme';
import { ThemeIcon } from './ThemeIcon';

/** The name of the view and the theme button, above the search box on narrow screens. They scroll away with the page. */
export function MobileHeader({
  title,
  themePref,
  onCycleTheme,
}: {
  title: string;
  themePref: ThemePreference;
  onCycleTheme: () => void;
}) {
  return (
    <div className="mobile-header">
      {/* A new element for every view, so the name fades in with it. */}
      <h1 key={title}>{title}</h1>
      <button
        type="button"
        className="btn btn-icon"
        onClick={onCycleTheme}
        title={`テーマ切替（現在: ${themePref}）`}
        aria-label={`テーマ切替（現在: ${themePref}）`}
      >
        <ThemeIcon pref={themePref} size={20} />
      </button>
    </div>
  );
}
