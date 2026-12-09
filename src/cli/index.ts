#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { getConfig } from '../config.js';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { createChatClient } from '../enrichment/client.js';
import { EnrichmentWorker } from '../enrichment/worker.js';
import { loadPresets } from '../presets/load.js';
import { buildBrief } from '../services/brief.js';
import { fetchForCapture } from '../services/capture.js';

function parseExportBriefArgs(args: string[]): {
  slug?: string;
  focus?: string;
  outPath?: string;
} {
  let outPath: string | undefined;
  const positional: string[] = [];

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--out' || arg === '-o') {
      outPath = args[i + 1];
      i += 1;
      continue;
    }
    if (arg.startsWith('--out=')) {
      outPath = arg.slice('--out='.length);
      continue;
    }
    positional.push(arg);
  }

  const slug = positional[0];
  const focus = positional.slice(1).join(' ').trim() || undefined;
  return { slug, focus, outPath };
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const config = getConfig();
  const db = openDatabase(config.dbPath);
  const repo = new VaultRepository(db, {
    presets: loadPresets(config.presetsPath),
    autoEnrich: config.enrichment.enabled,
    autoFetchImages: config.fetchImages,
  });

  try {
    switch (cmd) {
      case 'fetch': {
        const flags = new Set(rest.filter((a) => a.startsWith('--')));
        const positional = rest.filter((a) => !a.startsWith('--'));
        const url = positional[0];
        if (!url) {
          console.error('Usage: cli fetch <url> [--post] [--media] [--fxtwitter] [--json]');
          process.exit(2);
        }
        const mode = flags.has('--post') ? 'post' : 'thread';
        const downloadMedia = flags.has('--media');
        const allowFxTwitterFallback = flags.has('--fxtwitter') ? true : config.allowFxTwitterFallback;
        const asJson = flags.has('--json');
        const res = await fetchForCapture(repo, url, {
          mode,
          downloadMedia,
          allowFxTwitterFallback,
          mediaDir: config.mediaDir,
        });
        if (asJson) {
          console.log(JSON.stringify(res, null, 2));
        } else if (res.type === 'x_thread') {
          console.log(res.data.digest);
          if (res.existingItem) {
            console.log(`\n[vault] Already saved as #${res.existingItem.id}: ${res.existingItem.title}`);
          }
          if (res.existingLinkedItems.length > 0) {
            console.log('\n[vault] Linked URLs already in vault:');
            for (const i of res.existingLinkedItems) {
              console.log(`  - #${i.id} ${i.title} (${i.url})`);
            }
          }
        } else {
          console.log(`# ${res.data.title}\nURL: ${res.data.url}\n\n${res.data.content}`);
        }
        break;
      }

      case 'search': {
        const query = rest.join(' ').trim();
        const res = repo.searchItems({ query, limit: 20 });
        console.log(`Found ${res.total} item(s):`);
        for (const item of res.items) {
          const memo = item.memo ? ` [${item.memo}]` : '';
          console.log(`#${item.id} (${item.kind}) ${item.title}${memo}`);
          if (item.url) console.log(`   ${item.url}`);
          if (item.snippet) console.log(`   ${item.snippet}`);
        }
        break;
      }

      case 'brief': {
        const slug = rest[0];
        const focus = rest.slice(1).join(' ').trim() || undefined;
        if (!slug) {
          console.log('Available projects:');
          for (const p of repo.listProjects()) {
            console.log(`- ${p.slug}: ${p.name} (${p.itemCount} items)`);
          }
          break;
        }
        const pack = buildBrief(repo, slug, { focus })?.pack;
        if (!pack) {
          console.error(`Project "${slug}" not found.`);
          process.exit(1);
        }
        console.log(pack.markdown);
        break;
      }

      case 'export-brief': {
        const { slug, focus, outPath } = parseExportBriefArgs(rest);
        if (!slug) {
          console.error('Usage: cli export-brief <slug> [focus...] [--out <path>]');
          process.exit(2);
        }
        const pack = buildBrief(repo, slug, { focus })?.pack;
        if (!pack) {
          console.error(`Project "${slug}" not found.`);
          process.exit(1);
        }
        if (outPath) {
          const resolved = path.resolve(outPath);
          fs.mkdirSync(path.dirname(resolved), { recursive: true });
          fs.writeFileSync(resolved, `${pack.markdown}\n`, 'utf8');
          console.log(
            `Exported brief for "${slug}" (${pack.includedItems.length}/${pack.totalProjectItems} items) -> ${resolved}`
          );
        } else {
          console.log(pack.markdown);
        }
        break;
      }

      case 'snapshot': {
        const baseDataDir =
          config.dbPath === ':memory:'
            ? path.resolve(config.packageRoot, 'data')
            : path.dirname(path.resolve(config.dbPath));
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const target = rest[0]
          ? path.resolve(rest[0])
          : path.join(baseDataDir, 'backups', `vault-${stamp}.db`);
        const written = repo.createSnapshot(target);
        const sizeBytes = fs.statSync(written).size;
        console.log(`Snapshot created: ${written} (${sizeBytes} bytes)`);
        break;
      }

      case 'stats': {
        console.log(JSON.stringify(repo.getStats(), null, 2));
        break;
      }

      case 'export': {
        const legacy = rest.includes('--legacy');
        const data = legacy ? repo.exportLegacyJson() : repo.exportFullJson();
        console.log(JSON.stringify(data, null, 2));
        break;
      }

      case 'enrich': {
        const target = rest[0];
        if (!target || target === 'status' || target === '--status') {
          const stats = repo.enrichment.getQueueStats({
            enabled: config.enrichment.enabled,
            provider: config.enrichment.provider,
            model: config.enrichment.model || null,
            disabledReason: config.enrichment.disabledReason,
          });
          console.log(JSON.stringify(stats, null, 2));
          break;
        }
        if (!config.enrichment.enabled) {
          console.error(
            `AI enrichment is not enabled${config.enrichment.disabledReason ? ` (${config.enrichment.disabledReason})` : ''}. ` +
              'Set ENRICH_ENABLED=true, ENRICH_PROVIDER (sakura or openai) and ENRICH_API_KEY in .env.'
          );
          process.exit(2);
        }
        if (target === 'all' || target === '--all') {
          const queued = repo.enrichment.enqueueMissing();
          console.log(`Queued ${queued} item(s) that have no AI summary yet.`);
        } else if (/^#?\d+$/.test(target)) {
          const id = Number.parseInt(target.replace(/^#/, ''), 10);
          if (!repo.getItemById(id)) {
            console.error(`Item #${id} not found`);
            process.exit(1);
          }
          repo.enrichment.enqueue(id);
        } else {
          console.error('Usage: cli enrich [status] | cli enrich <item-id> | cli enrich all');
          process.exit(2);
        }
        const worker = new EnrichmentWorker(repo, createChatClient(config.enrichment), {
          model: config.enrichment.model,
          maxInputChars: config.enrichment.maxInputChars,
          pollIntervalMs: config.enrichment.pollIntervalMs,
          log: (m) => console.log(m),
        });
        let done = 0;
        let failed = 0;
        for (;;) {
          const outcome = await worker.processNext();
          if (outcome.status === 'idle') break;
          if (outcome.status === 'done') done += 1;
          if (outcome.status === 'failed') failed += 1;
        }
        console.log(`Done: ${done} enriched, ${failed} failed.`);
        if (failed > 0) process.exitCode = 1;
        break;
      }

      default: {
        console.log(`ClipKura CLI
Usage:
  npm run cli -- fetch <url> [--post] [--media] [--fxtwitter] [--json]
  npm run cli -- search <query>
  npm run cli -- brief [project-slug] [focus keywords...]
  npm run cli -- export-brief <project-slug> [focus...] [--out <path>]
  npm run cli -- snapshot [destPath]
  npm run cli -- stats
  npm run cli -- export [--legacy]
  npm run cli -- enrich [status | <item-id> | all]`);
      }
    }
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
