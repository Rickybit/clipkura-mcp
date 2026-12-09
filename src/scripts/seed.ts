import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE_ROOT, getConfig } from '../config.js';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { loadPresets } from '../presets/load.js';
import type { FullBackupV2Json, LegacyExportJson } from '../types.js';

const config = getConfig();
const seedPath = process.argv[2]
  ? path.resolve(process.cwd(), process.argv[2])
  : path.resolve(PACKAGE_ROOT, 'data/seed/sample-export.json');

if (!fs.existsSync(seedPath)) {
  console.error(`Seed file not found: ${seedPath}`);
  process.exit(1);
}

const raw = JSON.parse(fs.readFileSync(seedPath, 'utf8')) as LegacyExportJson | FullBackupV2Json;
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
