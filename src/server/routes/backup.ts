/** Import, export and SQLite snapshots. */
import fs from 'node:fs';
import path from 'node:path';
import type { Hono } from 'hono';
import { findInvalidImportItem, normalizeImportPayload } from '../../services/import-payload.js';
import { MAX_IMPORT_BODY_BYTES, parseJsonWithLimit } from '../http.js';
import type { RouteContext } from './context.js';

export function registerBackupRoutes(app: Hono, { repo, config }: RouteContext): void {
  // --- Backup, Snapshot, Import & Export -------------------------------------
  app.post('/api/import', async (c) => {
    const body = await parseJsonWithLimit(c, MAX_IMPORT_BODY_BYTES);
    if (!body || typeof body !== 'object') {
      return c.json({ error: 'Invalid backup payload' }, 400);
    }
    // Options only exist on the { data, autoLink, ... } envelope the web UI sends.
    const raw = (Array.isArray(body) ? {} : body) as Record<string, unknown>;
    const payload = normalizeImportPayload(Array.isArray(body) ? body : (raw.data ?? raw));
    if (!payload) {
      return c.json({ error: 'Invalid export JSON: expected an items array (or a bare array of items)' }, 400);
    }
    const invalid = findInvalidImportItem(payload.items);
    if (invalid) {
      return c.json({ error: `Invalid export JSON: item ${invalid.index + 1} ${invalid.reason}` }, 400);
    }
    const result = repo.importBackup(payload, {
      autoLink: typeof raw.autoLink === 'boolean' ? raw.autoLink : undefined,
      bootstrapProjects: typeof raw.bootstrapProjects === 'boolean' ? raw.bootstrapProjects : false,
      preserveIds: typeof raw.preserveIds === 'boolean' ? raw.preserveIds : undefined,
    });
    return c.json({ ok: true, ...result, stats: repo.getStats() });
  });

  app.get('/api/export', (c) => {
    const format = (c.req.query('format') || 'v2').trim().toLowerCase();
    if (format === 'legacy') {
      const data = repo.exportLegacyJson();
      return c.json(data, 200, {
        'content-disposition': `attachment; filename="clipkura-legacy-${data.exportedAt}.json"`,
      });
    }
    if (format === 'v2') {
      const data = repo.exportFullJson();
      const dateTag = data.exportedAt.slice(0, 10);
      return c.json(data, 200, {
        'content-disposition': `attachment; filename="clipkura-v2-${dateTag}.json"`,
      });
    }
    return c.json({ error: 'Invalid export format; expected "v2" or "legacy"' }, 400);
  });

  app.post('/api/backup/snapshot', (c) => {
    const baseDataDir =
      config.dbPath === ':memory:'
        ? path.resolve(config.packageRoot, 'data')
        : path.dirname(path.resolve(config.dbPath));
    const backupsDir = path.join(baseDataDir, 'backups');
    const createdAt = new Date().toISOString();
    const stamp = createdAt.replace(/[:.]/g, '-');
    const destPath = path.join(backupsDir, `vault-${stamp}.db`);
    const snapshotPath = repo.createSnapshot(destPath);
    const sizeBytes = fs.statSync(snapshotPath).size;
    return c.json(
      {
        ok: true,
        path: snapshotPath,
        filename: path.basename(snapshotPath),
        sizeBytes,
        createdAt,
      },
      201
    );
  });
}
