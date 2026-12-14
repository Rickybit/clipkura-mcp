/** The motion tokens of styles.css, for what only a script can animate (heights, changed places). */
export const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
/** --dur-panel */
export const PANEL_MS = 280;
/** As the detail drawer comes in (--dur-panel, --ease-sheet) and goes back (--dur-leave). */
export const OPENING = { duration: PANEL_MS, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
export const FOLDING = { duration: 240, easing: 'ease-out' };
/** How long what was closed stays in the document to play its way out. */
export const LEAVE_MS = FOLDING.duration;
/** --dur-spring, --ease-spring: only for what a finger let go of. */
export const SPRING = { duration: 350, easing: 'cubic-bezier(0.42, 1.67, 0.21, 0.9)' };
/** --dur-fast: the short fade that is left with reduced motion. */
export const FADE_MS = 150;

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Both limits, not height: a growing flex item ignores its height. */
export const heightOf = (px: number): Keyframe => ({ minHeight: `${px}px`, maxHeight: `${px}px` });

/** Glide to the height the element already has, from the one it had before. */
export function glideHeight(el: HTMLElement, before: number): Animation | null {
  const after = el.offsetHeight;
  if (Math.abs(before - after) <= 1 || reducedMotion()) return null;
  return el.animate([heightOf(before), heightOf(after)], after < before ? FOLDING : OPENING);
}

export interface Place {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the children of an element are, counted from its corner, so the page may scroll or move meanwhile. */
export function placesIn(el: HTMLElement): { height: number; children: Map<Element, Place> } {
  const origin = el.getBoundingClientRect();
  const children = new Map(
    [...el.children].map((child) => {
      const { x, y, width, height } = child.getBoundingClientRect();
      return [child, { x: x - origin.x, y: y - origin.y, width, height }] as const;
    })
  );
  return { height: origin.height, children };
}

/** Slide a dismissed card out to the left; done once it is gone from sight. */
export async function slideAway(el: HTMLElement): Promise<void> {
  const still = reducedMotion();
  await el
    .animate([{}, { opacity: 0, transform: still ? 'none' : 'translateX(-48px)' }], {
      ...FOLDING,
      ...(still && { duration: FADE_MS }),
      fill: 'forwards',
    })
    .finished.catch(() => undefined);
}
