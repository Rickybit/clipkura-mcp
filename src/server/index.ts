import { serve } from '@hono/node-server';
import os from 'node:os';
import { getConfig, xFetchOptions, type AppConfig } from '../config.js';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { createChatClient } from '../enrichment/client.js';
import { createEmbeddingClient } from '../embedding/client.js';
import { SemanticSearch } from '../embedding/search.js';
import { ProjectNameMatcher } from '../embedding/projectNames.js';
import { EmbeddingWorker } from '../embedding/worker.js';
import { ImageDescriptionWorker } from '../enrichment/imageDescriptionWorker.js';
import { EnrichmentWorker } from '../enrichment/worker.js';
import { MediaWorker } from '../media/worker.js';
import { Recommender } from '../recommend/service.js';
import { loadPresets } from '../presets/load.js';
import { imageDescriptionSettings } from '../services/image-descriptions.js';
import { createGitHubPublisher } from '../share/github.js';
import { ShareCleaner } from '../share/links.js';
import { createApp, isLoopbackHost } from './app.js';

export function assertSafeBindConfig(config: AppConfig): void {
  if (!isLoopbackHost(config.host) && !config.apiToken && !config.allowUnauthenticatedLan) {
    throw new Error(
      [
        `Refusing to bind ClipKura to non-loopback host "${config.host}" without authentication.`,
        'Choose one of these safe configurations:',
        '  1. (Recommended) Keep HOST=127.0.0.1 and expose over HTTPS via Tailscale: `tailscale serve --bg 3847`',
        '  2. Set a strong VAULT_API_TOKEN in .env / environment before binding to a LAN/container interface',
        '  3. Explicitly opt in (trusted isolated network only) by setting ALLOW_UNAUTHENTICATED_LAN=true',
      ].join('\n')
    );
  }
}

function getNetworkHints(host: string, port: number): string[] {
  if (isLoopbackHost(host)) {
    return [`http://${host}:${port} (loopback only)`];
  }
  const urls: string[] = [`http://127.0.0.1:${port}`];
  const nets = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        const label = addr.address.startsWith('100.') ? `${name} / Tailscale` : name;
        urls.push(`http://${addr.address}:${port} (${label})`);
      }
    }
  }
  return urls;
}

