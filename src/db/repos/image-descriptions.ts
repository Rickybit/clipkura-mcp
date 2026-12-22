import type { ImageDescriptionStatus, ImageDescriptionStats, ItemImageDescription } from '../../types.js';
import type { VaultDb } from '../connection.js';
import { BaseRepository } from './base.js';
import type { ItemRepository } from './items.js';

/** Retry delays after a failed attempt: 5 min, then 1 hour; the third failure is final. */
const RETRY_DELAYS_MS = [5 * 60_000, 60 * 60_000];
export const MAX_DESCRIPTION_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

const MAX_ERROR_CHARS = 500;
export const MAX_DESCRIPTION_CHARS = 8000;

/** How many images one API call takes (Sakura AI Engine refuses more than 3). */
export const IMAGES_PER_REQUEST = 3;

/** An item (i) with downloaded images (m) that is the vault's own. */
const HAS_IMAGES = `m.status = 'done' AND m.images != '[]' AND json_valid(m.images)
  AND NOT EXISTS (SELECT 1 FROM sample_items s WHERE s.item_id = m.item_id)`;

const RESET_QUEUE_COLUMNS = `status = 'pending', attempts = 0, error = NULL, requested_at = excluded.requested_at,
  next_attempt_at = NULL, started_at = NULL`;

/**
 * Queue and results of the image descriptions (schema v13): text the AI writes about an item's images so that they
 * can be found by words. Kept apart from the user's memo. The user can rewrite one (edited_at), which the server then
 * never replaces by itself, or delete it ('excluded'), after which none is made until the user asks.
 */
export class ImageDescriptionRepository extends BaseRepository {
  constructor(
    db: VaultDb,
    private readonly items: ItemRepository
  ) {
    super(db);
  }

  /**
   * After an item's images were downloaded: queues it, unless the user wrote or deleted its description, or the
   * same pictures were described before (fetching again only gives the files new names). Returns whether it queued.
   */
  enqueueForImages(itemId: number, now: string = new Date().toISOString()): boolean {
    const key = this.imageKey(itemId);
    if (!key) {
      this.removeIfUnedited(itemId);
      return false;
    }
    const result = this.db
      .prepare(
        `INSERT INTO item_image_descriptions (item_id, status, attempts, requested_at)
         SELECT id, 'pending', 0, ? FROM items WHERE id = ?
         ON CONFLICT(item_id) DO UPDATE SET ${RESET_QUEUE_COLUMNS}
         WHERE item_image_descriptions.status != 'excluded'
           AND item_image_descriptions.edited_at IS NULL
           AND NOT (item_image_descriptions.status = 'done' AND item_image_descriptions.image_key IS ?)`
      )
      .run(now, itemId, key);
    return Number(result.changes) > 0;
  }

  /** Queues an item because the user asked, also one they deleted or rewrote. False when it has no images. */
  enqueue(itemId: number, now: string = new Date().toISOString()): boolean {
    if (!this.imageKey(itemId)) return false;
    this.db
      .prepare(
        `INSERT INTO item_image_descriptions (item_id, status, attempts, requested_at) VALUES (?, 'pending', 0, ?)
         ON CONFLICT(item_id) DO UPDATE SET ${RESET_QUEUE_COLUMNS}`
      )
      .run(itemId, now);
    return true;
  }

  /** Queues every item with images and no description yet, plus failed ones. Returns how many were queued. */
  enqueueMissing(now: string = new Date().toISOString()): number {
    const result = this.db
      .prepare(
        `INSERT INTO item_image_descriptions (item_id, status, attempts, requested_at)
         SELECT m.item_id, 'pending', 0, ? FROM item_media m WHERE ${HAS_IMAGES}
         ORDER BY m.item_id DESC
         ON CONFLICT(item_id) DO UPDATE SET ${RESET_QUEUE_COLUMNS}
         WHERE item_image_descriptions.status = 'failed'`
      )
      .run(now);
    return Number(result.changes);
  }

  /** Takes the oldest due pending item, or null when the queue is empty. */
  claimNext(now: string = new Date().toISOString()): number | null {
    const row = this.db
      .prepare(
        `UPDATE item_image_descriptions
         SET status = 'running', started_at = ?, attempts = attempts + 1
         WHERE item_id = (
           SELECT item_id FROM item_image_descriptions
           WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
           ORDER BY requested_at ASC, item_id DESC
           LIMIT 1
         ) AND status = 'pending'
         RETURNING item_id`
      )
      .get(now, now) as { item_id: number } | undefined;
    return row ? Number(row.item_id) : null;
  }

  /** Puts a claimed item back without counting the attempt (the API asked to slow down, or the server stops). */
  release(itemId: number): void {
    this.db
      .prepare(
        `UPDATE item_image_descriptions
         SET status = 'pending', started_at = NULL, attempts = MAX(attempts - 1, 0)
         WHERE item_id = ? AND status = 'running'`
      )
      .run(itemId);
  }

  /** Puts rows left 'running' by a process that died back in the queue (worker startup only). */
  requeueStale(): number {
    const result = this.db
      .prepare(`UPDATE item_image_descriptions SET status = 'pending', started_at = NULL WHERE status = 'running'`)
      .run();
    return Number(result.changes);
  }

