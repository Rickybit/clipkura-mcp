import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../db/schema.js';
import { VaultRepository } from '../db/vault.js';
import type { SafeFetchResponse } from '../fetchers/ssrf.js';
import type { FetchedTarget, FetchXThreadOptions, WebFetchResult, XThreadResult } from '../fetchers/types.js';
import { getPageImage } from '../fetchers/web.js';
import { createApp } from '../server/app.js';
import { buildCaptureRawMetadata, collectFetchedImages } from '../services/capture.js';
import { saveItem } from '../services/save-item.js';
import { createTestConfig } from '../testing/golden.js';
import { imagesFromMetadata, MediaWorker, sniffImageType, type ImageHttp, type MediaWorkerOptions } from './worker.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 2)]);

function response(buffer: Buffer, status = 200): SafeFetchResponse {
  return { ok: status >= 200 && status < 300, status, finalUrl: '', headers: new Headers(), buffer };
}

function webPage(url: string, images: WebFetchResult['images']): FetchedTarget {
  return {
    type: 'web',
    data: {
      source: 'web',
      url,
      title: 'Page',
      author: null,
      sourceDate: null,
      description: null,
      content: 'text',
      externalLinks: [],
      images,
      metadata: { hostname: new URL(url).hostname },
      suggestedDraft: { kind: 'article', title: 'Page', body: 'text', url, author: null, sourceDate: null, tags: [] },
    },
  };
}

/** An X post as a route that got its photo gives it. */
function xPost(url: string, photo: string): FetchedTarget {
  return {
    type: 'x_thread',
    data: {
      source: 'fxtwitter',
      canonicalUrl: url,
      posts: [{ id: '1', author: 'a', text: 't', media: [{ type: 'photo', url: photo, width: 4, height: 3 }] }],
      ancestors: [],
      quoted: [],
    } as unknown as XThreadResult,
  };
}

/** rawMetadata of an X post saved as text only (oEmbed), its photos left out. */
const TEXT_ONLY = { fetcher: 'x_thread', source: 'oembed', postCount: 1, diagnostics: { photosLeftOut: 2 }, notes: [] };

function setup(
  options: {
    http?: ImageHttp;
    fetchTarget?: (url: string, options: FetchXThreadOptions) => Promise<FetchedTarget>;
    worker?: Partial<MediaWorkerOptions>;
  } = {}
) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-media-'));
  const mediaDir = path.join(tmp, 'media');
  const db = openDatabase(':memory:');
  const repo = new VaultRepository(db, { autoFetchImages: true });
  const requested: string[] = [];
  const http: ImageHttp =
    options.http ??
    (async (url) => {
      requested.push(url);
      return response(url.endsWith('.jpg') ? JPEG : PNG);
    });
  const worker = new MediaWorker(repo, {
    mediaDir,
    pollIntervalMs: 60_000,
    http,
    fetchTarget: options.fetchTarget ?? (async () => assert.fail('unexpected re-fetch')),
    log: () => {},
    ...options.worker,
  });
  const cleanup = () => {
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  return { db, repo, worker, mediaDir, requested, cleanup };
}

test('sniffImageType accepts JPEG, PNG, GIF and WebP only', () => {
  assert.equal(sniffImageType(JPEG), '.jpg');
  assert.equal(sniffImageType(PNG), '.png');
  assert.equal(sniffImageType(Buffer.from('GIF89a......')), '.gif');
  assert.equal(sniffImageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), '.webp');
  assert.equal(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(sniffImageType(Buffer.from('<!doctype html><html>')), null);
});

test('getPageImage resolves og:image against the page and keeps declared sizes', () => {
  const html = `<meta property="og:image" content="/img/card.png">
    <meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`;
  assert.deepEqual(getPageImage(html, 'https://example.com/post/1'), [
    { url: 'https://example.com/img/card.png', width: 1200, height: 630 },
  ]);
  assert.deepEqual(getPageImage('<meta name="twitter:image" content="https://cdn.example.com/a.jpg">', 'https://example.com/'), [
    { url: 'https://cdn.example.com/a.jpg' },
  ]);
  assert.deepEqual(getPageImage('<meta property="og:image" content="javascript:alert(1)">', 'https://example.com/'), []);
  assert.deepEqual(getPageImage('<title>none</title>', 'https://example.com/'), []);
});

