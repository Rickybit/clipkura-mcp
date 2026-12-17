import { type Ref, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { SearchMode } from '../../../src/types';
import type { ThemePreference } from '../hooks/useTheme';
import { SlidingThumb } from './SlidingThumb';
import { ThemeIcon } from './ThemeIcon';

const SEARCH_MODES: Array<{ mode: SearchMode; label: string; title: string }> = [
  { mode: 'keyword', label: 'キーワード', title: '書いた言葉が入っているものを探します' },
  { mode: 'semantic', label: 'AI', title: '書いた言葉と意味の近いものを、近い順に探します' },
];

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
  searchMode,
  onChangeSearchMode,
  onComposingChange,
}: {
  searchInputRef: Ref<HTMLInputElement>;
  query: string;
  searchMode: SearchMode;
  /** Absent when the server has no AI search: then there is no choice to show. */
  onChangeSearchMode?: (mode: SearchMode) => void;
  /** Japanese input conversion started or ended. */
  onComposingChange: (composing: boolean) => void;
  /** Typing in the box (switches to the vault tab). */
  onChangeQuery: (query: string) => void;
  /** The × button: empties the box and stays on the current tab. */
  onClearQuery: () => void;
  themePref: ThemePreference;
  onCycleTheme: () => void;
  addButtonRef: Ref<HTMLButtonElement>;
  onOpenCapture: (from: Element) => void;
}) {
  // While searching (typing, or a query is in the box), a phone shows the capture button as a bare "+", so the search
  // box gets its room. Wider screens have room for both and keep the label (styles.css).
  const [typing, setTyping] = useState(false);
  const searching = typing || query !== '';
  return (
    <header className={`topbar${searching ? ' is-searching' : ''}`}>
      <div className="search-box">
        <Search size={15} color="var(--ink-tertiary)" />
        <input
          ref={searchInputRef}
          placeholder={
            !onChangeSearchMode
              ? 'キーワード検索（例：家庭菜園 水やり、献立、ZMK、GGUF）'
              : searchMode === 'semantic'
                ? '例：キーボードを自作するときの配列の話'
                : '例：家庭菜園 水やり、献立、ZMK、GGUF'
          }
          aria-label={searchMode === 'semantic' ? 'AI 検索' : 'キーワード検索'}
          value={query}
          onChange={(e) => onChangeQuery(e.target.value)}
          onCompositionStart={() => onComposingChange(true)}
          onCompositionEnd={() => onComposingChange(false)}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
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
        {onChangeSearchMode && (
          <div className="seg-group search-mode" role="group" aria-label="検索のしかた">
            <SlidingThumb />
            {SEARCH_MODES.map(({ mode, label, title }) => (
              <button
                key={mode}
                type="button"
                className={`seg-btn ${searchMode === mode ? 'active' : ''}`}
                aria-pressed={searchMode === mode}
                title={title}
                // The box keeps the focus (and a phone its keyboard), so the bar does not change under the finger.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onChangeSearchMode(mode)}
              >
                {label}
              </button>
            ))}
          </div>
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
        className="btn btn-primary add-btn"
        ref={addButtonRef}
        onClick={(e) => onOpenCapture(e.currentTarget)}
      >
        <Plus size={15} />
        <span className="add-btn-label">
          <span>追加 / URL取得</span>
        </span>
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
