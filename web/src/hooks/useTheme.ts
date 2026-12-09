import { useCallback, useEffect, useState } from 'react';

export type ThemePreference = 'dark' | 'light' | 'system';

// Kept from the old IdeaVault name so settings saved in the browser survive the rename.
const THEME_KEY = 'ideavault_theme';

function resolveTheme(pref: ThemePreference): 'dark' | 'light' {
  if (pref !== 'system') return pref;
  if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

/** Theme preference persisted in localStorage and applied to <html data-theme>, following the OS in "system". */
export function useTheme() {
  const [themePref, setThemePref] = useState<ThemePreference>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'dark' || saved === 'light' || saved === 'system') return saved;
    } catch {
      // ignore
    }
    return 'dark';
  });

  // Apply theme preference + listen to system changes
  useEffect(() => {
    const apply = () => {
      document.documentElement.dataset.theme = resolveTheme(themePref);
    };
    apply();
    try {
      localStorage.setItem(THEME_KEY, themePref);
    } catch {
      // ignore
    }
    if (themePref !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [themePref]);

  /** dark → light → system → dark */
  const cycleTheme = useCallback(() => {
    setThemePref((cur) => (cur === 'dark' ? 'light' : cur === 'light' ? 'system' : 'dark'));
  }, []);

  return { themePref, setThemePref, cycleTheme };
}
