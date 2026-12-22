#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { getConfig, xFetchOptions } from '../config.js';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { createChatClient } from '../enrichment/client.js';
import { ImageDescriptionWorker } from '../enrichment/imageDescriptionWorker.js';
import { imageDescriptionSettings } from '../services/image-descriptions.js';
import { EnrichmentWorker } from '../enrichment/worker.js';
import { buildAiProjects, buildChatOptions } from '../enrichment/aiProjectBuild.js';
import { createEmbeddingClient } from '../embedding/client.js';
import { ProjectNameMatcher } from '../embedding/projectNames.js';
import { AI_PROJECT_MIN_ITEMS } from '../core/aiProjects.js';
import { loadPresets } from '../presets/load.js';
import { buildBrief } from '../services/brief.js';
import { buildShareBundle, type ShareOptions } from '../share/bundle.js';
import { renderShareHtml, shareFilename } from '../share/render.js';
import { createGitHubPublisher } from '../share/github.js';
import {
  SHARE_LINK_DAYS,
  publishShareLink,
  removeExpiredShareLinks,
  revokeShareLink,
  type ShareLinkDays,
} from '../share/links.js';
import { fetchForCapture } from '../services/capture.js';
import { runRecommendations } from '../recommend/run.js';
import { createYahooSearch } from '../recommend/yahoo.js';
import type { Recommendation } from '../types.js';

const SHARE_USAGE =
  'Usage: cli share project <slug> | cli share tag <tag> [tag...]\n' +
  '       [--imported-body] [--memo] [--no-idea-body] [--title <text>] [--note <text>]\n' +
  '       [--out <path>]                 write an HTML file (default)\n' +
  '       [--publish [--days 1|3|7|30]]  publish an encrypted link on GitHub Pages instead\n' +
  '       cli share list | cli share revoke <id> | cli share cleanup';

