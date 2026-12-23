import type { ItemImage, ItemVideo, VideoNotSaved } from '../../types.js';

/** One downloaded image as stored in item_media.images. */
export interface StoredImage {
  /** Relative to the media directory, e.g. items/12/1.jpg */
  file: string;
  sourceUrl: string;
  width: number | null;
  height: number | null;
  /** Set when the image is the poster of a video. */
  video?: StoredVideo;
}

export interface StoredVideo {
  /** The small copy, relative to the media directory; null when none was saved. */
  file: string | null;
  notSaved: VideoNotSaved | null;
  seconds: number | null;
  /** The best quality on X, for reading it closely while the post is still there. */
  bestUrl: string | null;
}

const FILE = /^items\/\d+\/[\w.-]+$/;

function toItemVideo(video: Partial<StoredVideo>): ItemVideo {
  const file = typeof video.file === 'string' && FILE.test(video.file) ? video.file : null;
  return {
    url: file ? `/media/${file}` : null,
    notSaved: file ? null : (video.notSaved ?? 'failed'),
    seconds: typeof video.seconds === 'number' ? video.seconds : null,
  };
}

/** Builds the public view of stored images (served under /media/). */
export function toItemImages(raw: string | null | undefined): ItemImage[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: ItemImage[] = [];
  for (const entry of parsed as Array<Partial<StoredImage>>) {
    if (!entry || typeof entry.file !== 'string' || !FILE.test(entry.file)) continue;
    out.push({
      url: `/media/${entry.file}`,
      width: typeof entry.width === 'number' ? entry.width : null,
      height: typeof entry.height === 'number' ? entry.height : null,
      ...(entry.video ? { video: toItemVideo(entry.video) } : {}),
    });
  }
  return out;
}
