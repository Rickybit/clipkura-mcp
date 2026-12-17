import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import vm from 'node:vm';
import { getShareConfig, type ShareConfig } from '../config.js';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { createApp } from '../server/app.js';
import { createTestConfig } from '../testing/golden.js';
import type { ShareLink, ShareLinksState } from '../types.js';
import { encryptSharePage } from './encrypted.js';
import { createGitHubPublisher, SharePublishError, type SharePublisher } from './github.js';
import { publishShareLink, removeExpiredShareLinks, revokeShareLink } from './links.js';

// --- The page in the browser ---------------------------------------------------

/**
 * Runs the page's own script against a minimal DOM; resolves with what it showed.
 * `now` is the moment the page is opened (default: the real clock).
 */
async function openInBrowser(
  html: string,
  hash: string,
  now?: Date
): Promise<{ title: string; main: string; status: string }> {
  const payload = /<script type="application\/json" id="payload">([^<]*)<\/script>/.exec(html)?.[1];
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
  const expires = /data-expires="([^"]+)"/.exec(html)?.[1] ?? null;
  assert.ok(payload && script);
  const status = { textContent: '' };
  const main = { innerHTML: '', addEventListener: () => {} };
  const document = {
    title: '',
    documentElement: { getAttribute: (name: string) => (name === 'data-expires' ? expires : null) },
    getElementById: (id: string) => (id === 'status' ? status : id === 'payload' ? { textContent: payload } : null),
    querySelector: (sel: string) => (sel === 'main' ? main : null),
  };
  vm.runInNewContext(script, {
    document,
    location: { hash },
    crypto: globalThis.crypto,
    atob,
    TextDecoder,
    Uint8Array,
    ...(now ? { Date: { parse: Date.parse, now: () => now.getTime() } } : {}),
  });
  for (let i = 0; i < 100 && !main.innerHTML && !status.textContent; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
  }
  return { title: document.title, main: main.innerHTML, status: status.textContent };
}

const PARTS = { title: '秘密のタイトル', main: '<h1>秘密のタイトル</h1><p>中身 &amp; 本文</p>' };
const LATER = new Date(Date.now() + 86_400_000).toISOString();

test('the published page holds only ciphertext and opens with the key from the link', async () => {
  const { html, key } = encryptSharePage(PARTS, LATER);
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.doesNotMatch(html, /秘密|中身/, 'nothing readable without the key');
  assert.match(html, /<title>共有ページ<\/title>/);
  assert.match(html, /name="robots" content="noindex, nofollow, noarchive"/);

  // The CSP allows exactly the inline viewer script.
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
  const hash = createHash('sha256').update(script, 'utf8').digest('base64');
  assert.match(html, new RegExp(`script-src 'sha256-${hash.replace(/[+/]/g, '\\$&')}'`));
  assert.equal(html.match(/<script>/g)?.length, 1);

  const opened = await openInBrowser(html, `#${key}`);
  assert.equal(opened.title, PARTS.title);
  assert.equal(opened.main, PARTS.main);

  // A fresh page uses a fresh key.
  assert.notEqual(encryptSharePage(PARTS, LATER).key, key);
});

test('the page explains a missing or wrong key and an expired link', async () => {
  const { html, key } = encryptSharePage(PARTS, LATER);
  assert.match((await openInBrowser(html, '')).status, /鍵が含まれていません/);
  const other = encryptSharePage(PARTS, LATER).key;
  const wrong = await openInBrowser(html, `#${other}`);
  assert.equal(wrong.main, '');
  assert.match(wrong.status, /開けませんでした/);
  assert.match((await openInBrowser(html, `#${key.slice(0, 20)}`)).status, /開けませんでした/);

  const expired = encryptSharePage(PARTS, new Date(Date.now() - 1000).toISOString());
  const late = await openInBrowser(expired.html, `#${expired.key}`);
  assert.equal(late.main, '');
  assert.match(late.status, /公開期限を過ぎています/);
});

// --- GitHub --------------------------------------------------------------------

interface Recorded {
  method: string;
  url: string;
  auth?: string;
  body?: Record<string, unknown>;
}