/** `share project <slug>` / `share tag <tag...>` with the page options as flags. */
function parseShareArgs(args: string[]): {
  type?: string;
  targets: string[];
  options: ShareOptions;
  outPath?: string;
  publish: boolean;
  days: number;
} {
  const options: ShareOptions = {};
  let outPath: string | undefined;
  let publish = false;
  let days = 7;
  const positional: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--imported-body') options.includeImportedBody = true;
    else if (arg === '--memo') options.includeMemo = true;
    else if (arg === '--no-idea-body') options.includeIdeaBody = false;
    else if (arg === '--title') options.title = args[++i];
    else if (arg === '--note') options.note = args[++i];
    else if (arg === '--out' || arg === '-o') outPath = args[++i];
    else if (arg === '--publish') publish = true;
    else if (arg === '--days') days = Number(args[++i]);
    else positional.push(arg);
  }
  return { type: positional[0], targets: positional.slice(1), options, outPath, publish, days };
}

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
          ...xFetchOptions(config),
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
        const pack = buildBrief(repo, slug, { focus, decisionStaleDays: config.briefDecisionStaleDays })?.pack;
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
        const pack = buildBrief(repo, slug, { focus, decisionStaleDays: config.briefDecisionStaleDays })?.pack;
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

      case 'share': {
        const { type, targets, options, outPath, publish, days } = parseShareArgs(rest);
        if (type === 'list') {
          for (const s of repo.shares.list()) {
            const when = `${s.createdAt.slice(0, 10)} -> ${s.expiresAt.slice(0, 10)}`;
            console.log(`${s.id}  ${s.status.padEnd(7)}  ${when}  ${s.title} (${s.itemCount})${s.link ? `\n    ${s.link}` : ''}`);
          }
          break;
        }
        if (type === 'revoke' || type === 'cleanup') {
          if (!config.share.enabled) {
            console.error(`Share links are not enabled${config.share.disabledReason ? ` (${config.share.disabledReason})` : ''}.`);
            process.exit(2);
          }
          const publisher = createGitHubPublisher(config.share);
          if (type === 'cleanup') {
            const { removed, failed } = await removeExpiredShareLinks(repo, publisher);
            console.log(`Expired links removed: ${removed}${failed > 0 ? `, failed: ${failed}` : ''}`);
            if (failed > 0) process.exitCode = 1;
            break;
          }
          const result = await revokeShareLink(repo, publisher, targets[0] ?? '');
          if (result.status === 'not_found') {
            console.error('No active share with that id.');
            process.exit(1);
          }
          if (result.status === 'publish_failed') {
            console.error(result.message);
            process.exit(1);
          }
          console.log(`Revoked ${result.share.id}: ${result.share.title}`);
          break;
        }
        if ((type !== 'project' && type !== 'tag') || targets.length === 0) {
          console.error(SHARE_USAGE);
          process.exit(2);
        }
        const source =
          type === 'project' ? { type: 'project' as const, slug: targets[0] } : { type: 'tags' as const, tags: targets };
        if (publish) {
          if (!config.share.enabled) {
            console.error(
              `Share links are not enabled${config.share.disabledReason ? ` (${config.share.disabledReason})` : ''}. ` +
                'Set SHARE_ENABLED=true, SHARE_GITHUB_REPO and SHARE_GITHUB_TOKEN in .env.'
            );
            process.exit(2);
          }
          if (!(SHARE_LINK_DAYS as readonly number[]).includes(days)) {
            console.error(`--days must be one of ${SHARE_LINK_DAYS.join(', ')}`);
            process.exit(2);
          }
          const published = await publishShareLink(
            repo,
            createGitHubPublisher(config.share),
            config.share,
            source,
            options,
            days as ShareLinkDays
          );
          if (published.status !== 'ok') {
            console.error(published.message);
            process.exit(1);
          }
          console.log(`Published ${published.share.itemCount} item(s) until ${published.share.expiresAt}`);
          console.log(published.share.link);
          console.log('GitHub Pages usually takes a minute or two before the link opens.');
          break;
        }
        const result = buildShareBundle(repo, source, options);
        if (result.status !== 'ok') {
          console.error(result.message);
          process.exit(1);
        }
        const resolved = path.resolve(outPath ?? shareFilename(result.bundle));
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        fs.writeFileSync(resolved, renderShareHtml(result.bundle), 'utf8');
        console.log(`Wrote a share page with ${result.bundle.itemCount} item(s) -> ${resolved}`);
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
            autoApplyTags: config.enrichment.autoApplyTags,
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
          autoApplyTags: config.enrichment.autoApplyTags,
          matchName: config.embedding.enabled
            ? new ProjectNameMatcher(createEmbeddingClient(config.embedding), config.embedding).closest
            : undefined,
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

      case 'describe-images': {
        const target = rest[0];
        const settings = imageDescriptionSettings(config);
        if (!target || target === 'status') {
          console.log(JSON.stringify(repo.imageDescriptions.stats(settings), null, 2));
          break;
        }
        if (!settings.enabled) {
          console.error(
            `Image descriptions are not enabled${settings.disabledReason ? ` (${settings.disabledReason})` : ''}. ` +
              'Set ENRICH_DESCRIBE_IMAGES=true and the ENRICH_* settings in .env.'
          );
          process.exit(2);
        }
        if (target === 'all') {
          console.log(`Queued ${repo.imageDescriptions.enqueueMissing()} item(s) whose images have no description yet.`);
        } else if (/^#?\d+$/.test(target)) {
          const id = Number.parseInt(target.replace(/^#/, ''), 10);
          if (!repo.imageDescriptions.enqueue(id)) {
            console.error(`Item #${id} was not found or has no images`);
            process.exit(1);
          }
        } else {
          console.error('Usage: cli describe-images [status] | cli describe-images <item-id> | cli describe-images all');
          process.exit(2);
        }
        const describer = new ImageDescriptionWorker(repo, createChatClient(config.enrichment), {
          model: config.enrichment.model,
          mediaDir: config.mediaDir,
          pollIntervalMs: config.enrichment.pollIntervalMs,
          log: (m) => console.log(m),
        });
        let described = 0;
        let notDescribed = 0;
        for (;;) {
          const outcome = await describer.processNext();
          if (outcome.status === 'idle') break;
          if (outcome.status === 'done') described += 1;
          if (outcome.status === 'failed') notDescribed += 1;
          if (outcome.status === 'rate_limited') await new Promise((resolve) => setTimeout(resolve, outcome.waitMs));
        }
        console.log(`Done: ${described} described, ${notDescribed} failed.`);
        if (notDescribed > 0) process.exitCode = 1;
        break;
      }

      case 'ai-projects': {
        // The AI projects grow as items are summarized; `build` groups the whole vault once, for a start.
        if (rest[0] !== 'build') {
          const list = repo.aiProjects.list();
          if (list.length === 0) console.log('No AI projects yet. Run `ai-projects build` to make them from the vault.');
          for (const p of list) {
            const growing = p.itemCount < AI_PROJECT_MIN_ITEMS ? ' (growing)' : '';
            console.log(`${p.slug}  ${p.name} - ${p.itemCount} item(s)${growing}`);
          }
          break;
        }
        if (!config.enrichment.enabled) {
          console.error(
            `AI enrichment is not enabled${config.enrichment.disabledReason ? ` (${config.enrichment.disabledReason})` : ''}. ` +
              'Set ENRICH_ENABLED=true, ENRICH_PROVIDER (sakura or openai) and ENRICH_API_KEY in .env.'
          );
          process.exit(2);
        }
        console.log(`Asking ${config.enrichment.model} to group the vault into AI projects...`);
        const result = await buildAiProjects(repo, createChatClient(config.enrichment), {
          chat: buildChatOptions(config.enrichment),
        });
        console.log(
          `Read ${result.candidateCount} item(s); made ${result.created} AI project(s) and put ${result.assigned} item(s) in them.`
        );
        break;
      }

      case 'recommend': {
        // Picks are reviewed in the web UI (top of the vault); this runs once or lists them.
        if (rest[0] === 'list') {
          const current = repo.recommendations.listCurrent();
          if (current.length === 0) console.log('No current recommendations.');
          for (const r of current) printRecommendation(r);
          break;
        }
        const rc = config.recommend;
        if (!rc.enabled) {
          console.log('Note: RECOMMEND_ENABLED is not set, so the server will not run this daily; running once now.');
        }
        console.log(
          `Searching Yahoo! リアルタイム検索${config.enrichment.enabled ? ` and asking ${config.enrichment.model} to pick` : ' (no AI: picks by score)'}...`
        );
        const result = await runRecommendations(
          repo,
          {
            search: createYahooSearch(),
            chat: config.enrichment.enabled ? createChatClient(config.enrichment) : null,
            log: (m) => console.log(`  ${m}`),
          },
          {
            trigger: 'manual',
            count: rc.count,
            minLikes: rc.minLikes,
            authorMinItems: rc.authorMinItems,
            regenerateKeywords: rest.includes('--regenerate'),
          }
        );
        console.log(
          `${result.queryCount} search(es), ${result.candidateCount} candidate(s), ${result.picked} picked${result.usedAi ? ' by AI' : ''}.` +
            (result.note ? `\nNote: ${result.note}` : '') +
            ' Save or dismiss them in the web UI (top of the vault).'
        );
        for (const r of repo.recommendations.listCurrent()) printRecommendation(r);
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
  npm run cli -- enrich [status | <item-id> | all]
  npm run cli -- describe-images [status | <item-id> | all]
  npm run cli -- ai-projects [build]
  npm run cli -- recommend [--regenerate] | recommend list
  npm run cli -- share project <slug> | share tag <tag> [tag...] [--imported-body] [--memo] [--out <path>] [--publish --days 7]
  npm run cli -- share list | share revoke <id> | share cleanup`);
      }
    }
  } finally {
    db.close();
  }
}

function printRecommendation(r: Recommendation): void {
  const text = r.text.replace(/\s+/g, ' ');
  console.log(`\n#${r.id} [${r.slot}] @${r.author} ♥${r.likes} (${r.sourceKind}: ${r.sourceValue}) ${r.status}`);
  console.log(`  ${text.length > 140 ? `${text.slice(0, 140)}…` : text}`);
  if (r.reason) console.log(`  why:  ${r.reason}`);
  for (const i of r.relatedItems) console.log(`  near: #${i.itemId} ${i.title}`);
  console.log(`  ${r.url}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
