import type { ShareLink, ShareLinkStatus, ShareSourceType } from '../../types.js';
import { BaseRepository } from './base.js';

interface ShareRow {
  id: string;
  title: string;
  source_type: ShareSourceType;
  source_label: string;
  item_count: number;
  path: string;
  url: string;
  key: string;
  status: ShareLinkStatus;
  created_at: string;
  expires_at: string;
  removed_at: string | null;
  last_error: string | null;
}

export interface NewShareRecord {
  id: string;
  title: string;
  sourceType: ShareSourceType;
  sourceLabel: string;
  itemCount: number;
  path: string;
  /** Page address without the key. */
  url: string;
  key: string;
  createdAt: string;
  expiresAt: string;
}

/** A share still on GitHub, as the cleanup needs it. */
export interface PublishedShare {
  id: string;
  path: string;
}

export class ShareRepository extends BaseRepository {
  insert(record: NewShareRecord): ShareLink {
    this.db
      .prepare(
        `INSERT INTO shares (id, title, source_type, source_label, item_count, path, url, key, status, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
      )
      .run(
        record.id,
        record.title,
        record.sourceType,
        record.sourceLabel,
        record.itemCount,
        record.path,
        record.url,
        record.key,
        record.createdAt,
        record.expiresAt
      );
    return this.get(record.id) as ShareLink;
  }

  get(id: string): ShareLink | null {
    const row = this.db.prepare(`SELECT * FROM shares WHERE id = ?`).get(id) as ShareRow | undefined;
    return row ? toShareLink(row) : null;
  }

  getPublished(id: string): PublishedShare | null {
    const row = this.db.prepare(`SELECT id, path FROM shares WHERE id = ? AND status = 'active'`).get(id) as
      | PublishedShare
      | undefined;
    return row ?? null;
  }

  /** Newest first; active ones before finished ones. */
  list(limit = 200): ShareLink[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM shares
         ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, created_at DESC
         LIMIT ?`
      )
      .all(limit) as unknown as ShareRow[];
    return rows.map(toShareLink);
  }

  /** Active shares whose end date has passed. */
  listDue(now: string): PublishedShare[] {
    return this.db
      .prepare(`SELECT id, path FROM shares WHERE status = 'active' AND expires_at <= ? ORDER BY expires_at`)
      .all(now) as unknown as PublishedShare[];
  }

  markRemoved(id: string, status: 'expired' | 'revoked', now: string): boolean {
    const res = this.db
      .prepare(
        `UPDATE shares SET status = ?, removed_at = ?, last_error = NULL WHERE id = ? AND status = 'active'`
      )
      .run(status, now, id);
    return Number(res.changes) > 0;
  }

  setError(id: string, message: string): void {
    this.db.prepare(`UPDATE shares SET last_error = ? WHERE id = ?`).run(message.slice(0, 500), id);
  }
}

function toShareLink(row: ShareRow): ShareLink {
  return {
    id: row.id,
    title: row.title,
    sourceType: row.source_type,
    sourceLabel: row.source_label,
    itemCount: Number(row.item_count),
    link: row.status === 'active' ? `${row.url}#${row.key}` : null,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    removedAt: row.removed_at,
    lastError: row.last_error,
  };
}
