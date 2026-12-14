import { useLayoutEffect, useRef } from 'react';
import { EASE_OUT, PANEL_MS, reducedMotion } from '../motion';

interface Places {
  height: number;
  children: Map<Element, { x: number; y: number }>;
}

/** Places within the list, so the page may scroll or move meanwhile. */
function placesIn(list: HTMLElement): Places {
  const origin = list.getBoundingClientRect();
  const children = new Map(
    [...list.children].map((child) => {
      const { x, y } = child.getBoundingClientRect();
      return [child, { x: x - origin.x, y: y - origin.y }] as const;
    })
  );
  return { height: origin.height, children };
}

/**
 * Children of the list `ref` is on glide to their new place when others come
 * or go, instead of jumping there. Call `mark` right before such a change.
 * With `glideRoom`, what is below the list follows as smoothly.
 */
export function useGlidingPlaces<T extends HTMLElement>({ glideRoom = false } = {}) {
  const ref = useRef<T>(null);
  const marked = useRef<Places | null>(null);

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
