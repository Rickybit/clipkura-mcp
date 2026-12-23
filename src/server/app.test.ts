import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { createApp } from './app.js';
import type { CaptureDeps } from '../services/capture.js';
import { assertSafeBindConfig } from './index.js';
import { getEmbeddingConfig, getEnrichmentConfig, getShareConfig, getRecommendConfig, PACKAGE_ROOT, type AppConfig } from '../config.js';
import type { FullBackupV2Json, LegacyExportJson } from '../types.js';
import { EXAMPLE_PRESETS, EXAMPLE_PRESETS_PATH, loadSampleSeed } from '../testing/golden.js';

function createTestContext(overrides: Partial<AppConfig> = {}, seedDb = true, deps: CaptureDeps = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipkura-app-test-'));
  const mediaDir = path.join(tmpDir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });

  const db = openDatabase(':memory:');
  const repo = new VaultRepository(db, { presets: EXAMPLE_PRESETS });
  if (seedDb) {
    repo.importBackup(loadSampleSeed(), { preserveIds: true, autoLink: true, bootstrapProjects: true });
  }

  const config: AppConfig = {
    packageRoot: PACKAGE_ROOT,
    host: '127.0.0.1',
    port: 3847,
    dbPath: path.join(tmpDir, 'vault.db'),
    mediaDir,
    apiToken: '',
    allowedOrigins: [],
    allowUnauthenticatedLan: false,
    allowFxTwitterFallback: false,
    xApiBearerToken: '',
    presetsPath: EXAMPLE_PRESETS_PATH,
    fetchImages: false,
    videos: { enabled: false, maxSeconds: 60 },
    briefDecisionStaleDays: 90,
    enrichment: getEnrichmentConfig({}),
    embedding: getEmbeddingConfig({}),
    share: getShareConfig({}),
    recommend: getRecommendConfig({}),
    ...overrides,
  };
  const app = createApp(repo, config, deps);
  const cleanup = () => {
    try {
      db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
  return { db, repo, app, config, tmpDir, mediaDir, cleanup };
}

async function mcpRpc(
  app: ReturnType<typeof createApp>,
  payload: Record<string, unknown>,
  headers: Record<string, string> = {}
) {
  return app.request('/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...payload }),
  });
}

test('Hono REST API serves health, search, item CRUD, and project brief', async () => {
  const { app, cleanup } = createTestContext();
  try {
    const health = await app.request('/api/health');
    assert.equal(health.status, 200);
    const healthJson = (await health.json()) as any;
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.authEnabled, false);
    assert.equal(healthJson.stats.totalItems, 41);

    const search = await app.request('/api/items?q=' + encodeURIComponent('ZMK'));
    assert.equal(search.status, 200);
    const searchJson = (await search.json()) as any;
    assert.equal(searchJson.total, 3);

    const brief = await app.request('/api/projects/garden-log/brief?format=markdown');
    assert.equal(brief.status, 200);
    const briefMd = await brief.text();
    assert.ok(briefMd.includes('# Project Context: 家庭菜園ログ'));
  } finally {
    cleanup();
  }
});

