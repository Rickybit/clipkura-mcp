import type { ItemMediaQueueStats, ItemMediaStatus } from '../../types.js';
import { BaseRepository } from './base.js';

import type { StoredImage } from './media-images.js';

export { toItemImages, type StoredImage } from './media-images.js';

export interface ClaimedMedia {
  itemId: number;
  attempts: number;
}

/** Retry delays after a failed attempt: 5 min, then 1 hour; the third failure is final. */
const RETRY_DELAYS_MS = [5 * 60_000, 60 * 60_000];
export const MAX_MEDIA_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

const MAX_ERROR_CHARS = 500;

/** Which ways of reading X the server has, for posts saved as text only (see textOnlyXPhotos). */
export interface XRereadRoutes {
  xApi: boolean;
  fxtwitter: boolean;
}

/**
 * An item_media row (m) that is done without images, for an X post saved as
 * text only whose photos were left out, which the server can now read again.
 * Binds two booleans (1/0): the X API, then fxtwitter. Mirrors textOnlyXPhotos.
 */
const TEXT_ONLY_X_PHOTOS = `m.status = 'done' AND m.images = '[]' AND EXISTS (
  SELECT 1 FROM items x WHERE x.id = m.item_id
    AND json_valid(x.raw_metadata)
    AND json_extract(x.raw_metadata, '$.fetcher') = 'x_thread'
    AND json_extract(x.raw_metadata, '$.source') = 'oembed'
    AND json_extract(x.raw_metadata, '$.images') IS NULL
    AND json_extract(x.raw_metadata, '$.diagnostics.photosLeftOut') > 0
    AND (? OR (? AND json_extract(x.raw_metadata, '$.fxtwitterDeclined') IS NULL)))`;

const routeParams = (routes?: XRereadRoutes): [number, number] => [routes?.xApi ? 1 : 0, routes?.fxtwitter ? 1 : 0];

/**
 * Queue and results of image downloads. Like the AI enrichment queue it lives
 * in the database, so items saved by any process (REST, stdio MCP, CLI) are
 * picked up by the server, which runs the worker. Each item is fetched once;
 * re-fetching is an explicit request (refresh, backfill of failed items).
 */
