import type { Ref } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { ThemePreference } from '../hooks/useTheme';
import { ThemeIcon } from './ThemeIcon';

/** Search box, theme button and the capture button. */
export function Topbar({
  searchInputRef,
  query,
  onChangeQuery,
  onClearQuery,
  themePref,
  onCycleTheme,
  addButtonRef,
  onOpenCapture,
}: {
  searchInputRef: Ref<HTMLInputElement>;
  query: string;
  /** Typing in the box (switches to the vault tab). */
  onChangeQuery: (query: string) => void;
  /** The × button: empties the box and stays on the current tab. */
  onClearQuery: () => void;
  themePref: ThemePreference;
  onCycleTheme: () => void;
  addButtonRef: Ref<HTMLButtonElement>;
  onOpenCapture: (from: Element) => void;
}) {
  return (
    <header className="topbar">
      <div className="search-box">
        <Search size={15} color="var(--ink-tertiary)" />
        <input
          ref={searchInputRef}
          placeholder="キーワード検索（例：家庭菜園 水やり、献立、ZMK、GGUF）"
          aria-label="キーワード検索"
          value={query}
          onChange={(e) => onChangeQuery(e.target.value)}
        />
        {query ? (
          <button
            type="button"
            onClick={onClearQuery}
            aria-label="検索をクリア"
            style={{ border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex' }}
          >
            <X size={14} color="var(--ink-subtle)" />
          </button>
        ) : (
          <span className="kbd">⌘K</span>
        )}
      </div>
      <button
        type="button"
        className="btn btn-icon desktop-only"
        onClick={onCycleTheme}
        title={`テーマ切替（現在: ${themePref}）`}
        aria-label={`テーマ切替（現在: ${themePref}）`}
      >
        <ThemeIcon pref={themePref} size={15} />
      </button>
      <button
        type="button"
        className="btn btn-primary"
        ref={addButtonRef}
        onClick={(e) => onOpenCapture(e.currentTarget)}
      >
        <Plus size={15} /> 追加 / URL取得{' '}
        <span
          className="kbd"
          style={{
            background: 'rgba(255,255,255,0.16)',
            color: 'var(--on-primary)',
          }}
        >
          N
        </span>
      </button>
    </header>
  );
}