test('CORS & Origin protection rejects disallowed cross-origins and allows configured ALLOWED_ORIGINS', async () => {
  const { app, cleanup } = createTestContext({
    allowedOrigins: ['https://vault.example.com'],
  });
  try {
    // Disallowed Origin on GET: never reflects Access-Control-Allow-Origin
    const evilGet = await app.request('http://127.0.0.1:3847/api/items', {
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(evilGet.status, 200);
    assert.equal(evilGet.headers.get('access-control-allow-origin'), null);

    // Disallowed Origin on preflight OPTIONS -> 403
    const evilPreflight = await app.request('http://127.0.0.1:3847/api/items', {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(evilPreflight.status, 403);
    assert.equal(evilPreflight.headers.get('access-control-allow-origin'), null);

    // Disallowed Origin on state-changing POST -> 403
    const evilPost = await app.request('http://127.0.0.1:3847/api/items', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ kind: 'idea', title: 'Should block', body: 'test' }),
    });
    assert.equal(evilPost.status, 403);

    // DNS rebinding attempt (untrusted Host matching Origin) -> 403
    const dnsRebind = await app.request('http://evil.attacker:3847/mcp', {
      method: 'POST',
      headers: {
        host: 'evil.attacker:3847',
        origin: 'http://evil.attacker:3847',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(dnsRebind.status, 403);

    // DNS rebinding attempt WITHOUT Origin header (same-origin GET / POST bypass) -> 403
    const dnsRebindGetExport = await app.request('http://evil.rebind.example:3847/api/export', {
      method: 'GET',
      headers: {
        host: 'evil.rebind.example:3847',
      },
    });
    assert.equal(dnsRebindGetExport.status, 403);

    const dnsRebindPostMcpNoOrigin = await app.request('http://evil.rebind.example:3847/mcp', {
      method: 'POST',
      headers: {
        host: 'evil.rebind.example:3847',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(dnsRebindPostMcpNoOrigin.status, 403);

    const dnsRebindMediaNoOrigin = await app.request('http://evil.rebind.example:3847/media/test.png', {
      method: 'GET',
      headers: {
        host: 'evil.rebind.example:3847',
      },
    });
    assert.equal(dnsRebindMediaNoOrigin.status, 403);

    // Host matching a configured ALLOWED_ORIGINS hostname is permitted
    const allowedHostExport = await app.request('https://vault.example.com/api/export', {
      method: 'GET',
      headers: {
        host: 'vault.example.com',
      },
    });
    assert.equal(allowedHostExport.status, 200);

    // Configured ALLOWED_ORIGINS: preflight 204 + reflected Origin
    const allowedPreflight = await app.request('http://127.0.0.1:3847/api/items', {
      method: 'OPTIONS',
      headers: { origin: 'https://vault.example.com' },
    });
    assert.equal(allowedPreflight.status, 204);
    assert.equal(
      allowedPreflight.headers.get('access-control-allow-origin'),
      'https://vault.example.com'
    );

    const allowedPost = await app.request('http://127.0.0.1:3847/api/items', {
      method: 'POST',
      headers: {
        origin: 'https://vault.example.com',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ kind: 'idea', title: 'Allowed origin idea', body: 'ok' }),
    });
    assert.equal(allowedPost.status, 201);
    assert.equal(
      allowedPost.headers.get('access-control-allow-origin'),
      'https://vault.example.com'
    );

    // Same-origin loopback Web UI works without reflecting wildcard ACAO
    const sameOriginPost = await app.request('http://127.0.0.1:3847/api/items', {
      method: 'POST',
      headers: {
        host: '127.0.0.1:3847',
        origin: 'http://127.0.0.1:3847',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ kind: 'idea', title: 'Same origin idea', body: 'ok' }),
    });
    assert.equal(sameOriginPost.status, 201);
    assert.equal(sameOriginPost.headers.get('access-control-allow-origin'), null);
  } finally {
    cleanup();
  }
});

test('Bearer and X-Vault-Token auth protects /api/*, /api/export, /mcp, /media/*, and minimizes /api/health', async () => {
  const secret = 'super-secret-vault-token-12345';
  const { app, mediaDir, cleanup } = createTestContext({ apiToken: secret });
  try {
    fs.writeFileSync(path.join(mediaDir, 'sample.txt'), 'hello media', 'utf8');

    // Unauthenticated /api/health hides stats
    const unauthHealth = await app.request('/api/health');
    assert.equal(unauthHealth.status, 200);
    const unauthHealthJson = (await unauthHealth.json()) as any;
    // Check stats first: deepEqual narrows the type, which hides `.stats` from tsc.
    assert.equal(unauthHealthJson.stats, undefined);
    assert.deepEqual(unauthHealthJson, { ok: true, authEnabled: true });

    // Authenticated /api/health includes stats
    const authHealth = await app.request('/api/health', {
      headers: { authorization: `Bearer ${secret}` },
    });
    assert.equal(authHealth.status, 200);
    const authHealthJson = (await authHealth.json()) as any;
    assert.equal(authHealthJson.stats.totalItems, 41);

    // Unauthenticated requests fail with 401
    assert.equal((await app.request('/api/items')).status, 401);
    assert.equal((await app.request('/api/export')).status, 401);
    assert.equal((await app.request('/media/sample.txt')).status, 401);
    assert.equal(
      (await mcpRpc(app, { method: 'tools/list', params: {} })).status,
      401
    );

    // Wrong token fails with 401
    assert.equal(
      (await app.request('/api/items', { headers: { authorization: 'Bearer wrong' } })).status,
      401
    );

    // Bearer token succeeds on all protected routes
    assert.equal(
      (await app.request('/api/items', { headers: { authorization: `Bearer ${secret}` } })).status,
      200
    );
    assert.equal(
      (await app.request('/api/export', { headers: { authorization: `Bearer ${secret}` } })).status,
      200
    );
    const mediaBearer = await app.request('/media/sample.txt', {
      headers: { authorization: `Bearer ${secret}` },
    });
    assert.equal(mediaBearer.status, 200);
    assert.equal(await mediaBearer.text(), 'hello media');

    const mcpBearer = await mcpRpc(
      app,
      { method: 'tools/list', params: {} },
      { authorization: `Bearer ${secret}` }
    );
    assert.equal(mcpBearer.status, 200);

    // X-Vault-Token also succeeds on /api/items, /api/export, /mcp, /media/*
    assert.equal(
      (await app.request('/api/items', { headers: { 'x-vault-token': secret } })).status,
      200
    );
    assert.equal(
      (await app.request('/api/export', { headers: { 'x-vault-token': secret } })).status,
      200
    );
    assert.equal(
      (await app.request('/media/sample.txt', { headers: { 'x-vault-token': secret } })).status,
      200
    );
    assert.equal(
      (await mcpRpc(app, { method: 'tools/list', params: {} }, { 'x-vault-token': secret })).status,
      200
    );
  } finally {
    cleanup();
  }
});

test('Safe bind startup guard blocks unauthenticated non-loopback binds', () => {
  const base: AppConfig = {
    packageRoot: PACKAGE_ROOT,
    host: '127.0.0.1',
    port: 3847,
    dbPath: ':memory:',
    mediaDir: '/tmp',
    apiToken: '',
    allowedOrigins: [],
    allowUnauthenticatedLan: false,
    allowFxTwitterFallback: false,
    xApiBearerToken: '',
    presetsPath: EXAMPLE_PRESETS_PATH,
    fetchImages: false,
    videos: { enabled: false, maxSeconds: 60 },
    briefDecisionStaleDays: 90,
    enrichment: getEnrichmentConfig({}),
    embedding: getEmbeddingConfig({}),
    share: getShareConfig({}),
    recommend: getRecommendConfig({}),
  };

  assert.doesNotThrow(() => assertSafeBindConfig(base));
  assert.throws(
    () => assertSafeBindConfig({ ...base, host: '0.0.0.0' }),
    /Refusing to bind ClipKura/
  );
  assert.doesNotThrow(() =>
    assertSafeBindConfig({ ...base, host: '0.0.0.0', apiToken: 'tok' })
  );
  assert.doesNotThrow(() =>
    assertSafeBindConfig({ ...base, host: '0.0.0.0', allowUnauthenticatedLan: true })
  );
});

test('Validation blocks javascript: URLs, malformed JSON, mass-assigned id, PATCH URL duplicates, oversized body, and symlink traversal', async () => {
  const { app, mediaDir, tmpDir, cleanup } = createTestContext({}, false);
  try {
    // Reject javascript: URL
    const jsUrlRes = await app.request('/api/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'article',
        title: 'XSS test',
        body: 'bad',
        url: 'javascript:alert(1)',
      }),
    });
    assert.equal(jsUrlRes.status, 400);

    // Reject malformed JSON
    const badJsonRes = await app.request('/api/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"kind": "idea", broken',
    });
    assert.equal(badJsonRes.status, 400);

    // Strip mass-assigned id & createdAt
    const massAssignRes = await app.request('/api/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 999999,
        createdAt: '1999-01-01T00:00:00.000Z',
        kind: 'article',
        title: 'Clean item',
        body: 'Body text',
        url: 'https://example.com/a',
      }),
    });
    assert.equal(massAssignRes.status, 201);
    const createdJson = (await massAssignRes.json()) as any;
    assert.notEqual(createdJson.item.id, 999999);
    assert.notEqual(createdJson.item.createdAt, '1999-01-01T00:00:00.000Z');

    // Create second item and test PATCH duplicate URL -> 409
    const secondRes = await app.request('/api/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'article',
        title: 'Second item',
        body: 'Body 2',
        url: 'https://example.com/b',
      }),
    });
    assert.equal(secondRes.status, 201);
    const secondId = ((await secondRes.json()) as any).item.id;

    const dupPatchRes = await app.request(`/api/items/${secondId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com/a' }),
    });
    assert.equal(dupPatchRes.status, 409);

    // Oversized body > 1MB -> 413
    const hugeBody = JSON.stringify({
      kind: 'idea',
      title: 'Huge',
      body: 'x'.repeat(1_100_000),
    });
    const tooLargeRes = await app.request('/api/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: hugeBody,
    });
    assert.equal(tooLargeRes.status, 413);

    // Path traversal & symlink escape on /media/*
    const secretFile = path.join(tmpDir, 'outside-secret.txt');
    fs.writeFileSync(secretFile, 'top-secret', 'utf8');
    fs.symlinkSync(secretFile, path.join(mediaDir, 'escape-link.txt'));

    const dotDotRes = await app.request('/media/%2e%2e%2foutside-secret.txt');
    assert.equal(dotDotRes.status, 403);

    const nestedDotDotRes = await app.request('/media/nested/%2e%2e%2f%2e%2e%2foutside-secret.txt');
    assert.equal(nestedDotDotRes.status, 403);

    const symlinkRes = await app.request('/media/escape-link.txt');
    assert.equal(symlinkRes.status, 403);
  } finally {
    cleanup();
  }
});

test('Streamable HTTP /mcp enforces stateless 405, Origin 403, tool annotations, new tools, and Japanese focus context', async () => {
  const { app, cleanup } = createTestContext();
  try {
    // GET and DELETE /mcp return 405 with Allow: POST
    const getRes = await app.request('/mcp', { method: 'GET' });
    assert.equal(getRes.status, 405);
    assert.equal(getRes.headers.get('allow'), 'POST');

    const delRes = await app.request('/mcp', { method: 'DELETE' });
    assert.equal(delRes.status, 405);
    assert.equal(delRes.headers.get('allow'), 'POST');

    // Disallowed Origin on POST /mcp -> 403
    const badOriginMcp = await mcpRpc(
      app,
      { method: 'tools/list', params: {} },
      { origin: 'https://evil.example' }
    );
    assert.equal(badOriginMcp.status, 403);

    // tools/list returns all tools with annotations
    const listRes = await mcpRpc(app, { method: 'tools/list', params: {} });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as any;
    const tools = listJson.result?.tools || [];
    const toolMap = new Map<string, any>(tools.map((t: any) => [t.name, t]));

    for (const expectedName of [
      'vault_fetch_url',
      'vault_save_item',
      'vault_update_item',
      'vault_delete_item',
      'vault_search',
      'vault_get_item',
      'vault_link_items',
      'vault_unlink_items',
      'vault_list_projects',
      'vault_upsert_project',
      'vault_assign_to_project',
      'vault_remove_from_project',
      'vault_record_decision',
      'vault_get_project_context',
      'vault_list_tags',
    ]) {
      assert.ok(toolMap.has(expectedName), `Missing MCP tool: ${expectedName}`);
      const ann = toolMap.get(expectedName).annotations;
      assert.ok(ann, `Missing annotations on tool: ${expectedName}`);
      assert.equal(typeof ann.readOnlyHint, 'boolean');
      assert.equal(typeof ann.destructiveHint, 'boolean');
      assert.equal(typeof ann.idempotentHint, 'boolean');
      assert.equal(typeof ann.openWorldHint, 'boolean');
    }
    assert.equal(toolMap.get('vault_delete_item').annotations.destructiveHint, true);
    assert.equal(toolMap.get('vault_fetch_url').annotations.openWorldHint, true);

    // vault_get_project_context with natural Japanese focus
    const ctxRes = await mcpRpc(app, {
      method: 'tools/call',
      params: {
        name: 'vault_get_project_context',
        arguments: {
          projectSlug: 'keyboard',
          focus: 'キーマップのレイヤー切り替えを実装したい',
          maxBodyChars: 600,
          maxTotalChars: 12000,
        },
      },
    });
    assert.equal(ctxRes.status, 200);
    const ctxJson = (await ctxRes.json()) as any;
    const briefMd = ctxJson.result?.content?.[0]?.text || '';
    const metaText = ctxJson.result?.content?.[1]?.text || '{}';
    const meta = JSON.parse(metaText);
    assert.ok(briefMd.includes('自作キーボード'));
    assert.ok(briefMd.includes('Focus Query'));
    assert.ok(briefMd.includes('<<<UNTRUSTED_VAULT_ITEM'));
    assert.equal(meta.projectSlug, 'keyboard');
    assert.ok(Array.isArray(meta.omittedItemIds));
    assert.ok(Array.isArray(meta.unassignedCandidates));

    // vault_record_decision + vault_save_item updateIfUrlExists + vault_unlink_items + vault_remove_from_project + vault_delete_item
    const decRes = await mcpRpc(app, {
      method: 'tools/call',
      params: {
        name: 'vault_record_decision',
        arguments: {
          projectSlug: 'keyboard',
          title: 'LED 表示の方針',
          decision: 'レイヤーは LED の色で知らせ、普段は消灯する',
          rationale: '電池の持ちと分かりやすさを両立するため',
        },
      },
    });
    assert.equal(decRes.status, 200);
    const decPayload = JSON.parse(((await decRes.json()) as any).result.content[0].text);
    assert.equal(decPayload.status, 'recorded');
    const decisionId = decPayload.item.id;
    assert.ok(decPayload.item.title.startsWith('[Decision]'));

    // Save item with nonexistent project slug -> returns warning, then updateIfUrlExists with pairedIdea & rawMetadata
    const save1Res = await mcpRpc(app, {
      method: 'tools/call',
      params: {
        name: 'vault_save_item',
        arguments: {
          kind: 'article',
          title: 'テスト記事',
          body: '初期本文',
          url: 'https://example.com/mcp-upsert-test',
          projectSlugs: [{ slug: 'nonexistent-proj-xyz', role: 'reference' }],
          rawMetadata: { stars: 42 },
        },
      },
    });
    const save1Payload = JSON.parse(((await save1Res.json()) as any).result.content[0].text);
    assert.equal(save1Payload.status, 'created');
    assert.ok(save1Payload.warnings?.length === 1);
    assert.deepEqual(save1Payload.item.rawMetadata, { stars: 42 });

    const save2Res = await mcpRpc(app, {
      method: 'tools/call',
      params: {
        name: 'vault_save_item',
        arguments: {
          kind: 'tweet',
          title: 'テスト記事（更新後）',
          body: '更新本文',
          url: 'https://example.com/mcp-upsert-test',
          updateIfUrlExists: true,
          rawMetadata: { stars: 100 },
          relatedItemIds: [{ targetId: decisionId, relation: 'related' }],
          pairedIdea: {
            title: 'ペアアイデア',
            body: '応用アイデア',
          },
        },
      },
    });
    const save2Payload = JSON.parse(((await save2Res.json()) as any).result.content[0].text);
    assert.equal(save2Payload.status, 'updated');
    assert.equal(save2Payload.item.kind, 'tweet');
    assert.deepEqual(save2Payload.item.rawMetadata, { stars: 100 });
    assert.ok(save2Payload.pairedIdea?.id);

    // Unlink, remove from project, delete
    const unlinkRes = await mcpRpc(app, {
      method: 'tools/call',
      params: {
        name: 'vault_unlink_items',
        arguments: { sourceId: save2Payload.item.id, targetId: decisionId },
      },
    });
    const unlinkPayload = JSON.parse(((await unlinkRes.json()) as any).result.content[0].text);
    assert.equal(unlinkPayload.ok, true);
    assert.equal(unlinkPayload.suppressedAutoLink, true);

    const removeProjRes = await mcpRpc(app, {
      method: 'tools/call',
      params: {
        name: 'vault_remove_from_project',
        arguments: { projectSlug: 'keyboard', itemId: decisionId },
      },
    });
    assert.equal(JSON.parse(((await removeProjRes.json()) as any).result.content[0].text).ok, true);

    const delItemRes = await mcpRpc(app, {
      method: 'tools/call',
      params: {
        name: 'vault_delete_item',
        arguments: { id: decisionId },
      },
    });
    assert.equal(JSON.parse(((await delItemRes.json()) as any).result.content[0].text).ok, true);

    // Link with missing item returns isError: true
    const badLinkRes = await mcpRpc(app, {
      method: 'tools/call',
      params: {
        name: 'vault_link_items',
        arguments: { sourceId: save2Payload.item.id, targetId: 999999 },
      },
    });
    const badLinkJson = (await badLinkRes.json()) as any;
    assert.equal(badLinkJson.result.isError, true);
  } finally {
    cleanup();
  }
});

test('REST v2 export + import round-trip and SQLite backup snapshot work end-to-end', async () => {
  const source = createTestContext();
  const target = createTestContext({}, false);
  try {
    // Export v2 (default)
    const expV2Res = await source.app.request('/api/export');
    assert.equal(expV2Res.status, 200);
    assert.ok((expV2Res.headers.get('content-disposition') || '').includes('clipkura-v2-'));
    const v2Data = (await expV2Res.json()) as FullBackupV2Json;
    assert.equal(v2Data.version, 2);
    assert.equal(v2Data.items.length, 41);
    assert.ok(v2Data.projects.length >= 6);
    assert.ok(v2Data.projectItems.length > 0);
    assert.ok(v2Data.links.length > 0);

    // Export legacy
    const expLegacyRes = await source.app.request('/api/export?format=legacy');
    assert.equal(expLegacyRes.status, 200);
    const legacyData = (await expLegacyRes.json()) as LegacyExportJson;
    assert.equal(legacyData.total, 41);
    assert.equal('version' in legacyData, false);

    // Import v2 into fresh target via REST
    const importRes = await target.app.request('/api/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: v2Data, bootstrapProjects: false }),
    });
    assert.equal(importRes.status, 200);
    const importJson = (await importRes.json()) as any;
    assert.equal(importJson.ok, true);
    assert.equal(importJson.imported, 41);
    assert.equal(importJson.projectsCreated, v2Data.projects.length);
    assert.equal(importJson.stats.totalItems, 41);
    assert.equal(importJson.stats.totalProjects, v2Data.projects.length);
    assert.equal(importJson.stats.totalLinks, v2Data.links.length);

    // Snapshot endpoint creates a real SQLite snapshot under data/backups/
    const snapRes = await source.app.request('/api/backup/snapshot', { method: 'POST' });
    assert.equal(snapRes.status, 201);
    const snapJson = (await snapRes.json()) as any;
    assert.equal(snapJson.ok, true);
    assert.ok(snapJson.sizeBytes > 0);
    assert.ok(fs.existsSync(snapJson.path));

    // Open snapshot and verify contents
    const snapDb = openDatabase(snapJson.path);
    try {
      const snapRepo = new VaultRepository(snapDb);
      assert.equal(snapRepo.getStats().totalItems, 41);
    } finally {
      snapDb.close();
    }
  } finally {
    source.cleanup();
    target.cleanup();
  }
});

test('Web capture keeps rawMetadata: /api/fetch returns it, POST /api/items stores it, MCP agrees', async () => {
  const fetched = {
    type: 'web' as const,
    data: {
      source: 'github' as const,
      url: 'https://github.com/example/capture-test',
      title: 'capture-test',
      author: 'example',
      sourceDate: '2026-01-01',
      description: null,
      content: 'README',
      externalLinks: ['https://example.org/docs'],
      metadata: { stars: 7, language: 'TypeScript' },
      suggestedDraft: {
        kind: 'article' as const,
        title: 'capture-test',
        body: 'README',
        url: 'https://github.com/example/capture-test',
        author: 'example',
        sourceDate: '2026-01-01',
        tags: ['GitHub'],
      },
    },
  };
  const requested: string[] = [];
  const { app, cleanup } = createTestContext({}, true, {
    fetchTarget: async (target) => {
      requested.push(target);
      return fetched;
    },
  });
  try {
    const fetchRes = await app.request('/api/fetch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://github.com/example/capture-test' }),
    });
    assert.equal(fetchRes.status, 200);
    const fetchJson = (await fetchRes.json()) as any;
    const expectedMeta = {
      fetcher: 'web',
      source: 'github',
      stars: 7,
      language: 'TypeScript',
      externalLinks: ['https://example.org/docs'],
    };
    assert.deepEqual(fetchJson.rawMetadata, expectedMeta);
    assert.equal(fetchJson.existingItem, null);

    // What CaptureModal sends after a fetch.
    const draft = fetchJson.data.suggestedDraft;
    const saveRes = await app.request('/api/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...draft, rawMetadata: fetchJson.rawMetadata }),
    });
    assert.equal(saveRes.status, 201);
    const saved = (await saveRes.json()) as any;
    const getRes = await app.request(`/api/items/${saved.item.id}`);
    assert.deepEqual(((await getRes.json()) as any).rawMetadata, expectedMeta);

    // A second fetch now reports the saved item, and MCP returns the same rawMetadata.
    const again = (await (
      await app.request('/api/fetch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: 'https://github.com/example/capture-test' }),
      })
    ).json()) as any;
    assert.equal(again.existingItem?.id, saved.item.id);

    const mcpRes = await mcpRpc(app, {
      method: 'tools/call',
      params: { name: 'vault_fetch_url', arguments: { url: 'https://github.com/example/capture-test' } },
    });
    const mcpJson = (await mcpRes.json()) as any;
    const summary = JSON.parse(mcpJson.result.content[0].text);
    assert.deepEqual(summary.rawMetadata, expectedMeta);
    assert.equal(summary.alreadySavedInVault?.id, saved.item.id);
    assert.equal(requested.length, 3);
  } finally {
    cleanup();
  }
});

test('X fetch settings: /api/fetch/status names the routes without the token, and /api/fetch passes them on', async () => {
  const token = 'status-test-bearer-token';
  const seen: Array<Record<string, unknown>> = [];
  const { app, cleanup } = createTestContext({ xApiBearerToken: token, allowFxTwitterFallback: true }, false, {
    fetchTarget: async (target, options) => {
      seen.push({ ...options });
      if (seen.length === 1) throw new Error('stop here');
      const draft = { kind: 'tweet' as const, title: 't', body: 'b', url: target, author: '@a', sourceDate: null, tags: [] };
      const data = { source: 'oembed', canonicalUrl: target, posts: [], ancestors: [], quoted: [], notes: [], externalLinks: [], diagnostics: { photosLeftOut: 1 }, suggestedDraft: draft };
      return { type: 'x_thread', data } as any;
    },
  });
  try {
    const statusRes = await app.request('/api/fetch/status');
    assert.equal(statusRes.status, 200);
    const statusText = await statusRes.text();
    assert.deepEqual(JSON.parse(statusText), { xApi: true, fxtwitter: true });
    assert.equal(statusText.includes(token), false);

    const post = (body: Record<string, unknown>) =>
      app.request('/api/fetch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: 'https://x.com/a/status/1', ...body }),
      });
    // Left out, the server's setting applies; sent, the dialog's choice wins. The token goes to the fetcher only.
    const failed = await post({});
    assert.equal(failed.status, 422);
    assert.equal((await failed.text()).includes(token), false);
    // Turned off in the dialog although the server allows it: kept, so the image worker leaves fxtwitter out too.
    const declined = (await (await post({ allowFxTwitterFallback: false })).json()) as any;
    assert.equal(declined.rawMetadata.fxtwitterDeclined, true);
    assert.equal(declined.rawMetadata.diagnostics.photosLeftOut, 1);
    assert.deepEqual(
      seen.map((o) => [o.xApiBearerToken, o.allowFxTwitterFallback]),
      [
        [token, true],
        [token, false],
      ]
    );
  } finally {
    cleanup();
  }
});

test('import accepts a bare array of items, with or without the web UI envelope', async () => {
  const ctx = createTestContext({}, false);
  try {
    const items = [
      {
        id: 137,
        kind: 'tweet',
        title: 'A post kept as a bare array',
        body: 'body text',
        url: 'https://x.com/someone/status/1000000000000000001',
        author: '@someone',
        memo: null,
        sourceDate: '2026-12-07',
        createdAt: '2026-12-07T09:06:43.184Z',
        tags: ['a', 'b'],
      },
      { id: 152, kind: 'article', title: 'A page', body: 'page body', url: 'https://example.com/page', tags: [] },
    ];

    // The web UI wraps the parsed file in { data, ... }.
    const wrapped = await ctx.app.request('/api/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: items, autoLink: true, bootstrapProjects: false }),
    });
    assert.equal(wrapped.status, 200);
    const wrappedJson = (await wrapped.json()) as any;
    assert.equal(wrappedJson.imported, 2);
    assert.equal(wrappedJson.stats.totalItems, 2);
    // An empty vault keeps the file's ids.
    const kept = await ctx.app.request('/api/items/137');
    assert.equal(kept.status, 200);
    assert.deepEqual(((await kept.json()) as any).tags.sort(), ['a', 'b']);

    // A bare array posted directly (curl) also works; the same items are skipped as duplicates.
    const bare = await ctx.app.request('/api/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(items),
    });
    assert.equal(bare.status, 200);
    const bareJson = (await bare.json()) as any;
    assert.equal(bareJson.imported, 0);
    assert.equal(bareJson.skipped, 2);

    // A broken item is named instead of failing halfway through.
    const broken = await ctx.app.request('/api/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: [items[0], { kind: 'photo', title: 'x', body: '' }] }),
    });
    assert.equal(broken.status, 400);
    assert.match(((await broken.json()) as any).error, /item 2 has no valid kind/);
    assert.equal(ctx.repo.getStats().totalItems, 2);
  } finally {
    ctx.cleanup();
  }
});
