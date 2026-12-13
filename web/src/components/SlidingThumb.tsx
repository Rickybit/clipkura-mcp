import { useLayoutEffect, useRef } from 'react';

/**
 * The highlight of a tab group, as one element that slides to the selected
 * button instead of each button having its own. Put it first inside a
 * positioned group whose selected button has the class "active"; it carries
 * the look, so the buttons lose theirs (see .sliding-thumb in styles.css).
 */
export function SlidingThumb() {
  const ref = useRef<HTMLSpanElement>(null);

  const place = () => {
    const thumb = ref.current;
    const active = thumb?.parentElement?.querySelector<HTMLElement>(':scope > .active');
    if (!thumb) return;
    thumb.hidden = !active;
    if (!active) return;
    thumb.style.width = `${active.offsetWidth}px`;
    thumb.style.height = `${active.offsetHeight}px`;
    thumb.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
  };

  // Every render: the selection, or the width of a button, may have changed.
  useLayoutEffect(place);

  useLayoutEffect(() => {
    const thumb = ref.current!;
    // The first placement is not a move.
    const frame = requestAnimationFrame(() => thumb.setAttribute('data-ready', ''));
    const observer = new ResizeObserver(place);
    observer.observe(thumb.parentElement!);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  return <span ref={ref} className="sliding-thumb" aria-hidden="true" />;
}
