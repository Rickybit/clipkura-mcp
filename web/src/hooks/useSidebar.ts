import { useCallback, useState } from 'react';

const SIDEBAR_KEY = 'clipkura_sidebar';

/** Whether the sidebar shows its labels or only its icons, persisted in localStorage. */
export function useSidebar() {
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) !== 'closed';
    } catch {
      return true;
    }
  });

  const toggleSidebar = useCallback(() => {
    const next = !sidebarOpen;
    setSidebarOpen(next);
    try {
      localStorage.setItem(SIDEBAR_KEY, next ? 'open' : 'closed');
    } catch {
      // ignore
    }
  }, [sidebarOpen]);

  return { sidebarOpen, toggleSidebar };
}
