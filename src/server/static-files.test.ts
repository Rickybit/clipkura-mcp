import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import { createTestConfig } from '../testing/golden.js';
import { createApp } from './app.js';
import { resolveSafeChildFile } from './static-files.js';

function tree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'static-files-'));
  const base = path.join(root, 'media');
  fs.mkdirSync(path.join(base, 'dir'), { recursive: true });
  fs.writeFileSync(path.join(base, 'ok.png'), 'png');
  fs.writeFileSync(path.join(root, 'secret.txt'), 'TOP SECRET');
  fs.symlinkSync(path.join(root, 'secret.txt'), path.join(base, 'escape.png'));
  fs.symlinkSync(path.join(base, 'ok.png'), path.join(base, 'inside.png'));
  fs.symlinkSync(path.join(base, 'gone.png'), path.join(base, 'dangling.png'));
  fs.symlinkSync(root, path.join(base, 'up'));
  return { root, base, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('resolveSafeChildFile never serves anything outside the base directory', async () => {
  const { base, cleanup } = tree();
  try {
    const cases: Array<[string, string]> = [
      ['ok.png', 'ok'],
      ['/ok.png', 'ok'],
      ['inside.png', 'ok'],
      ['escape.png', 'forbidden'],
      ['up/secret.txt', 'forbidden'],
      ['..%2fsecret.txt', 'forbidden'],
      ['%2e%2e/secret.txt', 'forbidden'],
      ['dir/..%2f..%2fsecret.txt', 'forbidden'],
      ['ok.png%00.txt', 'forbidden'],
      ['ok.png\0', 'forbidden'],
      ['%E0%A4%A', 'forbidden'],
      ['missing.png', 'not_found'],
      ['dangling.png', 'not_found'],
      ['dir', 'not_found'],
      ['', 'not_found'],
    ];
    for (const [rel, expected] of cases) {
      const result = await resolveSafeChildFile(base, rel);
      assert.equal(result.status, expected, rel);
      if (result.status === 'ok') {
        assert.equal(await new Response(result.stream).text(), 'png', rel);
        assert.equal(result.filePath, fs.realpathSync(path.join(base, 'ok.png')));
      }
    }
  } finally {
    cleanup();
  }
});

test('/media/* streams large files in chunks with Content-Length', async () => {
  const { root, base, cleanup } = tree();
  const db = openDatabase(':memory:');
  try {
    const big = Buffer.alloc(3 * 1024 * 1024 + 7);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 0xff;
    fs.writeFileSync(path.join(base, 'big.webp'), big);
    const app = createApp(new VaultRepository(db), { ...createTestConfig(), packageRoot: root, mediaDir: base });

    const res = await app.request('/media/big.webp');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/webp');
    assert.equal(res.headers.get('content-length'), String(big.length));

    // Read from the stream: chunks arrive before the whole file is in memory.
    const reader = res.body!.getReader();
    const chunks: Uint8Array[] = [];
    for (let r = await reader.read(); !r.done; r = await reader.read()) chunks.push(r.value);
    assert.ok(chunks.length > 1, `got ${chunks.length} chunk(s)`);
    assert.ok(chunks[0].byteLength < big.length);
    assert.ok(Buffer.concat(chunks).equals(big));

    // A client that stops early must not leave the file open or break later requests.
    const aborted = await app.request('/media/big.webp');
    await aborted.body!.cancel();
    assert.equal(await (await app.request('/media/ok.png')).text(), 'png');
    assert.equal((await app.request('/media/escape.png')).status, 403);
    assert.equal((await app.request('/media/dir')).status, 404);
  } finally {
    db.close();
    cleanup();
  }
});

const openFds = () => fs.readdirSync('/dev/fd').length;

test('HEAD and unread bodies open no file (a dropped FileHandle crashes Node on GC)', async () => {
  const { root, base, cleanup } = tree();
  const db = openDatabase(':memory:');
  try {
    const app = createApp(new VaultRepository(db), { ...createTestConfig(), packageRoot: root, mediaDir: base });
    const before = openFds();
    for (let i = 0; i < 20; i++) {
      const head = await app.request('/media/ok.png', { method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get('content-length'), '3');
      assert.equal(head.body, null);
      const unread = await resolveSafeChildFile(base, 'ok.png');
      assert.equal(unread.status, 'ok');
    }
    assert.equal(openFds(), before);
  } finally {
    db.close();
    cleanup();
  }
});

test('the served file is the one that was checked, cut at its checked size', async () => {
  const { base, cleanup } = tree();
  try {
    // Replaced between the check and the first read: refuse rather than serve something else.
    const swapped = await resolveSafeChildFile(base, 'ok.png');
    assert.equal(swapped.status, 'ok');
    fs.writeFileSync(path.join(base, 'other.png'), 'other');
    fs.renameSync(path.join(base, 'other.png'), path.join(base, 'ok.png'));
    if (swapped.status === 'ok') {
      await assert.rejects(new Response(swapped.stream).text(), /File changed while being served/);
    }

    // Grown after the check: the body still matches the Content-Length from the check.
    const grown = await resolveSafeChildFile(base, 'ok.png');
    fs.appendFileSync(path.join(base, 'ok.png'), '-and-more');
    assert.ok(grown.status === 'ok' && grown.size === 5);
    if (grown.status === 'ok') assert.equal(await new Response(grown.stream).text(), 'other');
  } finally {
    cleanup();
  }
});

test('/media/* answers one byte range, which Safari needs to play a video', async () => {
  const { base, cleanup } = tree();
  const db = openDatabase(':memory:');
  try {
    fs.writeFileSync(path.join(base, 'v.mp4'), '0123456789');
    const app = createApp(new VaultRepository(db), createTestConfig({ mediaDir: base }));
    const get = async (range?: string) => {
      const res = await app.request('/media/v.mp4', { headers: { host: 'localhost', ...(range ? { range } : {}) } });
      return [res.status, res.headers.get('content-range'), res.headers.get('content-length'), await res.text()];
    };
    assert.deepEqual(await get(), [200, null, '10', '0123456789']);
    assert.deepEqual(await get('bytes=0-1'), [206, 'bytes 0-1/10', '2', '01']);
    assert.deepEqual(await get('bytes=4-'), [206, 'bytes 4-9/10', '6', '456789']);
    assert.deepEqual(await get('bytes=8-99'), [206, 'bytes 8-9/10', '2', '89']);
    assert.deepEqual(await get('bytes=-3'), [206, 'bytes 7-9/10', '3', '789']);
    assert.deepEqual((await get('bytes=10-')).slice(0, 2), [416, 'bytes */10']);
    for (const whole of ['bytes=5-2', 'bytes=0-1,4-5', 'bytes=-', 'lines=1-2']) assert.equal((await get(whole))[0], 200, whole);
    assert.equal((await app.request('/media/v.mp4', { headers: { host: 'localhost' } })).headers.get('content-type'), 'video/mp4');
  } finally {
    db.close();
    cleanup();
  }
});
