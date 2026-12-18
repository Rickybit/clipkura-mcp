import { useEffect } from 'react';

let locks = 0;
let saved = { overflow: '', paddingRight: '' };

/**
 * Keeps the page behind an overlay (the detail drawer, a dialog, the photo viewer) from scrolling while `active`.
 * Without it, the wheel or a finger over a drawer whose content fits, or over the scrim, scrolled the list behind.
 * Overlays can stack (a photo above the drawer), so the page is let go when the last one lets go. The width of the
 * page's scrollbar is kept as padding, so nothing behind shifts sideways when it hides.
 */
export function useScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    if (locks === 0) {
      const scrollbar = window.innerWidth - root.clientWidth;
      saved = { overflow: root.style.overflow, paddingRight: root.style.paddingRight };
      root.style.overflow = 'hidden';
      if (scrollbar > 0) root.style.paddingRight = `${scrollbar}px`;
    }
    locks += 1;
    return () => {
      locks -= 1;
      if (locks > 0) return;
      root.style.overflow = saved.overflow;
      root.style.paddingRight = saved.paddingRight;
    };
  }, [active]);
}
