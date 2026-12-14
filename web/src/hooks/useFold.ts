import { useLayoutEffect, useRef, useState } from 'react';
import { FADE_MS, FOLDING, heightOf, OPENING, reducedMotion } from '../motion';

/**
 * Opens and folds the element `ref` is on by gliding its height (it needs
 * `overflow: hidden`). Render it while `shown`: it stays until it is folded.
 * Toggled halfway, it turns around from where it is.
 */
export function useFold(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  const glide = useRef<Animation | null>(null);
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);

  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    const el = ref.current!;
    const halfway =
      glide.current?.playState === 'running' ? { height: el.offsetHeight, opacity: getComputedStyle(el).opacity } : null;
    glide.current?.cancel();

    const still = reducedMotion();
    const folded = { height: 0, opacity: '0' };
    const full = { height: el.offsetHeight, opacity: '1' };
    const at = ({ height, opacity }: typeof full): Keyframe => ({ opacity, ...(still ? {} : heightOf(height)) });
    const animation = el.animate([at(halfway ?? (open ? folded : full)), at(open ? full : folded)], {
      ...(open ? OPENING : FOLDING),
      ...(still && { duration: FADE_MS }),
      fill: open ? 'none' : 'forwards',
    });
    if (!open) animation.onfinish = () => setShown(false);
    glide.current = animation;
  }, [open]);

  return { ref, shown };
}