test('collectFetchedImages takes the thread and quoted photos, not replies, and caps the count', () => {
  const photo = (n: number) => ({ type: 'photo' as const, url: `https://pbs.twimg.com/media/p${n}.jpg`, mediumUrl: `https://pbs.twimg.com/media/p${n}.jpg?name=medium` });
  const post = (media: ReturnType<typeof photo>[]) => ({ media }) as never;
  const fetched = {
    type: 'x_thread',
    data: {
      posts: [post([photo(1), photo(2)]), post([photo(2)])],
      quoted: [post([photo(3)])],
      replies: [post([photo(9)])],
    },
  } as unknown as FetchedTarget;
  assert.deepEqual(
    collectFetchedImages(fetched).map((i) => i.url),
    ['p1', 'p2', 'p3'].map((p) => `https://pbs.twimg.com/media/${p}.jpg?name=medium`)
  );
  const many = webPage('https://example.com/', Array.from({ length: 12 }, (_, i) => ({ url: `https://example.com/${i}.png` })));
  assert.equal(collectFetchedImages(many).length, 8);
  assert.deepEqual(buildCaptureRawMetadata(webPage('https://example.com/', [])).images, undefined);
});

test('imagesFromMetadata trusts a capture (even with no images) and asks for a re-fetch otherwise', () => {
  assert.equal(imagesFromMetadata(null), null);
  assert.equal(imagesFromMetadata({ note: 'hand-written' }), null);
  assert.deepEqual(imagesFromMetadata({ fetcher: 'web' }), []);
  assert.deepEqual(imagesFromMetadata({ fetcher: 'web', images: [{ url: 'https://example.com/a.png', width: 2, height: 1 }, { nope: 1 }] }), [
    { url: 'https://example.com/a.png', width: 2, height: 1 },
  ]);
});

