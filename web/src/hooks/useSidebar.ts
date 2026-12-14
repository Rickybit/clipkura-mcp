import { useLayoutEffect, useRef, useState } from 'react';
import { markCardGrids } from '../cardGrids';
import { FOLDING, OPENING, reducedMotion } from '../motion';

const SIDEBAR_KEY = 'clipkura_sidebar';

/**
 * Whether the sidebar shows its labels or only its icons, persisted in
 * localStorage. `shellRef` goes on the grid of sidebar and page: its columns
 * glide to the new width, also from halfway.
 */
export function useSidebar() {
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) !== 'closed';
    } catch {
      return true;
    }
  });
  const shellRef = useRef<HTMLDivElement>(null);
  const glide = useRef<Animation | null>(null);
  /** How things were when the button was pressed. */
  const marked = useRef<{ width: number; measureCards: ReturnType<typeof markCardGrids> } | null>(null);

  const widthNow = () => shellRef.current!.firstElementChild!.getBoundingClientRect().width;

  const toggleSidebar = () => {
    if (!reducedMotion()) marked.current = { width: widthNow(), measureCards: markCardGrids(shellRef.current!) };
    const next = !sidebarOpen;
    setSidebarOpen(next);
    try {
      localStorage.setItem(SIDEBAR_KEY, next ? 'open' : 'closed');
    } catch {
      // ignore
    }
  };

  useLayoutEffect(() => {
    if (!marked.current) return;
    const { width, measureCards } = marked.current;
    marked.current = null;
    glide.current?.cancel();
    const glideCards = measureCards();
    const timing = sidebarOpen ? OPENING : FOLDING;
    glide.current = shellRef.current!.animate(
      [{ gridTemplateColumns: `${width}px 1fr` }, { gridTemplateColumns: `${widthNow()}px 1fr` }],
      timing
    );
    glideCards(timing);
  }, [sidebarOpen]);

  return { sidebarOpen, toggleSidebar, shellRef };
}
