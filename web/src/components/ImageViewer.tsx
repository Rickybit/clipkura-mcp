import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-react';
import type { ItemImage } from '../../../src/types';
import { useGrowFrom } from '../hooks/useGrowFrom';
import { useScrollLock } from '../hooks/useScrollLock';
import { usePhotoDrag } from '../hooks/usePhotoDrag';
import { VaultImage } from './VaultImage';

interface ImageViewerProps {
  images: ItemImage[];
  /** The photo on show. */
  index: number;
  title: string;
  /** Already closed, only on its way back: it takes no more input. */
  closing: boolean;
  /** The thumbnail a photo grows out of and goes back into. */
  thumbOf: (index: number) => HTMLElement | null | undefined;
  onShow: (index: number) => void;
  onOpenTab: (index: number) => void;
  onClose: () => void;
}

/** As the browser loaded it: a page may state another size for its image. */
function sizeOf(image: ItemImage, thumb: HTMLElement | null | undefined): CSSProperties | undefined {
  const loaded = thumb?.querySelector('img');
  const width = loaded?.naturalWidth || image.width;
  const height = loaded?.naturalHeight || image.height;
  return width && height ? ({ '--w': width, '--h': height } as CSSProperties) : undefined;
}

/**
 * The photos of an item above everything else, one at a time, like Quick Look
 * on a Mac. A click, Esc, Space or pulling the photo down puts it back; the
 * arrow keys and a sideways swipe show the one before or after.
 */
export function ImageViewer({ images, index, title, closing, thumbOf, onShow, onOpenTab, onClose }: ImageViewerProps) {
  const viewerRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const photos = useRef<Array<HTMLDivElement | null>>([]);
  const [sizes] = useState(() => images.map((image, i) => sizeOf(image, thumbOf(i))));
  /** The only photo that has to be there for the first frame. */
  const [first] = useState(index);

  useScrollLock(!closing);
  useGrowFrom(closing, {
    box: () => photos.current[index],
    scrim: () => scrimRef.current,
    origin: () => thumbOf(index),
  });

  const canPage = (step: number) => Boolean(images[index + step]);
  const page = (step: number) => {
    if (canPage(step)) onShow(index + step);
  };
  const drag = usePhotoDrag({
    photo: () => photos.current[index],
    scrim: () => scrimRef.current,
    canPage,
    onPage: page,
    onClose,
  });

  // What is behind cannot be reached until the photo is on its way back, which also moves the focus there.
  useLayoutEffect(() => {
    if (closing) return;
    const app = document.getElementById('root')!;
    app.inert = true;
    viewerRef.current?.focus({ preventScroll: true });
    return () => {
      app.inert = false;
    };
  }, [closing]);

  const onKey = useRef<(e: KeyboardEvent) => void>(undefined);
  onKey.current = (e) => {
    // Not for the drawer behind it, nor the shortcuts of the app.
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onButton = (e.target as Element).closest?.('button');
    if (e.key === 'Escape' || (e.key === ' ' && !onButton)) onClose();
    else if (e.key === 'ArrowLeft') page(-1);
    else if (e.key === 'ArrowRight') page(1);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    if (closing) return;
    const onKeyDown = (e: KeyboardEvent) => onKey.current?.(e);
    const onWheel = (e: WheelEvent) => {
      // With Ctrl it is a zoom.
      if (!e.ctrlKey) e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('wheel', onWheel);
    };
  }, [closing]);

  return createPortal(
    <div
      ref={viewerRef}
      className={`viewer ${closing ? 'is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${title} の画像`}
      tabIndex={-1}
      inert={closing}
      onClick={onClose}
      {...drag}
    >
      <div className="viewer-scrim" ref={scrimRef} />
      <div className="viewer-track" style={{ '--index': index } as CSSProperties}>
        {images.map((image, i) => (
          <div className="viewer-slide" key={image.url} aria-hidden={i !== index}>
            <div className="viewer-photo" style={sizes[i]} ref={(el) => void (photos.current[i] = el)}>
              <VaultImage src={image.url} alt={`${title} の画像 ${i + 1}`} atOnce={i === first} />
            </div>
          </div>
        ))}
      </div>
      <div className="viewer-controls viewer-top" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="btn btn-icon"
          onClick={() => onOpenTab(index)}
          title="新しいタブで開く"
          aria-label="新しいタブで開く"
        >
          <ExternalLink size={15} />
        </button>
        <button type="button" className="btn btn-icon" onClick={onClose} title="閉じる" aria-label="閉じる">
          <X size={16} />
        </button>
      </div>
      {images.length > 1 && (
        <div className="viewer-controls viewer-pager" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="btn btn-icon" onClick={() => page(-1)} disabled={!canPage(-1)} aria-label="前の画像">
            <ChevronLeft size={16} />
          </button>
          <span aria-live="polite">
            {index + 1} / {images.length}
          </span>
          <button type="button" className="btn btn-icon" onClick={() => page(1)} disabled={!canPage(1)} aria-label="次の画像">
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </div>,
    document.body
  );
}
