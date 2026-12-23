/** Videos of X posts: what a route says about one becomes a media item whose picture is the video's poster. */
import type { FetchedVideo, TweetMediaItem } from '../types.js';
import { photoItem } from './posts.js';

interface RawVariant {
  url?: unknown;
  /** fxtwitter, then the X API. */
  bitrate?: unknown;
  bit_rate?: unknown;
}

/**
 * Only MP4 files on X's own video host are kept: the addresses may come from
 * a third party (fxtwitter), and the image worker downloads them later.
 */
function isXVideoFile(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname === 'video.twimg.com' && u.pathname.endsWith('.mp4');
  } catch {
    return false;
  }
}

/** Null when there is no poster or no MP4 to be had. */
export function videoItem(input: {
  poster: unknown;
  variants: unknown;
  seconds: unknown;
  width?: unknown;
  height?: unknown;
}): TweetMediaItem | null {
  if (typeof input.poster !== 'string' || !input.poster || !Array.isArray(input.variants)) return null;
  const files: FetchedVideo['files'] = [];
  for (const v of input.variants as Array<RawVariant | null>) {
    if (!isXVideoFile(v?.url)) continue;
    const bitrate = [v.bitrate, v.bit_rate].find((b): b is number => typeof b === 'number' && b >= 0) ?? 0;
    files.push({ url: v.url, bitrate });
  }
  if (files.length === 0) return null;
  files.sort((a, b) => a.bitrate - b.bitrate);
  const seconds = typeof input.seconds === 'number' && input.seconds > 0 ? input.seconds : null;
  return {
    ...photoItem(input.poster, input.width, input.height),
    type: 'video',
    video: { seconds, files },
  };
}