export class MediaRepository extends BaseRepository {
  /** Queues an item unless it already has a row (fetched, queued or given up). Returns whether it queued. */
  enqueueIfNew(itemId: number, now: string = new Date().toISOString()): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO item_media (item_id, status, attempts, requested_at)
         SELECT id, 'pending', 0, ? FROM items WHERE id = ? AND url IS NOT NULL AND url != ''
         ON CONFLICT(item_id) DO NOTHING`
      )
      .run(now, itemId);
    return Number(result.changes) > 0;
  }

  /** Queues an item again (the drawer's "fetch images again"). Returns false for an item without a URL. */
  enqueue(itemId: number, now: string = new Date().toISOString()): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO item_media (item_id, status, attempts, requested_at)
         SELECT id, 'pending', 0, ? FROM items WHERE id = ? AND url IS NOT NULL AND url != ''
         ON CONFLICT(item_id) DO UPDATE SET
           status = 'pending',
           attempts = 0,
           error = NULL,
           requested_at = excluded.requested_at,
           next_attempt_at = NULL,
           started_at = NULL`
      )
      .run(now, itemId);
    return Number(result.changes) > 0;
  }

  /**
   * Queues every item with a URL that was never fetched, plus failed ones,
   * plus X posts saved as text only whose photos the server can now read
   * (routes). Sample items are left alone. Returns how many were queued.
   */
  enqueueMissing(now: string = new Date().toISOString(), routes?: XRereadRoutes): number {
    const result = this.db
      .prepare(
        `INSERT INTO item_media (item_id, status, attempts, requested_at)
         SELECT i.id, 'pending', 0, ?
         FROM items i
         WHERE i.url IS NOT NULL AND i.url != ''
           AND NOT EXISTS (SELECT 1 FROM sample_items s WHERE s.item_id = i.id)
         ORDER BY i.id DESC
         ON CONFLICT(item_id) DO UPDATE SET
           status = 'pending',
           attempts = 0,
           error = NULL,
           requested_at = excluded.requested_at,
           next_attempt_at = NULL,
           started_at = NULL
         WHERE item_media.status = 'failed'
           OR EXISTS (SELECT 1 FROM item_media m WHERE m.item_id = item_media.item_id AND ${TEXT_ONLY_X_PHOTOS})`
      )
      .run(now, ...routeParams(routes));
    return Number(result.changes);
  }

  /** Takes the oldest due pending item, or null when the queue is empty. */
  claimNext(now: string = new Date().toISOString()): ClaimedMedia | null {
    const row = this.db
      .prepare(
        `UPDATE item_media
         SET status = 'running', started_at = ?, attempts = attempts + 1
         WHERE item_id = (
           SELECT item_id FROM item_media
           WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
           ORDER BY requested_at ASC, item_id ASC
           LIMIT 1
         ) AND status = 'pending'
         RETURNING item_id, attempts`
      )
      .get(now, now) as { item_id: number; attempts: number } | undefined;
    return row ? { itemId: Number(row.item_id), attempts: Number(row.attempts) } : null;
  }

  /** Puts rows left 'running' by a process that died back in the queue (worker startup only). */
  requeueStale(): number {
    const result = this.db
      .prepare(`UPDATE item_media SET status = 'pending', started_at = NULL WHERE status = 'running'`)
      .run();
    return Number(result.changes);
  }

  /**
   * Stores the downloaded images. Returns false (storing nothing) when the row
   * was re-queued or deleted meanwhile; the caller then removes the files it wrote.
   */
  complete(itemId: number, images: StoredImage[], now: string = new Date().toISOString()): boolean {
    const result = this.db
      .prepare(
        `UPDATE item_media
         SET status = 'done', images = ?, error = NULL, completed_at = ?, next_attempt_at = NULL
         WHERE item_id = ? AND status = 'running'`
      )
      .run(JSON.stringify(images), now, itemId);
    return Number(result.changes) > 0;
  }

  /** Records a failed attempt: back to the queue with a delay, or 'failed' after the last attempt. */
  fail(itemId: number, message: string, nowMs: number = Date.now()): ItemMediaStatus | null {
    const row = this.db
      .prepare(`SELECT attempts FROM item_media WHERE item_id = ? AND status = 'running'`)
      .get(itemId) as { attempts: number } | undefined;
    if (!row) return null;
    const attempts = Number(row.attempts);
    const error = message.slice(0, MAX_ERROR_CHARS);
    if (attempts >= MAX_MEDIA_ATTEMPTS) {
      this.db
        .prepare(
          `UPDATE item_media SET status = 'failed', error = ?, completed_at = ?, next_attempt_at = NULL
           WHERE item_id = ? AND status = 'running'`
        )
        .run(error, new Date(nowMs).toISOString(), itemId);
      return 'failed';
    }
    const delay = RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)];
    this.db
      .prepare(
        `UPDATE item_media SET status = 'pending', error = ?, next_attempt_at = ?, started_at = NULL
         WHERE item_id = ? AND status = 'running'`
      )
      .run(error, new Date(nowMs + delay).toISOString(), itemId);
    return 'pending';
  }

  /** The files currently recorded for an item (to clean up before replacing or deleting them). */
  storedImages(itemId: number): StoredImage[] {
    const row = this.db.prepare(`SELECT images FROM item_media WHERE item_id = ?`).get(itemId) as
      | { images: string }
      | undefined;
    if (!row) return [];
    try {
      const parsed = JSON.parse(row.images) as unknown;
      return Array.isArray(parsed) ? (parsed as StoredImage[]) : [];
    } catch {
      return [];
    }
  }

  getStatus(itemId: number): { status: ItemMediaStatus; error: string | null } | null {
    const row = this.db.prepare(`SELECT status, error FROM item_media WHERE item_id = ?`).get(itemId) as
      | { status: ItemMediaStatus; error: string | null }
      | undefined;
    return row ? { status: row.status, error: row.error ?? null } : null;
  }

  /** routes: X posts saved as text only count as missing while the server can read their photos. */
  stats(enabled: boolean, routes?: XRereadRoutes): ItemMediaQueueStats {
    const counts = { pending: 0, running: 0, done: 0, failed: 0 };
    const rows = this.db.prepare(`SELECT status, COUNT(*) AS cnt FROM item_media GROUP BY status`).all() as Array<{
      status: ItemMediaStatus;
      cnt: number;
    }>;
    for (const r of rows) counts[r.status] = Number(r.cnt);
    const missing = Number(
      (
        this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM items i
             WHERE i.url IS NOT NULL AND i.url != ''
               AND NOT EXISTS (SELECT 1 FROM item_media m WHERE m.item_id = i.id)
               AND NOT EXISTS (SELECT 1 FROM sample_items s WHERE s.item_id = i.id)`
          )
          .get() as { cnt: number }
      ).cnt
    );
    const textOnly = Number(
      (
        this.db
          .prepare(`SELECT COUNT(*) AS cnt FROM item_media m WHERE ${TEXT_ONLY_X_PHOTOS}`)
          .get(...routeParams(routes)) as { cnt: number }
      ).cnt
    );
    return { enabled, ...counts, missing: missing + textOnly };
  }
}
