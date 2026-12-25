import { useEffect, useLayoutEffect, useRef } from 'react';
import type { TabView } from '../labels';

/** How far the page has to go one way before the dock follows, so a resting finger does not move it. */
const FOLD_PX = 16;
const OPEN_PX = 12;
/** This close to the top it is always open. */
const TOP_PX = 24;

/**
 * Folds the dock (data-folded, see styles.css) while the page scrolls down and opens it on the way up. Another view
 * starts at its top with the dock open. An attribute, not a state: scrolling must not render the app again.
 */
export function useDockFold(view: TabView) {
  const dockRef = useRef<HTMLDivElement>(null);
  const shown = useRef(view);

  useEffect(() => {
    const dock = dockRef.current!;
    const root = document.documentElement;
    let last = window.scrollY;
    /** The way gone in one direction. */
    let run = 0;

    const follow = () => {
      // Safari's bounce goes past both ends of the page.
      const y = Math.max(0, Math.min(window.scrollY, root.scrollHeight - window.innerHeight));
      const step = y - last;
      last = y;
      run = step * run < 0 ? step : run + step;
      if (y < TOP_PX || run < -OPEN_PX) dock.removeAttribute('data-folded');
      else if (run > FOLD_PX) dock.setAttribute('data-folded', '');
    };
    const openForKeyboard = (e: FocusEvent) => {
      if (e.target instanceof Element && e.target.matches(':focus-visible')) dock.removeAttribute('data-folded');
    };

    window.addEventListener('scroll', follow, { passive: true });
    dock.addEventListener('focusin', openForKeyboard);
    return () => {
      window.removeEventListener('scroll', follow);
      dock.removeEventListener('focusin', openForKeyboard);
    };
  }, []);

  useLayoutEffect(() => {
    const dock = dockRef.current!;
    const before = shown.current;
    shown.current = view;
    // Only where the dock is on screen: with the sidebar, the page stays where it is.
    if (before === view || dock.getClientRects().length === 0) return;
    window.scrollTo({ top: 0, behavior: 'instant' });
    dock.removeAttribute('data-folded');
  }, [view]);

  return dockRef;
}
