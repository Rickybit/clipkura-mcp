/**
 * Drains the queue of images to describe, one item at a time. Runs inside the REST server; the CLI uses processNext()
 * for backfills. An item's images go to the ENRICH_* model a few per call, with a pause between calls. When the API
 * says there were too many requests (HTTP 429), the item goes back without counting as a failure, and the worker waits
 * longer each time (up to 15 minutes).
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { IMAGES_PER_REQUEST } from '../db/repos/image-descriptions.js';
import type { VaultRepository } from '../db/vault.js';
import { EnrichmentApiError, type ChatFn } from './client.js';
import {
  buildImageDescriptionMessages,
  composeImageDescription,
  parseImageDescription,
  type ImageDescriptionPart,
} from './imageDescriptionPrompt.js';

/** GIF is left out: not every model that reads images takes it. */
const MIME_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const FIRST_WAIT_MS = 30_000;
const MAX_WAIT_MS = 15 * 60_000;

/** Pause between calls: requests in quick succession are refused by Sakura AI Engine. */
export const DEFAULT_REQUEST_GAP_MS = 5_000;

export interface ImageDescriptionWorkerOptions {
  model: string;
  mediaDir: string;
  pollIntervalMs: number;
  requestGapMs?: number;
  log?: (message: string) => void;
  now?: () => number;
}

export type DescribeOutcome =
  | { status: 'idle' }
  /** images: how many were described (0 when the item has none the model can read). */
  | { status: 'done'; itemId: number; images: number }
  | { status: 'stale'; itemId: number }
  | { status: 'rate_limited'; itemId: number; waitMs: number }
  | { status: 'failed'; itemId: number; error: string; willRetry: boolean };

class StoppedError extends Error {}

export class ImageDescriptionWorker {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;
  private stopped = false;
  private wake: (() => void) | null = null;
  private refusals = 0;
  private waitUntil = 0;
  private lastRequestAt = 0;

  constructor(
    private readonly repo: VaultRepository,
    private readonly chat: ChatFn,
    private readonly options: ImageDescriptionWorkerOptions
  ) {}

  private log(message: string): void {
    (this.options.log ?? console.log)(`[describe] ${message}`);
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  start(): void {
    this.stopped = false;
    const requeued = this.repo.imageDescriptions.requeueStale();
    if (requeued > 0) this.log(`re-queued ${requeued} item(s) left running by a previous process`);
    const tick = () => {
      if (this.stopped || this.running || this.now() < this.waitUntil) return;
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
    this.wake?.();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => {});
  }

  private async drain(): Promise<void> {
    while (!this.stopped) {
      // Summaries of new items share the API's limit and matter more; a backfill lets them go first.
      if (this.repo.enrichment.hasDueWork()) return;
      const outcome = await this.processNext();
      if (outcome.status === 'idle' || outcome.status === 'rate_limited') return;
    }
  }

  /** Waits, unless the worker is stopped meanwhile. */
  private async pause(ms: number): Promise<void> {
    if (ms <= 0 || this.stopped) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    this.wake = null;
  }

  /** Claims and describes the next due item. Never throws: failures are recorded on the item. */
  async processNext(): Promise<DescribeOutcome> {
    let itemId: number | null;
    try {
      itemId = this.repo.imageDescriptions.claimNext();
    } catch (err) {
      this.log(`could not read the queue: ${err instanceof Error ? err.message : String(err)}`);
      return { status: 'idle' };
    }
    if (itemId === null) return { status: 'idle' };

    try {
      const imageKey = this.repo.imageDescriptions.imageKey(itemId);
      const parts = await this.describe(itemId);
      if (parts === null) return { status: 'stale', itemId };
      const stored = this.repo.imageDescriptions.complete(itemId, {
        description: composeImageDescription(parts.done),
        model: this.options.model,
        imageKey,
      });
      if (!stored) {
        this.log(`#${itemId}: changed while the model was working; discarded`);
        return { status: 'stale', itemId };
      }
      this.log(`#${itemId}: described ${parts.images} image(s)`);
      return { status: 'done', itemId, images: parts.images };
    } catch (err) {
      return this.recordFailure(itemId, err);
    }
  }

  private recordFailure(itemId: number, err: unknown): DescribeOutcome {
    const error = err instanceof Error ? err.message : String(err);
    try {
      if (err instanceof StoppedError) {
        this.repo.imageDescriptions.release(itemId);
        return { status: 'stale', itemId };
      }
      if (err instanceof EnrichmentApiError && err.status === 429) {
        this.repo.imageDescriptions.release(itemId);
        const waitMs = Math.min(Math.max(FIRST_WAIT_MS * 2 ** this.refusals, err.retryAfterMs ?? 0), MAX_WAIT_MS);
        this.refusals += 1;
        this.waitUntil = this.now() + waitMs;
        this.log(`#${itemId}: the API asked to slow down; waiting ${Math.round(waitMs / 1000)} s`);
        return { status: 'rate_limited', itemId, waitMs };
      }
      const willRetry = this.repo.imageDescriptions.fail(itemId, error) === 'pending';
      this.log(`#${itemId}: failed (${error})${willRetry ? '; will retry' : ''}`);
      return { status: 'failed', itemId, error, willRetry };
    } catch (dbErr) {
      this.log(`#${itemId}: could not record the failure: ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`);
      return { status: 'failed', itemId, error, willRetry: false };
    }
  }

  /** null: the item was deleted. */
  private async describe(itemId: number): Promise<{ done: ImageDescriptionPart[]; images: number } | null> {
    const item = this.repo.getItemById(itemId);
    if (!item) return null;
    const files = this.repo.media
      .storedImages(itemId)
      .map((image) => image.file)
      .filter((file) => /^items\/\d+\/[\w.-]+$/.test(file) && path.extname(file) in MIME_TYPES);

    const done: ImageDescriptionPart[] = [];
    for (let start = 0; start < files.length; start += IMAGES_PER_REQUEST) {
      const batch = files.slice(start, start + IMAGES_PER_REQUEST);
      const images = await Promise.all(
        batch.map(async (file) => {
          const bytes = await fs.readFile(path.join(this.options.mediaDir, file));
          return `data:${MIME_TYPES[path.extname(file)]};base64,${bytes.toString('base64')}`;
        })
      );
      const gap = this.options.requestGapMs ?? DEFAULT_REQUEST_GAP_MS;
      await this.pause(this.lastRequestAt + gap - this.now());
      if (this.stopped) throw new StoppedError();
      let answer: string;
      try {
        answer = await this.chat(
          buildImageDescriptionMessages({ item, images, first: start + 1, total: files.length }),
          { thinking: false }
        );
      } finally {
        this.lastRequestAt = this.now();
      }
      this.refusals = 0;
      done.push(parseImageDescription(answer, batch.length));
    }
    return { done, images: files.length };
  }
}
