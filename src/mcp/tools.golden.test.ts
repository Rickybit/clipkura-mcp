/**
 * Snapshot of the MCP surface that agents see: tool names, descriptions,
 * input schemas and annotations, plus resources and prompts. Refactoring the
 * MCP layer into thin adapters must leave this file unchanged unless the
 * contract change is intended.
 */
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { assertGolden, createTestConfig, goldenPath, toGoldenJson } from '../testing/golden.js';
import { createVaultMcpServer } from './server.js';

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);

test('golden: MCP tools, resources and prompts listing', async () => {
  const db = openDatabase(':memory:');
  const server = createVaultMcpServer(new VaultRepository(db), createTestConfig());
  const client = new Client({ name: 'golden-snapshot', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const surface = {
      server: client.getServerVersion(),
      tools: [...(await client.listTools()).tools].sort(byName),
      resources: [...(await client.listResources()).resources].sort(byName),
      resourceTemplates: [...(await client.listResourceTemplates()).resourceTemplates].sort(byName),
      prompts: [...(await client.listPrompts()).prompts].sort(byName),
    };
    assertGolden(goldenPath(import.meta.url, 'mcp-surface.json'), toGoldenJson(surface));
  } finally {
    await client.close();
    await server.close();
    db.close();
  }
});
