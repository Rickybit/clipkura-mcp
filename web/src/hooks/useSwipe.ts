import { useRef, type PointerEvent, type SyntheticEvent } from 'react';

export type SwipeDirection = 'left' | 'right';

/** Travel before a press counts as a swipe rather than a tap or a scroll. */
const INTENT_PX = 8;
/** A swipe goes through past this share of the card's width (at most MAX_REACH_PX)... */
const REACH_RATIO = 0.3;
const MAX_REACH_PX = 130;
/** ...or when it is let go at this speed (px/ms) after a short travel. */
const FLICK_SPEED = 0.4;
const FLICK_MIN_PX = 28;
/** Speed is measured over the last moments before letting go. */
const SPEED_WINDOW_MS = 80;
const MAX_TILT_DEG = 5;

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  /** Null until the movement is clearly sideways. */
  reach: number | null;
  samples: Array<{ x: number; t: number }>;
}

/**
 * Sideways swipe on one card, by touch, pen or mouse. The card follows the
 * pointer through direct style writes (no render per frame). Its parent, the
 * stage, gets --pull (0 to 1, how close the swipe is to going through) and
 * data-pull / data-armed / data-dragging, and data-springing while a card let
 * go too early returns; the CSS builds on these. Vertical movement stays with
 * the page: the card needs `touch-action: pan-y`.
 */
export function useSwipe(onSwipe: (direction: SwipeDirection) => void) {
  const drag = useRef<Drag | null>(null);
  /** Set once a press turned into a drag, so the click that follows it is dropped. */
  const dragged = useRef(false);

  const follow = (card: HTMLElement, dx: number, reach: number) => {
    const stage = card.parentElement!;
    const pull = Math.min(1, Math.abs(dx) / reach);
    const tilt = Math.max(-1, Math.min(1, dx / card.offsetWidth)) * MAX_TILT_DEG;
    card.style.transform = `translateX(${dx}px) rotate(${tilt}deg)`;
    stage.style.setProperty('--pull', String(pull));
    stage.dataset.pull = dx < 0 ? 'left' : 'right';
    stage.toggleAttribute('data-armed', pull === 1);
  };

  const release = (card: HTMLElement) => {
    const stage = card.parentElement!;
    stage.removeAttribute('data-dragging');
    stage.removeAttribute('data-armed');
    stage.removeAttribute('data-pull');
    stage.style.removeProperty('--pull');
    drag.current = null;
  };

  const springBack = (card: HTMLElement) => {
    card.parentElement!.setAttribute('data-springing', '');
    card.style.transform = '';
  };

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    dragged.current = false;
    e.currentTarget.parentElement!.removeAttribute('data-springing');
    if (!e.isPrimary || e.button !== 0) return;
    if ((e.target as Element).closest('select, input')) return;
    drag.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      reach: null,
      samples: [{ x: e.clientX, t: e.timeStamp }],
    };
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const card = e.currentTarget;
    const dx = e.clientX - d.startX;
    if (d.reach === null) {
      const dy = e.clientY - d.startY;
      if (Math.abs(dy) > INTENT_PX && Math.abs(dy) >= Math.abs(dx)) {
        drag.current = null;
        return;
      }
      if (Math.abs(dx) <= INTENT_PX) return;
      d.reach = Math.min(card.offsetWidth * REACH_RATIO, MAX_REACH_PX);
      // Start from here, so the card does not jump by the distance it took to tell.
      d.startX += Math.sign(dx) * INTENT_PX;
      dragged.current = true;
      card.setPointerCapture(e.pointerId);
      card.parentElement!.setAttribute('data-dragging', '');
    }
    d.samples.push({ x: e.clientX, t: e.timeStamp });
    while (d.samples.length > 2 && e.timeStamp - d.samples[0].t > SPEED_WINDOW_MS) d.samples.shift();
    follow(card, e.clientX - d.startX, d.reach);
  };

  const onPointerUp = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const card = e.currentTarget;
    release(card);
    if (d.reach === null) return;
    const dx = e.clientX - d.startX;
    const [first] = d.samples;
    const speed = (e.clientX - first.x) / Math.max(1, e.timeStamp - first.t);
    // A flick counts only in the direction the card is already in.
    const flicked = Math.abs(dx) > FLICK_MIN_PX && Math.sign(speed) === Math.sign(dx) && Math.abs(speed) > FLICK_SPEED;
    if (Math.abs(dx) >= d.reach || flicked) {
      // The card keeps its transform: leaving continues from where it was let go.
      onSwipe(dx < 0 ? 'left' : 'right');
    } else {
      springBack(card);
    }
  };

  const onPointerCancel = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerId !== drag.current?.pointerId) return;
    release(e.currentTarget);
    springBack(e.currentTarget);
  };

  const onClickCapture = (e: SyntheticEvent) => {
    if (!dragged.current) return;
    dragged.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  /** The browser's own drag of links would take the pointer away. */
  const onDragStart = (e: SyntheticEvent) => e.preventDefault();

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onClickCapture, onDragStart };
}
