import { useLayoutEffect, useRef } from 'react';
import { EASE_OUT, PANEL_MS, placesIn, reducedMotion } from '../motion';

/**
 * Children of the list `ref` is on glide to their new place when others come
 * or go, instead of jumping there. Call `mark` right before such a change.
 * With `glideRoom`, what is below the list follows as smoothly.
 */
export function useGlidingPlaces<T extends HTMLElement>({ glideRoom = false } = {}) {
  const ref = useRef<T>(null);
  const marked = useRef<ReturnType<typeof placesIn> | null>(null);

  useLayoutEffect(() => {
    const before = marked.current;
    marked.current = null;
    const list = ref.current;
    if (!before || !list || reducedMotion()) return;
    const timing = { duration: PANEL_MS, easing: EASE_OUT };
    const after = placesIn(list);
    for (const [child, now] of after.children) {
      const was = before.children.get(child);
      if (!was || (was.x === now.x && was.y === now.y)) continue;
      child.animate([{ transform: `translate(${was.x - now.x}px, ${was.y - now.y}px)` }, { transform: 'none' }], timing);
    }
    // A margin, not a height: that would stretch the rows of a grid.
    if (glideRoom && before.height !== after.height) {
      list.animate([{ marginBottom: `${before.height - after.height}px` }, { marginBottom: 0 }], timing);
    }
  });

  const mark = () => {
    marked.current = ref.current && placesIn(ref.current);
  };

  return { ref, mark };
}
