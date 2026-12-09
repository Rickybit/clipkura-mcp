import type { ItemImage } from '../../types.js';

/** One downloaded image as stored in item_media.images. */
export interface StoredImage {
  /** Relative to the media directory, e.g. items/12/1.jpg */
  file: string;
  sourceUrl: string;
  width: number | null;
  height: number | null;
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
    if (!entry || typeof entry.file !== 'string' || !/^items\/\d+\/[\w.-]+$/.test(entry.file)) continue;
    out.push({
      url: `/media/${entry.file}`,
      width: typeof entry.width === 'number' ? entry.width : null,
      height: typeof entry.height === 'number' ? entry.height : null,
    });
  }
  return out;
}
