/** Saving post photos (small size) under mediaDir/<post id>/. */
import path from 'node:path';
import type { TweetMediaItem } from '../types.js';
import { MEDIA_MAX_BYTES, MEDIA_MAX_FILES, USER_AGENT } from './constants.js';
import type { XThreadPorts } from './ports.js';
import { withMediaSize } from './posts.js';

/**
 * Downloads each photo once (an existing non-empty file is reused), sets
 * media.localPath, and returns notes about files it capped, skipped or failed.
 */
export async function downloadPostMedia(
  ports: XThreadPorts,
  items: Array<{ id: string; media: TweetMediaItem[] }>,
  mediaDir: string,
  deadline?: number
): Promise<string[]> {
  const { http, fs, clock } = ports;
  const notes: string[] = [];
  let count = 0;
  let failed = 0;
  let capped = false;
  let timedOut = false;

  for (const item of items) {
    if (!/^\d+$/.test(item.id)) {
      failed += item.media.length;
      continue;
    }
    for (let i = 0; i < item.media.length; i++) {
      if (count >= MEDIA_MAX_FILES) {
        capped = true;
        break;
      }
      if (deadline !== undefined && clock.now() >= deadline) {
        timedOut = true;
        break;
      }
      const m = item.media[i];
      let ext = '.jpg';
      try {
        const extMatch = path.extname(new URL(m.url).pathname).toLowerCase();
        if (['.jpg', '.jpeg', '.png', '.webp'].includes(extMatch)) {
          ext = extMatch;
        }
      } catch {
        failed += 1;
        continue;
      }
      const localPath = path.join(mediaDir, item.id, `${i + 1}-small${ext}`);

      const existingSize = fs.fileSize(localPath);
      if (existingSize === null || existingSize === 0) {
        try {
          const timeoutMs =
            deadline !== undefined ? Math.min(30_000, Math.max(1, deadline - clock.now())) : 30_000;
          const res = await http(withMediaSize(m.url, 'small'), {
            headers: { 'user-agent': USER_AGENT, accept: 'image/*,*/*' },
            timeoutMs,
            maxBytes: MEDIA_MAX_BYTES,
          });
          if (!res.ok) {
            failed += 1;
            continue;
          }
          const buf = res.buffer;
          if (buf.length === 0 || buf.length > MEDIA_MAX_BYTES) {
            failed += 1;
            continue;
          }
          fs.mkdirp(path.dirname(localPath));
          fs.writeFile(localPath, buf);
        } catch {
          failed += 1;
          continue;
        }
      }
      m.localPath = localPath;
      count += 1;
    }
    if (capped || timedOut) break;
  }

  if (capped) {
    notes.push(`media download stopped after ${MEDIA_MAX_FILES} files (run cap).`);
  }
  if (timedOut) {
    notes.push('media download stopped early after reaching total timeout.');
  }
  if (failed > 0) {
    notes.push(`${failed} image(s) could not be downloaded.`);
  }
  return notes;
}
