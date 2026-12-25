import type { Ref } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { SearchMode } from '../../../src/types';
import { useNarrowScreen } from '../hooks/useNarrowScreen';
import type { ThemePreference } from '../hooks/useTheme';
import { SlidingThumb } from './SlidingThumb';
import { ThemeIcon } from './ThemeIcon';

const SEARCH_MODES: Array<{ mode: SearchMode; label: string; title: string }> = [
  { mode: 'keyword', label: 'キーワード', title: '書いた言葉が入っているものを探します' },
  { mode: 'semantic', label: 'AI', title: '書いた言葉と意味の近いものを、近い順に探します' },
];

/** Search box, theme button and the capture button. Narrow screens have only the search box here (styles.css). */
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
  const narrow = useNarrowScreen();
  return (
    <header className="topbar">
      <div className="search-box">
        <Search size={15} color="var(--ink-tertiary)" />
        <input
          ref={searchInputRef}
          // The id and the attribute keep an iPhone from offering its contacts here.
          id="vault-search"
          autoComplete="off"
          placeholder={
            narrow
              ? '保管庫を検索'
              : !onChangeSearchMode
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
        />
        {query ? (
          <button
            type="button"
            className="search-clear"
            onClick={onClearQuery}
            aria-label="検索をクリア"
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
        className="btn btn-primary desktop-only"
        ref={addButtonRef}
        onClick={(e) => onOpenCapture(e.currentTarget)}
      >
        <Plus size={15} />
        追加 / URL取得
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
