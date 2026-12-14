import { useLayoutEffect, useRef } from 'react';
import { FADE_MS, FOLDING, OPENING, reducedMotion } from '../motion';

interface Parts {
  /** What opens, and what dims the page behind it. */
  box: () => HTMLElement | null | undefined;
  scrim: () => HTMLElement | null;
  /** What it grows out of and goes back into: the pressed button, the thumbnail of a photo. */
  origin: () => Element | null | undefined;
}

/** Nothing cut off, not even the shadow. */
const WHOLE = 'inset(-96px round 0px)';
const CLEAR = { backgroundColor: 'transparent' };

/** The box drawn at the place and in the size of `origin`, with what sticks out cut off. */
function drawnIn(origin: Element | null | undefined, box: HTMLElement): Keyframe {
  const o = origin?.getBoundingClientRect();
  const seen = origin && o && o.width > 0 && o.bottom > 0 && o.top < innerHeight && o.right > 0 && o.left < innerWidth;
  if (!seen) return { opacity: 0, transform: 'scale(0.96)', clipPath: WHOLE };

  const b = box.getBoundingClientRect();
  const photo = origin.querySelector('img');
  const fit = photo && getComputedStyle(photo).objectFit === 'contain' ? Math.min : Math.max;
  const scale = fit(o.width / b.width, o.height / b.height);
  const cut = (side: number, room: number) => Math.max(0, (side - room / scale) / 2);
  const x = o.x + o.width / 2 - (b.x + b.width / 2);
  const y = o.y + o.height / 2 - (b.y + b.height / 2);
  const radius = parseFloat(getComputedStyle(origin).borderTopLeftRadius) / scale;
  return {
    // The thumbnail is the same picture, so the photo takes over from it. A dialog is not its button.
    opacity: photo ? 1 : 0,
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
    clipPath: `inset(${cut(b.height, o.height)}px ${cut(b.width, o.width)}px round ${radius}px)`,
  };
}

/**
 * What opens above the page grows out of what was pressed, and once `closing`
 * goes back into it from wherever it is by then, also halfway or dragged aside.
 * Keep it in the document for that long (`useLingering`). Focus goes back too.
 */
export function useGrowFrom(closing: boolean, parts: Parts) {
  const latest = useRef(parts);
  latest.current = parts;
  const running = useRef<Animation[]>([]);
  /** What had the focus, unless that was the origin, which may be another one by the time it closes. */
  const focused = useRef<Element | null>(null);

  useLayoutEffect(() => {
    const box = latest.current.box();
    const scrim = latest.current.scrim();
    if (!box || !scrim) return;
    const { opacity, transform, clipPath } = getComputedStyle(box);
    const { backgroundColor } = getComputedStyle(scrim);
    for (const animation of running.current) animation.cancel();
    box.style.transform = '';

    const still = reducedMotion();
    const away = still ? { opacity: 0 } : drawnIn(latest.current.origin(), box);
    const timing = { ...(closing ? FOLDING : OPENING), ...(still && { duration: FADE_MS }) };
    if (closing) {
      const here = { opacity, ...(!still && { transform, clipPath: clipPath === 'none' ? WHOLE : clipPath }) };
      running.current = [
        // It is seen on most of the way, and gone when it arrives.
        box.animate([here, { opacity, offset: 0.5 }, away], { ...timing, fill: 'forwards' }),
        scrim.animate([{ backgroundColor }, CLEAR], { ...timing, fill: 'forwards' }),
      ];
      const back = focused.current ?? latest.current.origin();
      if (back instanceof HTMLElement) back.focus({ preventScroll: true });
    } else {
      const { activeElement } = document;
      focused.current = activeElement === document.body || activeElement === latest.current.origin() ? null : activeElement;
      const there = { opacity: 1, ...(!still && { transform: 'none', clipPath: WHOLE }) };
      running.current = [
        box.animate([away, ...(still ? [] : [{ opacity: 1, offset: 0.6 }]), there], timing),
        scrim.animate([CLEAR, {}], timing),
      ];
    }
  }, [closing]);
}
