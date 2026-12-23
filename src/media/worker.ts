/**
 * Downloads the images of saved posts and pages, one item at a time. Runs
 * inside the REST server (the long-lived process); other processes only add
 * items to the queue (item_media).
 *
 * Image URLs come from the metadata a capture stored (rawMetadata.images), or,
 * for items saved without it (MCP saves, imports, older items), from fetching
 * the item's URL again. An X post saved as text only (oEmbed) whose photos
 * were left out is read again too, when the server has the X API or fxtwitter
 * to get them (fxtwitter not for a post whose capture turned it off). Every download goes through safeFetch, so the same
 * private-address and redirect checks as page fetches apply, and only JPEG,
 * PNG, GIF and WebP files (checked by their first bytes, never SVG) are kept.
 *
 * A video of an X post is kept as its poster, and as a small MP4 copy when the
 * server saves videos and it is short enough. The copy is a help, not the
 * point: when only that fails, the item still counts as done.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { VaultRepository } from '../db/vault.js';
import { smallVideoFile } from '../core/media.js';
import type { StoredImage, StoredVideo } from '../db/repos/media-images.js';
import { safeFetch, type SafeFetchOptions, type SafeFetchResponse } from '../fetchers/ssrf.js';
import type { FetchedImage, FetchedVideo } from '../fetchers/types.js';
import type { VideoSaving } from '../types.js';
import { collectFetchedImages, MAX_ITEM_IMAGES, textOnlyXPhotos, videosNeverRead, type FetchTarget } from '../services/capture.js';
import { fetchUrlSmart } from '../fetchers/index.js';

export type ImageHttp = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResponse>;

export interface MediaWorkerOptions {
  mediaDir: string;
  pollIntervalMs: number;
  /** Pause between items, to stay polite to X and other sites during a backfill. */
  delayBetweenItemsMs?: number;
  allowFxTwitterFallback?: boolean;
  /** Set, X posts saved without their photo URLs are read again through the X API (billed per post). */
  xApiBearerToken?: string;
  /** Keep small copies of videos; left out, only their posters. */
  videos?: VideoSaving;
  fetchTarget?: FetchTarget;
  http?: ImageHttp;
  log?: (message: string) => void;
}

export type MediaProcessOutcome =
  | { status: 'idle' }
  | { status: 'done'; itemId: number; images: number }
  | { status: 'stale'; itemId: number }
  | { status: 'failed'; itemId: number; error: string; willRetry: boolean };

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 40 * 1024 * 1024;
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/** The file type by its magic bytes; null for anything else (SVG, HTML error pages, ...). */
export function sniffImageType(buf: Buffer): '.jpg' | '.png' | '.gif' | '.webp' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return '.png';
  }
  if (buf.length >= 6 && (buf.subarray(0, 6).toString('latin1') === 'GIF87a' || buf.subarray(0, 6).toString('latin1') === 'GIF89a')) {
    return '.gif';
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
    return '.webp';
  }
  return null;
}

/** An MP4 starts with a box called ftyp. */
function isMp4(buf: Buffer): boolean {
  return buf.length >= 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp';
}

/** rawMetadata can come from any MCP client, so only what has the right shape is taken. */
function videoFromMetadata(raw: unknown): FetchedVideo | null {
  const video = raw as Partial<FetchedVideo> | null | undefined;
  if (!video || !Array.isArray(video.files)) return null;
  const files = video.files.filter((f) => typeof f?.url === 'string' && typeof f.bitrate === 'number');
  return files.length > 0 ? { seconds: typeof video.seconds === 'number' ? video.seconds : null, files } : null;
}

/**
 * Images a capture recorded. Returns null when the item has no capture
 * metadata at all (so its URL must be fetched again), [] when the capture
 * found none.
 */
export function imagesFromMetadata(raw: Record<string, unknown> | null): FetchedImage[] | null {
  if (!raw || typeof raw.fetcher !== 'string') return null;
  if (!Array.isArray(raw.images)) return [];
  const out: FetchedImage[] = [];
  for (const entry of raw.images as Array<Record<string, unknown>>) {
    if (!entry || typeof entry.url !== 'string') continue;
    const image: FetchedImage = { url: entry.url };
    if (typeof entry.width === 'number' && typeof entry.height === 'number') {
      image.width = entry.width;
      image.height = entry.height;
    }
    const video = videoFromMetadata(entry.video);
    if (video) image.video = video;
    out.push(image);
    if (out.length >= MAX_ITEM_IMAGES) break;
  }
  return out;
}

function filesOf(images: StoredImage[]): string[] {
  return images.flatMap((image) => (image.video?.file ? [image.file, image.video.file] : [image.file]));
}

