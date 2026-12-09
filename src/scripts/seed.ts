import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE_ROOT, getConfig } from '../config.js';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { loadPresets } from '../presets/load.js';
import { findInvalidImportItem, normalizeImportPayload } from '../services/import-payload.js';

const config = getConfig();
const seedPath = process.argv[2]
  ? path.resolve(process.cwd(), process.argv[2])
  : path.resolve(PACKAGE_ROOT, 'data/seed/sample-export.json');

if (!fs.existsSync(seedPath)) {
  console.error(`Seed file not found: ${seedPath}`);
  process.exit(1);
}

const raw = normalizeImportPayload(JSON.parse(fs.readFileSync(seedPath, 'utf8')));
if (!raw) {
  console.error(`Not an export file (expected an items array, or a bare array of items): ${seedPath}`);
  process.exit(1);
}
const invalid = findInvalidImportItem(raw.items);
if (invalid) {
  console.error(`Item ${invalid.index + 1} ${invalid.reason}: ${seedPath}`);
  process.exit(1);
}
const db = openDatabase(config.dbPath);
const repo = new VaultRepository(db, { presets: loadPresets(config.presetsPath) });

const result = repo.importBackup(raw, {
  preserveIds: true,
  autoLink: true,
  bootstrapProjects: true,
});

const stats = repo.getStats();
console.log('Seed completed:', {
  dbPath: config.dbPath,
  ...result,
  stats,
});
if (stats.sampleItems > 0) {
  console.log(
    `Loaded ${stats.sampleItems} sample items. They are deleted automatically as soon as you add an item of your own or import your own data.`
  );
}
db.close();
