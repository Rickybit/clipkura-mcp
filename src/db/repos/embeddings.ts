import type { EmbeddingSource } from '../../embedding/text.js';
import { BaseRepository } from './base.js';

/** An item's text as AI search reads it, with what its stored vector (if any) was made from. */
export interface EmbeddingCandidate extends EmbeddingSource {
  storedModel: string | null;
  storedHash: string | null;
}

export interface StoredVectors {
  itemIds: number[];
  vectors: Float32Array[];
}

/** Bytes of body read per item; the text sent is cut much shorter anyway (EMBED_MAX_INPUT_CHARS). */
const MAX_BODY_CHARS = 8000;

/** Vectors of items for AI search (schema v9). */
export class EmbeddingRepository extends BaseRepository {
  /** Every item with its text and the stored vector's model and hash; the caller decides which are out of date. */
  listCandidates(): EmbeddingCandidate[] {
    const rows = this.db
      .prepare(
        `SELECT i.id, i.title, substr(i.body, 1, ${MAX_BODY_CHARS}) AS body, i.memo, e.summary AS summary, d.description AS image_description,
                (SELECT GROUP_CONCAT(t.name, char(31)) FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id) AS tags,
                v.model AS stored_model, v.text_hash AS stored_hash
         FROM items i
         LEFT JOIN item_enrichments e ON e.item_id = i.id
         LEFT JOIN item_image_descriptions d ON d.item_id = i.id
         LEFT JOIN item_embeddings v ON v.item_id = i.id
         ORDER BY i.id DESC`
      )
      .all() as Array<{
      id: number;
      title: string;
      body: string | null;
      memo: string | null;
      summary: string | null;
      image_description: string | null;
      tags: string | null;
      stored_model: string | null;
      stored_hash: string | null;
    }>;
    return rows.map((r) => ({
      id: Number(r.id),
      title: r.title,
      body: r.body ?? '',
      memo: r.memo,
      summary: r.summary,
      imageDescription: r.image_description,
      tags: r.tags ? r.tags.split('\u001f').sort() : [],
      storedModel: r.stored_model,
      storedHash: r.stored_hash,
    }));
  }

  /** Stores (or replaces) an item's vector. Does nothing when the item was deleted meanwhile. */
  save(itemId: number, model: string, textHash: string, vector: Float32Array, now = new Date()): void {
    this.db
      .prepare(
        `INSERT INTO item_embeddings (item_id, model, text_hash, dims, vector, updated_at)
         SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM items WHERE id = ?)
         ON CONFLICT(item_id) DO UPDATE SET
           model = excluded.model, text_hash = excluded.text_hash, dims = excluded.dims,
           vector = excluded.vector, updated_at = excluded.updated_at`
      )
      .run(
        itemId,
        model,
        textHash,
        vector.length,
        new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength),
        now.toISOString(),
        itemId
      );
  }

  /** Changes whenever a vector of this model is added, replaced or deleted (with its item); for caching. */
  signature(model: string): string {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n, MAX(updated_at) AS last, COALESCE(SUM(item_id), 0) AS ids FROM item_embeddings WHERE model = ?')
      .get(model) as { n: number; last: string | null; ids: number };
    return `${row.n}:${row.last ?? ''}:${row.ids}`;
  }

  /** All vectors of this model with the given length. */
  loadVectors(model: string, dims: number): StoredVectors {
    const rows = this.db
      .prepare('SELECT item_id, vector FROM item_embeddings WHERE model = ? AND dims = ? ORDER BY item_id')
      .all(model, dims) as Array<{ item_id: number; vector: Uint8Array }>;
    const itemIds: number[] = [];
    const vectors: Float32Array[] = [];
    for (const r of rows) {
      // Copied into a buffer of its own: the BLOB's bytes need not be aligned for float32.
      const bytes = Uint8Array.from(r.vector);
      if (bytes.byteLength !== dims * 4) continue;
      itemIds.push(Number(r.item_id));
      vectors.push(new Float32Array(bytes.buffer));
    }
    return { itemIds, vectors };
  }

  countByModel(model: string): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM item_embeddings WHERE model = ?').get(model) as { n: number };
    return Number(row.n);
  }
}