test('a saved capture is queued once and its images are downloaded and shown on the item', async () => {
  const { repo, worker, mediaDir, requested, cleanup } = setup();
  try {
    const saved = saveItem(repo, {
      kind: 'article',
      title: 'A page',
      body: 'text',
      url: 'https://example.com/page',
      rawMetadata: buildCaptureRawMetadata(
        webPage('https://example.com/page', [{ url: 'https://example.com/a.png', width: 1200, height: 630 }, { url: 'https://example.com/b.jpg' }])
      ),
    });
    assert.equal(saved.status, 'created');
    const id = saved.status === 'created' ? saved.item.id : 0;
    assert.equal(repo.media.getStatus(id)?.status, 'pending');
    // Saving again by URL does not queue it a second time.
    assert.equal(repo.media.enqueueIfNew(id), false);

    const outcome = await worker.processNext();
    assert.deepEqual(outcome, { status: 'done', itemId: id, images: 2 });
    assert.deepEqual(requested, ['https://example.com/a.png', 'https://example.com/b.jpg']);

    const item = repo.getItemById(id)!;
    assert.equal(item.images?.length, 2);
    assert.match(item.images![0].url, new RegExp(`^/media/items/${id}/1-[0-9a-f]{8}\\.png$`));
    assert.match(item.images![1].url, /\.jpg$/);
    assert.equal(item.images![0].width, 1200);
    assert.equal(item.images![1].width, null);
    assert.ok(fs.existsSync(path.join(mediaDir, item.images![0].url.replace(/^\/media\//, ''))));
    assert.equal((await worker.processNext()).status, 'idle');

    // Items without images carry no images field at all.
    const plain = saveItem(repo, { kind: 'idea', title: 'No URL', body: '' });
    assert.equal(plain.status === 'created' && plain.item.images, undefined);
    assert.equal(plain.status === 'created' && repo.media.getStatus(plain.item.id), null);
  } finally {
    cleanup();
  }
});

test('items saved without capture metadata are fetched again; a refresh replaces the old files', async () => {
  let fetches = 0;
  const { repo, worker, mediaDir, cleanup } = setup({
    fetchTarget: async (url) => {
      fetches += 1;
      return webPage(url, [{ url: `https://example.com/v${fetches}.png` }]);
    },
  });
  try {
    const saved = saveItem(repo, { kind: 'article', title: 'Saved over MCP', body: 'b', url: 'https://example.com/mcp' });
    const id = saved.status === 'created' ? saved.item.id : 0;
    assert.equal((await worker.processNext()).status, 'done');
    const first = repo.getItemById(id)!.images![0].url;

    assert.equal(repo.media.enqueue(id), true);
    assert.equal((await worker.processNext()).status, 'done');
    const second = repo.getItemById(id)!.images![0].url;
    assert.notEqual(first, second);
    assert.equal(fetches, 2);
    assert.deepEqual(fs.readdirSync(path.join(mediaDir, 'items', String(id))), [path.basename(second)]);
  } finally {
    cleanup();
  }
});

test('an X post saved as text only gets its photos once the server can read them, never via fxtwitter if declined', async () => {
  const asked: FetchXThreadOptions[] = [];
  const fetchTarget = async (url: string, options: FetchXThreadOptions) => {
    asked.push(options);
    return xPost(url, 'https://pbs.twimg.com/media/p.jpg');
  };
  const save = (repo: VaultRepository, n: number, raw: Record<string, unknown>) => {
    const saved = saveItem(repo, { kind: 'tweet', title: `Post ${n}`, body: 'b', url: `https://x.com/a/status/210000000000000000${n}`, rawMetadata: raw });
    return saved.status === 'created' ? saved.item.id : 0;
  };

  // Nothing to read it with: done without a request, and not counted as missing.
  const none = setup({ fetchTarget });
  try {
    const id = save(none.repo, 1, TEXT_ONLY);
    assert.deepEqual(await none.worker.processNext(), { status: 'done', itemId: id, images: 0 });
    assert.equal(asked.length, 0);
    assert.equal(none.repo.media.stats(true).missing, 0);
    assert.equal(none.repo.media.enqueueMissing(), 0);

    // The server gets fxtwitter: the post counts as missing, the backfill queues it, and the photo comes in.
    const routes = { xApi: false, fxtwitter: true };
    assert.equal(none.repo.media.stats(true, routes).missing, 1);
    assert.equal(none.repo.media.enqueueMissing(undefined, routes), 1);
    const withFx = new MediaWorker(none.repo, { mediaDir: none.mediaDir, pollIntervalMs: 60_000, http: async () => response(JPEG), fetchTarget, log: () => {}, allowFxTwitterFallback: true });
    assert.deepEqual(await withFx.processNext(), { status: 'done', itemId: id, images: 1 });
    assert.equal(asked[0].allowFxTwitterFallback, true);
    assert.equal(asked[0].mode, 'post');
    assert.equal(none.repo.getItemById(id)!.images?.length, 1);
    assert.equal(none.repo.media.stats(true, routes).missing, 0, 'with its photo it is no longer missing');
  } finally {
    none.cleanup();
  }

  // A capture that turned fxtwitter off is never sent there; the X API may still read it.
  asked.length = 0;
  const declined = setup({ fetchTarget, worker: { allowFxTwitterFallback: true } });
  try {
    const raw = { ...TEXT_ONLY, fxtwitterDeclined: true };
    const id = save(declined.repo, 2, raw);
    assert.deepEqual(await declined.worker.processNext(), { status: 'done', itemId: id, images: 0 });
    assert.equal(asked.length, 0);
    assert.equal(declined.repo.media.enqueueMissing(undefined, { xApi: false, fxtwitter: true }), 0);
    assert.equal(declined.repo.media.enqueueMissing(undefined, { xApi: true, fxtwitter: true }), 1);
    const withApi = new MediaWorker(declined.repo, { mediaDir: declined.mediaDir, pollIntervalMs: 60_000, http: async () => response(JPEG), fetchTarget, log: () => {}, allowFxTwitterFallback: true, xApiBearerToken: 'tok' });
    assert.equal((await withApi.processNext()).status, 'done');
    assert.equal(asked[0].allowFxTwitterFallback, false);
    assert.equal(asked[0].xApiBearerToken, 'tok');
  } finally {
    declined.cleanup();
  }

  // A text-only post without photos, and one whose photos are already known, are never read again.
  asked.length = 0;
  const plain = setup({ fetchTarget, worker: { allowFxTwitterFallback: true, xApiBearerToken: 'tok' } });
  try {
    save(plain.repo, 3, { ...TEXT_ONLY, diagnostics: { photosLeftOut: 0 } });
    save(plain.repo, 4, { fetcher: 'x_thread', source: 'fxtwitter', videosRead: true, images: [{ url: 'https://pbs.twimg.com/media/k.png' }] });
    assert.equal((await plain.worker.processNext()).status, 'done');
    assert.equal((await plain.worker.processNext()).status, 'done');
    assert.equal(asked.length, 0);
  } finally {
    plain.cleanup();
  }
});

const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(32, 3)]);
const video = (seconds: number | null) => ({
  seconds,
  files: [632_000, 950_000, 10_368_000].map((bitrate) => ({ url: `https://video.twimg.com/v/${bitrate}.mp4`, bitrate })),
});
const withVideo = (seconds: number | null) => ({
  fetcher: 'x_thread',
  source: 'fxtwitter',
  videosRead: true,
  images: [{ url: 'https://pbs.twimg.com/poster.jpg', width: 4, height: 3, video: video(seconds) }],
});
function savedPost(repo: VaultRepository, n: number, rawMetadata: Record<string, unknown>): number {
  const saved = saveItem(repo, { kind: 'tweet', title: `Post ${n}`, body: 'b', url: `https://x.com/a/status/${n}`, rawMetadata });
  assert.equal(saved.status, 'created');
  return saved.status === 'created' ? saved.item.id : 0;
}
const on = { videos: { enabled: true, maxSeconds: 60 } };

test('a video is kept as its poster and a small copy; long ones, and all when it is off, only as the poster', async () => {
  const requested: string[] = [];
  const http: ImageHttp = async (url) => {
    requested.push(url);
    return response(url.endsWith('.mp4') ? MP4 : JPEG);
  };
  const { repo, worker, mediaDir, cleanup } = setup({ http, worker: on });
  try {
    const save = (n: number, rawMetadata: Record<string, unknown>) =>
      savedPost(repo, n, rawMetadata);
    const short = save(1, withVideo(14.3));
    assert.equal((await worker.processNext()).status, 'done');
    assert.deepEqual(requested, ['https://pbs.twimg.com/poster.jpg', 'https://video.twimg.com/v/950000.mp4']);
    const saved = repo.getItemById(short)!.images![0];
    assert.match(saved.video!.url!, /^\/media\/items\/\d+\/1-[0-9a-f]+\.mp4$/);
    assert.equal(saved.video!.seconds, 14.3);
    assert.equal(repo.media.storedImages(short)[0].video!.bestUrl, 'https://video.twimg.com/v/10368000.mp4');
    const dir = path.join(mediaDir, 'items', String(short));
    assert.equal(fs.readdirSync(dir).length, 2);

    // Fetched again: new files, and the old video goes with the old poster.
    repo.media.enqueue(short);
    await worker.processNext();
    assert.equal(fs.readdirSync(dir).length, 2);
    assert.ok(fs.existsSync(path.join(mediaDir, repo.media.storedImages(short)[0].video!.file!)));

    const long = save(2, withVideo(61));
    await worker.processNext();
    assert.deepEqual(repo.getItemById(long)!.images![0].video, { url: null, notSaved: 'long', seconds: 61 });
  } finally {
    cleanup();
  }

  const off = setup();
  try {
    const id = savedPost(off.repo, 3, withVideo(5));
    await off.worker.processNext();
    assert.equal(off.repo.getItemById(id)!.images![0].video!.notSaved, 'off');
    assert.deepEqual(off.requested, ['https://pbs.twimg.com/poster.jpg']);
  } finally {
    off.cleanup();
  }
});

test('a video that cannot be downloaded, or is no MP4, leaves the item done with its poster', async () => {
  for (const answer of [response(Buffer.alloc(0), 403), response(Buffer.from('<!doctype html><html></html>'))]) {
    const { repo, worker, mediaDir, cleanup } = setup({ http: async (url) => (url.endsWith('.mp4') ? answer : response(JPEG)), worker: on });
    try {
      const id = savedPost(repo, 1, withVideo(null));
      assert.equal((await worker.processNext()).status, 'done');
      assert.deepEqual(repo.getItemById(id)!.images![0].video, { url: null, notSaved: 'failed', seconds: null });
      assert.equal(fs.readdirSync(path.join(mediaDir, 'items', String(id))).length, 1);
    } finally {
      cleanup();
    }
  }
});

test('fetching an older post again adds its videos and keeps its photos; never via fxtwitter if declined', async () => {
  const old = { fetcher: 'x_thread', source: 'syndication', images: [{ url: 'https://pbs.twimg.com/old.jpg' }] };
  let reads = 0;
  const fetchTarget = async (url: string): Promise<FetchedTarget> => {
    reads += 1;
    if (url.endsWith('/9')) throw new Error('gone');
    const fetched = xPost(url, 'https://pbs.twimg.com/other.jpg');
    if (fetched.type === 'x_thread') {
      fetched.data.posts[0].media.push({ type: 'video', url: 'https://pbs.twimg.com/p.jpg', mediumUrl: 'https://pbs.twimg.com/p.jpg', video: video(3) });
    }
    return fetched;
  };
  const { repo, worker, cleanup } = setup({
    fetchTarget,
    http: async (url) => response(url.endsWith('.mp4') ? MP4 : JPEG),
    worker: { ...on, allowFxTwitterFallback: true },
  });
  try {
    const run = async (n: number, rawMetadata: Record<string, unknown>) => {
      const id = savedPost(repo, n, rawMetadata);
      await worker.processNext();
      return repo.media.storedImages(id).map((i) => `${i.sourceUrl.split('/').pop()}${i.video?.file ? ' +video' : ''}`);
    };
    assert.deepEqual(await run(1, old), ['old.jpg', 'p.jpg +video']);
    assert.deepEqual(await run(9, old), ['old.jpg'], 'a post that is gone keeps what is known');
    assert.equal(reads, 2);
    assert.deepEqual(await run(2, { ...old, fxtwitterDeclined: true }), ['old.jpg']);
    assert.deepEqual(await run(3, { ...old, source: 'fxtwitter', videosRead: true }), ['old.jpg']);
    assert.equal(reads, 2);
  } finally {
    cleanup();
  }
});

test('non-images are refused and the item is retried later, then given up', async () => {
  const { repo, worker, cleanup } = setup({ http: async () => response(Buffer.from('<svg></svg>')) });
  try {
    const saved = saveItem(repo, {
      kind: 'article',
      title: 'Bad image',
      body: 'b',
      url: 'https://example.com/bad',
      rawMetadata: { fetcher: 'web', images: [{ url: 'https://example.com/evil.svg' }] },
    });
    const id = saved.status === 'created' ? saved.item.id : 0;
    const outcome = await worker.processNext();
    assert.equal(outcome.status, 'failed');
    assert.equal(outcome.status === 'failed' && outcome.willRetry, true);
    assert.match(repo.media.getStatus(id)!.error!, /not a JPEG, PNG, GIF or WebP/);
    assert.equal(repo.getItemById(id)!.images, undefined);
  } finally {
    cleanup();
  }
});

test('REST: status, backfill of older items and re-fetching one item', async () => {
  const { repo, cleanup } = setup();
  try {
    const off = createApp(repo, createTestConfig({ fetchImages: false }));
    assert.equal((await off.request('/api/images/backfill', { method: 'POST' })).status, 409);

    const app = createApp(repo, createTestConfig({ fetchImages: true }));
    // Imported items are not queued on their own; the backfill picks them up.
    repo.importBackup({
      exportedAt: '2026-12-10T00:00:00.000Z',
      total: 2,
      tags: [],
      items: [
        { kind: 'tweet', title: 'Old post', body: 'b', url: 'https://x.com/a/status/1000000000000000001' },
        { kind: 'idea', title: 'Old idea', body: 'b' },
      ],
    });
    const before = (await (await app.request('/api/images/status')).json()) as any;
    assert.equal(before.enabled, true);
    assert.equal(before.missing, 1);

    const backfill = await app.request('/api/images/backfill', { method: 'POST' });
    assert.equal(backfill.status, 202);
    const body = (await backfill.json()) as any;
    assert.equal(body.queued, 1);
    assert.equal(body.status.pending, 1);
    assert.equal(body.status.missing, 0);

    const idea = repo.searchItems({ kind: 'idea' }).items[0];
    assert.equal((await app.request(`/api/items/${idea.id}/images`, { method: 'POST' })).status, 422);
    const post = repo.searchItems({ kind: 'tweet' }).items[0];
    const refetch = await app.request(`/api/items/${post.id}/images`, { method: 'POST' });
    assert.equal(refetch.status, 202);
    assert.equal(((await refetch.json()) as any).status, 'pending');
  } finally {
    cleanup();
  }
});