/** Local stand-in for the GitHub contents API; never reaches GitHub. */
async function withGitHub(
  respond: (req: Recorded) => { status: number; body?: unknown },
  fn: (apiBaseUrl: string, requests: Recorded[]) => Promise<void>
) {
  const requests: Recorded[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const rec: Recorded = {
        method: req.method ?? '',
        url: req.url ?? '',
        auth: req.headers.authorization,
        body: raw ? JSON.parse(raw) : undefined,
      };
      requests.push(rec);
      const out = respond(rec);
      res.statusCode = out.status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(out.body ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`, requests);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

const GH = { owner: 'someone', repo: 'clipkura-share', branch: 'main', token: 'ghp_secret' };

test('the publisher writes and deletes files through the contents API', async () => {
  await withGitHub(
    (req) => {
      if (req.method === 'PUT') return { status: 201 };
      if (req.method === 'GET' && req.url.includes('/gone/')) return { status: 404 };
      if (req.method === 'GET') return { status: 200, body: { sha: 'abc123' } };
      return { status: 200 };
    },
    async (apiBaseUrl, requests) => {
      const pub = createGitHubPublisher({ ...GH, apiBaseUrl });
      await pub.put('s/0123/index.html', '<p>ページ</p>', 'Add share 0123');
      assert.equal(await pub.remove('s/0123/index.html', 'Remove share 0123'), 'deleted');
      assert.equal(await pub.remove('s/gone/index.html', 'Remove share gone'), 'missing');

      const [put, get, del] = requests;
      assert.equal(put.method, 'PUT');
      assert.equal(put.url, '/repos/someone/clipkura-share/contents/s/0123/index.html');
      assert.equal(put.auth, 'Bearer ghp_secret');
      assert.equal(put.body?.message, 'Add share 0123');
      assert.equal(put.body?.branch, 'main');
      assert.equal(Buffer.from(String(put.body?.content), 'base64').toString('utf8'), '<p>ページ</p>');
      assert.equal(get.url, '/repos/someone/clipkura-share/contents/s/0123/index.html?ref=main');
      assert.equal(del.method, 'DELETE');
      assert.deepEqual(del.body, { message: 'Remove share 0123', sha: 'abc123', branch: 'main' });
    }
  );
});

test('publisher errors say what to fix and never show the token', async () => {
  await withGitHub(
    () => ({ status: 403, body: { message: 'Resource not accessible by personal access token ghp_secret' } }),
    async (apiBaseUrl) => {
      const pub = createGitHubPublisher({ ...GH, apiBaseUrl });
      await assert.rejects(pub.put('s/x/index.html', 'x', 'm'), (err: Error) => {
        assert.ok(err instanceof SharePublishError);
        assert.match(err.message, /Contents: Read and write/);
        assert.doesNotMatch(err.message, /ghp_secret/);
        assert.match(err.message, /\[redacted\]/);
        return true;
      });
    }
  );
  await withGitHub(
    () => ({ status: 404, body: { message: 'Not Found' } }),
    async (apiBaseUrl) => {
      await assert.rejects(createGitHubPublisher({ ...GH, apiBaseUrl }).put('a', 'b', 'c'), /リポジトリかブランチが見つかりません/);
    }
  );
});

// --- Links ---------------------------------------------------------------------

function fakePublisher() {
  const files = new Map<string, string>();
  let failNext = false;
  const pub: SharePublisher & { files: Map<string, string>; failOnce: () => void } = {
    files,
    failOnce: () => {
      failNext = true;
    },
    async put(path, content) {
      if (failNext) {
        failNext = false;
        throw new SharePublishError('GitHub API がエラーを返しました（HTTP 500）', 500);
      }
      files.set(path, content);
    },
    async remove(path) {
      if (failNext) {
        failNext = false;
        throw new SharePublishError('GitHub に接続できませんでした: timeout', null);
      }
      return files.delete(path) ? 'deleted' : 'missing';
    },
  };
  return pub;
}

function setup() {
  const repo = new VaultRepository(openDatabase(':memory:'));
  repo.upsertProject({ slug: 'keyboard', name: '自作キーボード' });
  repo.createItem({ kind: 'idea', title: '親指キー', body: '考え', tags: ['QMK'], projectSlugs: ['keyboard'] });
  return repo;
}

const PAGES = { pagesUrl: 'https://someone.github.io/clipkura-share/', dir: 's' };
const NOW = new Date('2026-12-10T00:00:00.000Z');

test('publishing stores the page on GitHub and the link with its key locally', async () => {
  const repo = setup();
  const pub = fakePublisher();
  const res = await publishShareLink(repo, pub, PAGES, { type: 'project', slug: 'keyboard' }, {}, 7, NOW);
  assert.equal(res.status, 'ok');
  const share = (res as { share: ShareLink }).share;
  assert.match(share.id, /^[0-9a-f]{24}$/);
  assert.equal(share.status, 'active');
  assert.equal(share.title, '自作キーボード');
  assert.equal(share.sourceLabel, '自作キーボード');
  assert.equal(share.itemCount, 1);
  assert.equal(share.expiresAt, '2026-12-17T00:00:00.000Z');
  const [url, key] = (share.link ?? '').split('#');
  assert.equal(url, `https://someone.github.io/clipkura-share/s/${share.id}/`);

  const html = pub.files.get(`s/${share.id}/index.html`) ?? '';
  assert.doesNotMatch(html, /親指キー|自作キーボード/);
  // Opened the day it was published, so the test does not depend on today's date.
  const opened = await openInBrowser(html, `#${key}`, NOW);
  assert.match(opened.main, /親指キー/);
  assert.match(opened.main, /2026\/12\/17 まで公開/);

  assert.deepEqual(repo.shares.list().map((s) => s.id), [share.id]);
});

test('nothing is recorded when GitHub refuses the page', async () => {
  const repo = setup();
  const pub = fakePublisher();
  pub.failOnce();
  const res = await publishShareLink(repo, pub, PAGES, { type: 'tags', tags: ['QMK'] }, {}, 1, NOW);
  assert.equal(res.status, 'publish_failed');
  assert.deepEqual(repo.shares.list(), []);
  assert.equal((await publishShareLink(repo, pub, PAGES, { type: 'tags', tags: ['none'] }, {}, 1, NOW)).status, 'empty');
});

test('revoking deletes the page; expired pages are deleted by the cleanup, with retries', async () => {
  const repo = setup();
  const pub = fakePublisher();
  const a = (await publishShareLink(repo, pub, PAGES, { type: 'project', slug: 'keyboard' }, {}, 1, NOW)) as { share: ShareLink };
  const b = (await publishShareLink(repo, pub, PAGES, { type: 'tags', tags: ['QMK'] }, {}, 7, NOW)) as { share: ShareLink };
  const c = (await publishShareLink(repo, pub, PAGES, { type: 'tags', tags: ['QMK'] }, {}, 30, NOW)) as { share: ShareLink };

  const revoked = await revokeShareLink(repo, pub, c.share.id, NOW);
  assert.equal(revoked.status, 'ok');
  assert.equal((revoked as { share: ShareLink }).share.status, 'revoked');
  assert.equal((revoked as { share: ShareLink }).share.link, null);
  assert.equal(pub.files.has(`s/${c.share.id}/index.html`), false);
  assert.equal((await revokeShareLink(repo, pub, c.share.id, NOW)).status, 'not_found');

  const twoDaysLater = new Date(NOW.getTime() + 2 * 86_400_000);
  pub.failOnce();
  assert.deepEqual(await removeExpiredShareLinks(repo, pub, twoDaysLater), { removed: 0, failed: 1 });
  assert.equal(repo.shares.get(a.share.id)?.status, 'active');
  assert.match(repo.shares.get(a.share.id)?.lastError ?? '', /接続できませんでした/);

  assert.deepEqual(await removeExpiredShareLinks(repo, pub, twoDaysLater), { removed: 1, failed: 0 });
  const expired = repo.shares.get(a.share.id);
  assert.equal(expired?.status, 'expired');
  assert.equal(expired?.lastError, null);
  assert.equal(pub.files.has(`s/${a.share.id}/index.html`), false);
  assert.equal(repo.shares.get(b.share.id)?.status, 'active', 'not due yet');
  assert.deepEqual(repo.shares.list().map((s) => s.id)[0], b.share.id, 'active links first');
});

// --- Config --------------------------------------------------------------------

test('share links need a repository and a token; the Pages address follows the repository', () => {
  assert.equal(getShareConfig({}).enabled, false);
  assert.equal(getShareConfig({}).disabledReason, null);
  const on = getShareConfig({ SHARE_ENABLED: 'true', SHARE_GITHUB_REPO: 'Someone/clipkura-share', SHARE_GITHUB_TOKEN: 't' });
  assert.equal(on.enabled, true);
  assert.equal(on.owner, 'Someone');
  assert.equal(on.branch, 'main');
  assert.equal(on.pagesUrl, 'https://someone.github.io/clipkura-share/');
  assert.equal(
    getShareConfig({ SHARE_ENABLED: 'true', SHARE_GITHUB_REPO: 'Someone/someone.github.io', SHARE_GITHUB_TOKEN: 't' }).pagesUrl,
    'https://someone.github.io/'
  );
  assert.equal(
    getShareConfig({
      SHARE_ENABLED: 'true',
      SHARE_GITHUB_REPO: 'a/b',
      SHARE_GITHUB_TOKEN: 't',
      SHARE_PAGES_URL: 'https://share.example.com',
    }).pagesUrl,
    'https://share.example.com/'
  );
  assert.equal(getShareConfig({ SHARE_ENABLED: 'true' }).disabledReason, 'missing SHARE_GITHUB_REPO, SHARE_GITHUB_TOKEN');
  assert.equal(
    getShareConfig({ SHARE_ENABLED: 'true', SHARE_GITHUB_REPO: 'no-slash', SHARE_GITHUB_TOKEN: 't' }).disabledReason,
    'SHARE_GITHUB_REPO must look like owner/repository'
  );
  assert.equal(
    getShareConfig({ SHARE_ENABLED: 'true', SHARE_GITHUB_REPO: 'a/b', SHARE_GITHUB_TOKEN: 't', SHARE_PAGES_URL: 'http://x' })
      .enabled,
    false
  );
});

// --- REST ----------------------------------------------------------------------

test('REST: list, publish and revoke links', async () => {
  const repo = setup();
  const off = createApp(repo, createTestConfig());
  const state = (await (await off.request('/api/shares')).json()) as ShareLinksState;
  assert.deepEqual(state, { enabled: false, disabledReason: null, repo: null, pagesUrl: null, shares: [] });
  const body = JSON.stringify({ source: { type: 'project', slug: 'keyboard' }, days: 7 });
  const json = { 'content-type': 'application/json' };
  assert.equal((await off.request('/api/shares', { method: 'POST', headers: json, body })).status, 409);

  await withGitHub(
    (req) => (req.method === 'GET' ? { status: 200, body: { sha: 's1' } } : { status: req.method === 'PUT' ? 201 : 200 }),
    async (apiBaseUrl, requests) => {
      const share: ShareConfig = {
        ...getShareConfig({ SHARE_ENABLED: 'true', SHARE_GITHUB_REPO: 'someone/clipkura-share', SHARE_GITHUB_TOKEN: 'tok' }),
        apiBaseUrl,
      };
      const app = createApp(repo, createTestConfig({ share }));
      const created = await app.request('/api/shares', { method: 'POST', headers: json, body });
      assert.equal(created.status, 201);
      const { share: link } = (await created.json()) as { share: ShareLink };
      assert.match(link.link ?? '', /^https:\/\/someone\.github\.io\/clipkura-share\/s\/[0-9a-f]{24}\/#[A-Za-z0-9_-]{43}$/);
      assert.equal(requests[0].method, 'PUT');

      const listed = (await (await app.request('/api/shares')).json()) as ShareLinksState;
      assert.equal(listed.enabled, true);
      assert.equal(listed.repo, 'someone/clipkura-share');
      assert.equal(listed.shares.length, 1);

      const bad = JSON.stringify({ source: { type: 'project', slug: 'keyboard' }, days: 2 });
      assert.equal((await app.request('/api/shares', { method: 'POST', headers: json, body: bad })).status, 400);
      assert.equal((await app.request('/api/shares/not-an-id', { method: 'DELETE' })).status, 400);
      assert.equal((await app.request(`/api/shares/${'0'.repeat(24)}`, { method: 'DELETE' })).status, 404);
      const del = await app.request(`/api/shares/${link.id}`, { method: 'DELETE' });
      assert.equal(del.status, 200);
      assert.equal(((await del.json()) as { share: ShareLink }).share.status, 'revoked');
    }
  );
});
