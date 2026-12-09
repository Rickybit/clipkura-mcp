import { useEffect, useState } from 'react';

export type DisplayMode = 'grid' | 'list';

// Kept from the old IdeaVault name so settings saved in the browser survive the rename.
const DISPLAY_KEY = 'ideavault_display_mode';

/** Card grid or dense list for the item results, persisted in localStorage. */
export function useDisplayMode() {
  const [displayMode, setDisplayMode] = useState<DisplayMode>(() => {
    try {
      return localStorage.getItem(DISPLAY_KEY) === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(DISPLAY_KEY, displayMode);
    } catch {
      // ignore
    }
  }, [displayMode]);

  return { displayMode, setDisplayMode };
}
