import { useEffect, useRef } from 'react';

/**
 * ⌘K / Ctrl+K and "/" focus search, "N" opens capture. Plain keys are ignored
 * while typing in a field; Esc is handled inside modals and drawers.
 */
export function useGlobalShortcuts(handlers: { focusSearch: (select: boolean) => void; openCapture: () => void }) {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ref.current.focusSearch(true);
        return;
      }
      if (inInput) return;
      if (e.key === '/') {
        e.preventDefault();
        ref.current.focusSearch(false);
      } else if (e.key.toLowerCase() === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        ref.current.openCapture();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
