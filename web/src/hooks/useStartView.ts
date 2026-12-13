import { useCallback, useState } from 'react';
import type { TabView } from '../labels';

/** Tabs the app can open with. */
export type StartView = Extract<TabView, 'home' | 'explore'>;
export const START_VIEWS: StartView[] = ['home', 'explore'];

const START_VIEW_KEY = 'clipkura_start_view';

/** The tab shown when the app is opened, persisted in localStorage. */
export function useStartView() {
  const [startView, setStartView] = useState<StartView>(() => {
    try {
      return localStorage.getItem(START_VIEW_KEY) === 'explore' ? 'explore' : 'home';
    } catch {
      return 'home';
    }
  });

  const changeStartView = useCallback((next: StartView) => {
    setStartView(next);
    try {
      localStorage.setItem(START_VIEW_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  return { startView, changeStartView };
}
