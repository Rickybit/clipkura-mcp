import { useLayoutEffect, useRef, type RefObject } from 'react';
import { glideHeight } from '../motion';

/**
 * The element glides to its new height whenever `shown` changes (something in it came or went), so it grows and
 * shrinks with the timing of the drawer instead of jumping. A change halfway turns around from where it is by then.
 * Nothing glides while `still` (the dialog is closing). `settled` waits for the glide under way, if any.
 */
export function useGlidingHeight(ref: RefObject<HTMLElement | null>, shown: string, still = false) {
  /** The height it had after the last change, when nothing was gliding. */
  const height = useRef<number | null>(null);
  const last = useRef(shown);
  const running = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const moving = running.current?.playState === 'running';
    if (shown === last.current) {
      if (!moving) height.current = el.offsetHeight;
      return;
    }
    last.current = shown;
    // Halfway, the glide under way still sets the height seen on screen.
    const before = moving ? el.offsetHeight : height.current;
    running.current?.cancel();
    running.current = null;
    el.style.overflowY = '';
    height.current = el.offsetHeight;
    if (before === null || still) return;
    const glide = glideHeight(el, before);
    if (!glide) return;
    // A scrollbar would flash while the content is taller than the box on its way.
    el.style.overflowY = 'hidden';
    const done = () => {
      if (running.current !== glide) return;
      running.current = null;
      el.style.overflowY = '';
    };
    glide.finished.then(done, done);
    running.current = glide;
  });

  const settled = (): Promise<void> => running.current?.finished.then(() => undefined, () => undefined) ?? Promise.resolve();
  return { settled };
}
