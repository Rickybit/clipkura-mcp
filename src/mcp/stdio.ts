#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { getConfig } from '../config.js';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { createEmbeddingClient } from '../embedding/client.js';
import { SemanticSearch } from '../embedding/search.js';
import { loadPresets } from '../presets/load.js';
import { createVaultMcpServer } from './server.js';

// Guard MCP stdio protocol: never allow accidental console.log writes to corrupt stdout JSON-RPC frames.
console.log = (...args: unknown[]) => {
  console.error(...args);
};

async function main() {
  const config = getConfig();
  const db = openDatabase(config.dbPath);
  // Items saved over MCP are queued here and enriched by the REST server's worker.
  const repo = new VaultRepository(db, {
    presets: loadPresets(config.presetsPath),
    autoEnrich: config.enrichment.enabled,
    autoFetchImages: config.fetchImages,
  });
  // AI search works here too; the vectors themselves are made by the REST server's worker.
  const semantic = config.embedding.enabled
    ? new SemanticSearch(repo, createEmbeddingClient(config.embedding), config.embedding)
    : null;
  const server = createVaultMcpServer(repo, config, { semantic });
  const transport = new StdioServerTransport();

  await server.connect(transport);

  const shutdown = () => {
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('ClipKura MCP stdio error:', err);
  process.exit(1);
});