export class MediaWorker {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;
  private stopped = false;

  constructor(
    private readonly repo: VaultRepository,
    private readonly options: MediaWorkerOptions
  ) {}

  private log(message: string): void {
    (this.options.log ?? console.log)(`[images] ${message}`);
  }

  start(): void {
    this.stopped = false;
    const requeued = this.repo.media.requeueStale();
    if (requeued > 0) this.log(`re-queued ${requeued} item(s) left running by a previous process`);
    this.removeOrphanedDirs();
    const tick = () => {
      if (this.stopped || this.running) return;
      this.running = this.drain().finally(() => {
        this.running = null;
      });
    };
    this.timer = setInterval(tick, this.options.pollIntervalMs);
    this.timer.unref?.();
    tick();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => {});
  }

  private async drain(): Promise<void> {
    while (!this.stopped) {
      const outcome = await this.processNext();
      if (outcome.status === 'idle') return;
      const pause = this.options.delayBetweenItemsMs ?? 0;
      if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }

  /** Claims and processes the next due item. Never throws: failures are recorded on the item. */
  async processNext(): Promise<MediaProcessOutcome> {
    let claimed;
    try {
      claimed = this.repo.media.claimNext();
    } catch (err) {
      this.log(`could not read the queue: ${err instanceof Error ? err.message : String(err)}`);
      return { status: 'idle' };
    }
    if (!claimed) return { status: 'idle' };
    const { itemId } = claimed;

    let written: StoredImage[] = [];
    try {
      const item = this.repo.getItemById(itemId);
      if (!item) return { status: 'stale', itemId };
      if (!item.url) {
        this.repo.media.complete(itemId, []);
        return { status: 'done', itemId, images: 0 };
      }

      let candidates = imagesFromMetadata(item.rawMetadata);
      const textOnly = textOnlyXPhotos(item.rawMetadata);
      const allowFxTwitterFallback = Boolean(this.options.allowFxTwitterFallback) && item.rawMetadata?.fxtwitterDeclined !== true;
      const canReread = Boolean(this.options.xApiBearerToken) || allowFxTwitterFallback;
      const url = item.url;
      const reread = async () => {
        const fetchTarget = this.options.fetchTarget ?? fetchUrlSmart;
        const fetched = await fetchTarget(url, {
          mode: 'post',
          allowFxTwitterFallback,
          xApiBearerToken: this.options.xApiBearerToken,
          totalTimeoutMs: 60_000,
        });
        return collectFetchedImages(fetched);
      };
      if (candidates === null || (textOnly !== null && canReread)) {
        candidates = await reread();
      } else if (canReread && videosNeverRead(item.rawMetadata)) {
        // The photos are known (a thread's too, which this reads only one post of): only videos are added.
        try {
          const videos = (await reread()).filter((image) => image.video);
          candidates = [...candidates.slice(0, MAX_ITEM_IMAGES - videos.length), ...videos];
        } catch (err) {
          this.log(`#${itemId}: could not look for videos: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      const { images, failures } = await this.download(itemId, candidates);
      written = images;
      if (candidates.length > 0 && images.length === 0) {
        throw new Error(`could not download any of ${candidates.length} image(s): ${failures[0] ?? 'unknown error'}`);
      }

      if (!this.repo.media.complete(itemId, images)) {
        this.removeFiles(images);
        this.log(`#${itemId}: re-queued or deleted while downloading; discarded`);
        return { status: 'stale', itemId };
      }
      this.removeUnreferenced(itemId, images);
      try {
        this.repo.requestImageDescription(itemId);
      } catch (err) {
        // The images are saved; only their description is missing, which the backfill picks up.
        this.log(`#${itemId}: could not queue the description: ${err instanceof Error ? err.message : String(err)}`);
      }
      this.log(`#${itemId}: ${images.length} image(s)${failures.length ? `, ${failures.length} failed` : ''}`);
      return { status: 'done', itemId, images: images.length };
    } catch (err) {
      this.removeFiles(written);
      const error = err instanceof Error ? err.message : String(err);
      let next: string | null = null;
      try {
        next = this.repo.media.fail(itemId, error);
      } catch (dbErr) {
        this.log(`#${itemId}: could not record the failure: ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`);
      }
      const willRetry = next === 'pending';
      this.log(`#${itemId}: failed (${error})${willRetry ? '; will retry' : ''}`);
      return { status: 'failed', itemId, error, willRetry };
    }
  }

  private itemDir(itemId: number): string {
    return path.join(this.options.mediaDir, 'items', String(itemId));
  }

  private async download(
    itemId: number,
    candidates: FetchedImage[]
  ): Promise<{ images: StoredImage[]; failures: string[] }> {
    const http = this.options.http ?? safeFetch;
    const images: StoredImage[] = [];
    const failures: string[] = [];
    // A new name per fetch, so browsers never show a cached older image under the same URL.
    const stamp = randomBytes(4).toString('hex');
    for (const candidate of candidates.slice(0, MAX_ITEM_IMAGES)) {
      try {
        const res = await http(candidate.url, {
          headers: { 'user-agent': USER_AGENT, accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5' },
          timeoutMs: 30_000,
          maxBytes: MAX_IMAGE_BYTES,
        });
        if (!res.ok) {
          failures.push(`HTTP ${res.status}`);
          continue;
        }
        const ext = sniffImageType(res.buffer);
        if (!ext) {
          failures.push('not a JPEG, PNG, GIF or WebP image');
          continue;
        }
        const name = `${images.length + 1}-${stamp}${ext}`;
        const dir = this.itemDir(itemId);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, name), res.buffer);
        images.push({
          file: `items/${itemId}/${name}`,
          sourceUrl: candidate.url,
          width: candidate.width ?? null,
          height: candidate.height ?? null,
        });
        if (candidate.video) {
          const copy = await this.copyVideo(candidate.video, path.join(dir, `${images.length}-${stamp}.mp4`));
          if (copy.error) failures.push(`video: ${copy.error}`);
          images[images.length - 1].video = {
            file: copy.notSaved ? null : `items/${itemId}/${images.length}-${stamp}.mp4`,
            notSaved: copy.notSaved,
            seconds: candidate.video.seconds,
            bestUrl: candidate.video.files.at(-1)?.url ?? null,
          };
        }
      } catch (err) {
        failures.push(err instanceof Error ? err.message : String(err));
      }
    }
    return { images, failures };
  }

  /** Writes the small copy of a video to a file, or says why there is none. Never throws. */
  private async copyVideo(
    video: FetchedVideo,
    file: string
  ): Promise<{ notSaved: StoredVideo['notSaved']; error?: string }> {
    const saving = this.options.videos;
    if (!saving?.enabled) return { notSaved: 'off' };
    if (video.seconds !== null && video.seconds > saving.maxSeconds) return { notSaved: 'long' };
    try {
      const url = smallVideoFile(video.files);
      if (!url) return { notSaved: 'failed', error: 'no file' };
      const res = await (this.options.http ?? safeFetch)(url, {
        headers: { 'user-agent': USER_AGENT, accept: 'video/mp4' },
        timeoutMs: 120_000,
        maxBytes: MAX_VIDEO_BYTES,
      });
      if (!res.ok) return { notSaved: 'failed', error: `HTTP ${res.status}` };
      if (!isMp4(res.buffer)) return { notSaved: 'failed', error: 'not an MP4 file' };
      fs.writeFileSync(file, res.buffer);
      return { notSaved: null };
    } catch (err) {
      return { notSaved: 'failed', error: err instanceof Error ? err.message : String(err) };
    }
  }

  private removeFiles(images: StoredImage[]): void {
    for (const file of filesOf(images)) {
      try {
        fs.rmSync(path.join(this.options.mediaDir, file), { force: true });
      } catch {
        // best effort
      }
    }
  }

  /** Deletes files of earlier fetches of this item that the new result no longer lists. */
  private removeUnreferenced(itemId: number, keep: StoredImage[]): void {
    const dir = this.itemDir(itemId);
    const keepNames = new Set(filesOf(keep).map((file) => path.basename(file)));
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (keepNames.has(name)) continue;
      try {
        fs.rmSync(path.join(dir, name), { force: true });
      } catch {
        // best effort
      }
    }
    if (keep.length === 0) {
      try {
        fs.rmdirSync(dir);
      } catch {
        // not empty or already gone
      }
    }
  }

  /** Removes image folders of items that were deleted (by any process) since the last start. */
  private removeOrphanedDirs(): void {
    const root = path.join(this.options.mediaDir, 'items');
    let names: string[];
    try {
      names = fs.readdirSync(root);
    } catch {
      return;
    }
    const ids = names.filter((name) => /^\d+$/.test(name)).map(Number);
    const existing = this.repo.items.getItemsByIds(ids);
    let removed = 0;
    for (const id of ids) {
      if (existing.has(id)) continue;
      const name = String(id);
      try {
        fs.rmSync(path.join(root, name), { recursive: true, force: true });
        removed += 1;
      } catch {
        // best effort
      }
    }
    if (removed > 0) this.log(`removed images of ${removed} deleted item(s)`);
  }
}