  /**
   * Stores what the AI wrote. Returns false (storing nothing) when the row was re-queued, edited or deleted while the
   * model was working. imageKey is what imageKey() gave when the images were read.
   */
  complete(
    itemId: number,
    result: { description: string; model: string; imageKey: string | null },
    now: string = new Date().toISOString()
  ): boolean {
    return this.withTransaction(() => {
      const updated = this.db
        .prepare(
          `UPDATE item_image_descriptions
           SET status = 'done', description = ?, model = ?, image_key = ?, edited_at = NULL, error = NULL,
               completed_at = ?, next_attempt_at = NULL
           WHERE item_id = ? AND status = 'running'`
        )
        .run(result.description.slice(0, MAX_DESCRIPTION_CHARS), result.model, result.imageKey, now, itemId);
      if (Number(updated.changes) === 0) return false;
      this.items.syncFts(itemId);
      return true;
    });
  }

  /** Records a failed attempt: back to the queue with a delay, or 'failed' after the last attempt. */
  fail(itemId: number, message: string, nowMs: number = Date.now()): ImageDescriptionStatus | null {
    const row = this.db
      .prepare(`SELECT attempts FROM item_image_descriptions WHERE item_id = ? AND status = 'running'`)
      .get(itemId) as { attempts: number } | undefined;
    if (!row) return null;
    const attempts = Number(row.attempts);
    const final = attempts >= MAX_DESCRIPTION_ATTEMPTS;
    const delay = RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)];
    this.db
      .prepare(
        `UPDATE item_image_descriptions
         SET status = ?, error = ?, next_attempt_at = ?, completed_at = ?, started_at = NULL
         WHERE item_id = ? AND status = 'running'`
      )
      .run(
        final ? 'failed' : 'pending',
        message.slice(0, MAX_ERROR_CHARS),
        final ? null : new Date(nowMs + delay).toISOString(),
        final ? new Date(nowMs).toISOString() : null,
        itemId
      );
    return final ? 'failed' : 'pending';
  }

  /** The user's own text for an item's images; the server does not replace it by itself. */
  setByUser(itemId: number, description: string, now: string = new Date().toISOString()): void {
    this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO item_image_descriptions (item_id, status, description, attempts, requested_at, completed_at, edited_at)
           VALUES (?, 'done', ?, 0, ?, ?, ?)
           ON CONFLICT(item_id) DO UPDATE SET
             status = 'done', description = excluded.description, edited_at = excluded.edited_at,
             completed_at = excluded.completed_at, attempts = 0, error = NULL, next_attempt_at = NULL, started_at = NULL`
        )
        .run(itemId, description.slice(0, MAX_DESCRIPTION_CHARS), now, now, now);
      this.items.syncFts(itemId);
    });
  }

  /** Deletes an item's description and keeps the server from making another until the user asks. */
  exclude(itemId: number, now: string = new Date().toISOString()): void {
    this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO item_image_descriptions (item_id, status, attempts, requested_at) VALUES (?, 'excluded', 0, ?)
           ON CONFLICT(item_id) DO UPDATE SET
             status = 'excluded', description = NULL, model = NULL, image_key = NULL, edited_at = NULL, attempts = 0,
             error = NULL, next_attempt_at = NULL, started_at = NULL, completed_at = NULL`
        )
        .run(itemId, now);
      this.items.syncFts(itemId);
    });
  }

  get(itemId: number): ItemImageDescription | null {
    const row = this.db
      .prepare(
        `SELECT status, description, model, error, edited_at FROM item_image_descriptions WHERE item_id = ?`
      )
      .get(itemId) as
      | { status: ImageDescriptionStatus; description: string | null; model: string | null; error: string | null; edited_at: string | null }
      | undefined;
    if (!row) return null;
    return {
      status: row.status,
      text: row.description || null,
      model: row.model,
      error: row.error,
      edited: row.edited_at !== null,
    };
  }

  stats(settings: Pick<ImageDescriptionStats, 'enabled' | 'disabledReason' | 'model'>): ImageDescriptionStats {
    const counts = { pending: 0, running: 0, done: 0, failed: 0, excluded: 0 };
    const rows = this.db
      .prepare(`SELECT status, COUNT(*) AS cnt FROM item_image_descriptions GROUP BY status`)
      .all() as Array<{ status: ImageDescriptionStatus; cnt: number }>;
    for (const r of rows) counts[r.status] = Number(r.cnt);
    const todo = this.db
      .prepare(
        `SELECT COUNT(*) AS items,
                COALESCE(SUM((json_array_length(m.images) + ${IMAGES_PER_REQUEST - 1}) / ${IMAGES_PER_REQUEST}), 0) AS requests
         FROM item_media m
         LEFT JOIN item_image_descriptions d ON d.item_id = m.item_id
         WHERE ${HAS_IMAGES} AND (d.item_id IS NULL OR d.status = 'failed')`
      )
      .get() as { items: number; requests: number };
    return { ...settings, ...counts, todo: Number(todo.items), todoRequests: Number(todo.requests) };
  }

  /** Which pictures an item has now, by where they came from; null when it has none. */
  imageKey(itemId: number): string | null {
    const row = this.db
      .prepare(
        `SELECT (SELECT GROUP_CONCAT(json_extract(j.value, '$.sourceUrl'), char(10)) FROM json_each(m.images) j) AS key
         FROM item_media m
         WHERE m.item_id = ? AND m.status = 'done' AND json_valid(m.images)`
      )
      .get(itemId) as { key: string | null } | undefined;
    return row?.key || null;
  }

  /** The pictures are gone (the post was edited): what the AI wrote about them goes too, the user's own text stays. */
  removeIfUnedited(itemId: number): void {
    this.withTransaction(() => {
      const res = this.db
        .prepare(
          `DELETE FROM item_image_descriptions WHERE item_id = ? AND edited_at IS NULL AND status != 'excluded'`
        )
        .run(itemId);
      if (Number(res.changes) > 0) this.items.syncFts(itemId);
    });
  }
}