function main() {
  const config = getConfig();
  try {
    assertSafeBindConfig(config);
  } catch (err) {
    console.error('');
    console.error('===============================================');
    console.error('  ClipKura Startup Blocked (Unsafe Bind)');
    console.error('===============================================');
    console.error(err instanceof Error ? err.message : String(err));
    console.error('===============================================');
    console.error('');
    process.exit(1);
  }

  const db = openDatabase(config.dbPath);
  const descriptions = imageDescriptionSettings(config);
  const repo = new VaultRepository(db, {
    presets: loadPresets(config.presetsPath),
    autoEnrich: config.enrichment.enabled,
    autoFetchImages: config.fetchImages,
    autoDescribeImages: descriptions.enabled,
  });
  // One recommender for the daily schedule and the REST routes, so runs never overlap.
  const recommender = new Recommender(repo, config);
  // AI search: one client for the vector maker and the searches, which share the cached vectors.
  const embed = config.embedding.enabled ? createEmbeddingClient(config.embedding) : null;
  const embeddingWorker = embed ? new EmbeddingWorker(repo, embed, config.embedding) : null;
  const semantic = embed ? new SemanticSearch(repo, embed, config.embedding) : null;
  const app = createApp(repo, config, { recommender, semantic, embeddingWorker });

  // The long-lived server is the process that drains the AI enrichment queue;
  // the stdio MCP server and the CLI only add to it.
  const worker = config.enrichment.enabled
    ? new EnrichmentWorker(repo, createChatClient(config.enrichment), {
        model: config.enrichment.model,
        maxInputChars: config.enrichment.maxInputChars,
        pollIntervalMs: config.enrichment.pollIntervalMs,
        autoApplyTags: config.enrichment.autoApplyTags,
        matchName: embed ? new ProjectNameMatcher(embed, config.embedding).closest : undefined,
      })
    : null;
  // Describes the images of items so they can be found by words (ENRICH_DESCRIBE_IMAGES).
  const descriptionWorker = descriptions.enabled
    ? new ImageDescriptionWorker(repo, createChatClient(config.enrichment), {
        model: config.enrichment.model,
        mediaDir: config.mediaDir,
        pollIntervalMs: config.enrichment.pollIntervalMs,
      })
    : null;
  const mediaWorker = config.fetchImages
    ? new MediaWorker(repo, {
        mediaDir: config.mediaDir,
        pollIntervalMs: 10_000,
        delayBetweenItemsMs: 2_000,
        videos: config.videos,
        ...xFetchOptions(config),
      })
    : null;
  // Deletes share pages from GitHub once their end date passes.
  const shareCleaner = config.share.enabled
    ? new ShareCleaner(repo, createGitHubPublisher(config.share), config.share.cleanupIntervalMs)
    : null;

  const server = serve(
    {
      fetch: app.fetch,
      hostname: config.host,
      port: config.port,
    },
    (info) => {
      const stats = repo.getStats();
      const authStatus = config.apiToken
        ? 'Enabled (Bearer / X-Vault-Token on /api/*, /mcp, /media/*)'
        : isLoopbackHost(config.host)
          ? 'Disabled (loopback-only bind)'
          : 'Disabled (ALLOW_UNAUTHENTICATED_LAN=true — WARNING: unauthenticated network bind!)';

      console.log('');
      console.log('===============================================');
      console.log('  ClipKura Server Ready');
      console.log('===============================================');
      console.log(`  Bind:  ${config.host}:${info.port}`);
      console.log(`  DB:    ${config.dbPath} (${stats.totalItems} items, ${stats.totalProjects} projects)`);
      console.log(`  Auth:  ${authStatus}`);
      console.log(
        `  CORS:  ${
          config.allowedOrigins.length > 0
            ? config.allowedOrigins.join(', ')
            : 'Same-origin only (set ALLOWED_ORIGINS for cross-origin clients)'
        }`
      );
      console.log('  Web UI & API:');
      for (const u of getNetworkHints(config.host, info.port)) {
        console.log(`    - ${u}`);
      }
      if (isLoopbackHost(config.host)) {
        console.log(`  Tailscale HTTPS: tailscale serve --bg ${info.port}`);
      }
      console.log(`  MCP (Streamable HTTP POST): http://127.0.0.1:${info.port}/mcp`);
      console.log(
        `  AI enrich: ${
          config.enrichment.enabled
            ? `Enabled (${config.enrichment.provider}: ${config.enrichment.model} via ${new URL(config.enrichment.baseUrl).host})`
            : config.enrichment.disabledReason
              ? `Disabled (${config.enrichment.disabledReason})`
              : 'Disabled'
        }`
      );
      console.log(
        `  AI search: ${
          config.embedding.enabled
            ? `Enabled (${config.embedding.model} via ${new URL(config.embedding.baseUrl).host})`
            : config.embedding.disabledReason
              ? `Disabled (${config.embedding.disabledReason})`
              : 'Disabled (EMBED_ENABLED=false)'
        }`
      );
      console.log(`  Images: ${config.fetchImages ? `Enabled (saved under ${config.mediaDir})` : 'Disabled (FETCH_IMAGES=false)'}`);
      console.log(
        `  Videos: ${config.videos.enabled ? `Small copies of X videos up to ${config.videos.maxSeconds} s` : 'Not saved (FETCH_VIDEOS=false)'}`
      );
      console.log(
        `  Image descriptions: ${
          descriptions.enabled
            ? 'Enabled (images are sent to the AI enrich model)'
            : descriptions.disabledReason
              ? `Disabled (${descriptions.disabledReason})`
              : 'Disabled (ENRICH_DESCRIBE_IMAGES=false)'
        }`
      );
      console.log(
        `  Share links: ${
          config.share.enabled
            ? `Enabled (${config.share.owner}/${config.share.repo} -> ${config.share.pagesUrl})`
            : config.share.disabledReason
              ? `Disabled (${config.share.disabledReason})`
              : 'Disabled'
        }`
      );
      console.log(
        `  Recommend: ${
          config.recommend.enabled
            ? `Enabled (daily at ${config.recommend.time}, ${config.recommend.count} picks${config.enrichment.enabled ? ', chosen by AI' : ', by score (no AI)'})`
            : config.recommend.disabledReason
              ? `Disabled (${config.recommend.disabledReason})`
              : 'Disabled (RECOMMEND_ENABLED=false)'
        }`
      );
      console.log('===============================================');
      console.log('');
      worker?.start();
      recommender.start();
      mediaWorker?.start();
      descriptionWorker?.start();
      embeddingWorker?.start();
      shareCleaner?.start();
    }
  );

  const shutdown = () => {
    server.close();
    void Promise.all([worker?.stop(), mediaWorker?.stop(), descriptionWorker?.stop(), embeddingWorker?.stop(), shareCleaner?.stop(), recommender.stop()]).finally(() => {
      try {
        db.close();
      } catch {
        // ignore
      }
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// Only start server when executed directly (allows importing assertSafeBindConfig in tests)
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('server/index.ts') || process.argv[1].endsWith('server/index.js'));

if (isDirectRun) {
  main();
}
