import { useState } from 'react';
import { Loader2, Play } from 'lucide-react';
import { mediaSrc } from '../api';
import type { ItemImage, ItemVideo } from '../../../src/types';
import { VaultImage } from './VaultImage';

/** 14.3 as 0:14; a video never shows as 0:00. */
function videoLength(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Marks a picture as the poster of a video, with its length when that is known. */
export function VideoBadge({ video }: { video: ItemVideo }) {
  const length = video.seconds === null ? '' : videoLength(video.seconds);
  return (
    <span className="video-badge mono" role="img" aria-label={length ? `動画 ${length}` : '動画'}>
      <Play size={10} fill="currentColor" aria-hidden="true" />
      {length}
    </span>
  );
}

/** A saved video in the gallery: its poster until it is pressed, then it plays right there. */
export function VaultVideo({ image, src, title, onError }: { image: ItemImage; src: string; title: string; onError: (message: string) => void }) {
  const [state, setState] = useState<'poster' | 'loading' | { url: string }>('poster');

  const play = async () => {
    setState('loading');
    try {
      setState({ url: await mediaSrc(src) });
    } catch (err) {
      setState('poster');
      onError(`動画を開けませんでした（${err instanceof Error ? err.message : String(err)}）`);
    }
  };

  if (typeof state === 'object') {
    return (
      <video
        className="image-gallery-item"
        src={state.url}
        aria-label={title}
        controls
        autoPlay
        playsInline
        width={image.width ?? undefined}
        height={image.height ?? undefined}
        onError={() => {
          setState('poster');
          onError('動画を再生できませんでした');
        }}
      />
    );
  }
  return (
    <button type="button" className="image-gallery-item is-video" disabled={state === 'loading'} onClick={() => void play()} title="動画を再生">
      <VaultImage src={image.url} alt={title} width={image.width} height={image.height} />
      <span className="video-play" aria-hidden="true">
        {state === 'loading' ? <Loader2 size={22} className="spin" /> : <Play size={22} fill="currentColor" />}
      </span>
      {image.video && <VideoBadge video={image.video} />}
    </button>
  );
}
