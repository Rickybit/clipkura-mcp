/** Recognizing what an import file holds, shared by REST /api/import and `npm run seed`. */
import type { FullBackupV2Json, LegacyExportJson } from '../types.js';

const IMPORT_KINDS: ReadonlySet<string> = new Set(['tweet', 'article', 'idea']);

/**
 * Accepts a ClipKura export (legacy or full v2) or a bare JSON array of items
 * in the legacy item shape, which some tools write without the wrapper object.
 */
export function normalizeImportPayload(input: unknown): LegacyExportJson | FullBackupV2Json | null {
  if (Array.isArray(input)) {
    return { exportedAt: new Date().toISOString(), total: input.length, items: input, tags: [] };
  }
  if (!input || typeof input !== 'object') return null;
  const payload = input as LegacyExportJson | FullBackupV2Json;
  return Array.isArray(payload.items) ? payload : null;
}

/** The first item the import would choke on, so the error names it instead of failing mid-way. */
export function findInvalidImportItem(items: unknown[]): { index: number; reason: string } | null {
  for (let index = 0; index < items.length; index++) {
    const item = items[index] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { index, reason: 'is not an object' };
    if (typeof item.kind !== 'string' || !IMPORT_KINDS.has(item.kind)) {
      return { index, reason: 'has no valid kind (tweet, article or idea)' };
    }
    if (typeof item.title !== 'string' || !item.title.trim()) return { index, reason: 'has no title' };
    if (typeof item.body !== 'string') return { index, reason: 'has no body' };
    if (item.tags !== undefined && !(Array.isArray(item.tags) && item.tags.every((t) => typeof t === 'string'))) {
      return { index, reason: 'has tags that are not a list of strings' };
    }
  }
  return null;
}
