import { useRef, type PointerEvent, type SyntheticEvent } from 'react';
import { reducedMotion, SPRING } from '../motion';

/** Travel before a press counts as a drag. */
const INTENT_PX = 8;
/** Letting go past this, or faster than this (px/ms), goes through. */
const REACH_PX = 90;
const FLICK_SPEED = 0.4;
const SPEED_WINDOW_MS = 80;
/** Pulled this far down, the photo is at its smallest and the page behind it clear. */
const FULL_PULL_PX = 480;

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  axis: 'x' | 'y' | null;
  samples: Array<{ x: number; y: number; t: number }>;
}

interface Options {
  photo: () => HTMLElement | null | undefined;
  scrim: () => HTMLElement | null;
  canPage: (step: 1 | -1) => boolean;
  onPage: (step: 1 | -1) => void;
  onClose: () => void;
}

/**
 * Drags in the photo viewer, by touch, pen or mouse: sideways to the photo
 * before or after, down to put it back. What moves follows the pointer through
 * direct style writes: the viewer gets --pull for the row of photos and
 * data-dragging while it lasts. With fingers spread the browser zooms, and a
 * zoomed page is left alone.
 */
export function usePhotoDrag({ photo, scrim, canPage, onPage, onClose }: Options) {
  const drag = useRef<Drag | null>(null);
  /** Set once a press turned into a drag, so the click that follows it is dropped. */
  const dragged = useRef(false);

  const letGo = (viewer: HTMLElement) => {
    drag.current = null;
    viewer.removeAttribute('data-dragging');
    viewer.style.removeProperty('--pull');
  };

  const putBack = () => {
    const el = photo();
    const from = el?.style.transform;
    if (el && from) {
      el.style.transform = '';
      if (!reducedMotion()) el.animate([{ transform: from }, { transform: 'none' }], SPRING);
    }
    scrim()?.style.removeProperty('opacity');
  };

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    dragged.current = false;
    if (!e.isPrimary || e.button !== 0 || (window.visualViewport?.scale ?? 1) > 1.01) return;
    if ((e.target as Element).closest('button')) return;
    const { clientX: x, clientY: y, timeStamp: t } = e;
    drag.current = { pointerId: e.pointerId, startX: x, startY: y, axis: null, samples: [{ x, y, t }] };
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const viewer = e.currentTarget;
    let dx = e.clientX - d.startX;
    let dy = e.clientY - d.startY;
    if (!d.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) <= INTENT_PX) return;
      d.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      // Start from here, so the photo does not jump by the distance it took to tell.
      d.startX = e.clientX;
      d.startY = e.clientY;
      dx = dy = 0;
      dragged.current = true;
      viewer.setPointerCapture(e.pointerId);
      viewer.dataset.dragging = d.axis;
    }
    d.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    while (d.samples.length > 2 && e.timeStamp - d.samples[0].t > SPEED_WINDOW_MS) d.samples.shift();

    if (d.axis === 'x') {
      // Nothing more on that side: it gives way only a little.
      viewer.style.setProperty('--pull', `${canPage(dx < 0 ? 1 : -1) ? dx : dx / 3}px`);
      return;
    }
    const down = dy > 0 ? dy : dy / 3;
    const pull = Math.min(1, Math.max(0, down) / FULL_PULL_PX);
    photo()!.style.transform = `translate(${dx}px, ${down}px) scale(${1 - pull * 0.4})`;
    scrim()!.style.opacity = String(1 - pull * 0.8);
  };

  const onPointerUp = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    letGo(e.currentTarget);
    if (!d.axis) return;
    const [first] = d.samples;
    const ms = Math.max(1, e.timeStamp - first.t);
    if (d.axis === 'x') {
      const dx = e.clientX - d.startX;
      const speed = (e.clientX - first.x) / ms;
      const step = dx < 0 ? 1 : -1;
      const through = Math.abs(dx) > REACH_PX || (Math.abs(speed) > FLICK_SPEED && Math.sign(speed) === Math.sign(dx));
      if (through && canPage(step)) onPage(step);
      return;
    }
    // Closing goes on from where the photo was let go.
    const dy = e.clientY - d.startY;
    if (dy > REACH_PX || (dy > 0 && (e.clientY - first.y) / ms > FLICK_SPEED)) onClose();
    else putBack();
  };

  const onPointerCancel = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerId !== drag.current?.pointerId) return;
    letGo(e.currentTarget);
    putBack();
  };

  const onClickCapture = (e: SyntheticEvent) => {
    if (!dragged.current) return;
    dragged.current = false;
    e.stopPropagation();
  };

  /** The browser's own drag of the picture would take the pointer away. */
  const onDragStart = (e: SyntheticEvent) => e.preventDefault();

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onClickCapture, onDragStart };
}
