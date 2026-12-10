/**
 * fetchXThread end to end against fake ports: a scripted X (syndication JSON,
 * status pages, fxtwitter, images), an in-memory media directory and a fake
 * clock. The real network is stubbed to fail, so every request must go
 * through the injected HttpPort.
 */
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fetchXThread, type FetchXThreadOptions, type XThreadPorts } from './x-thread.js';

const ID = (n: number) => String(1800000000000000000n + BigInt(n));

interface TweetSpec {
  id: string;
  author: string;
  text: string;
  parent?: string;
  quoted?: TweetSpec;
  note?: boolean;
  links?: Array<{ tco: string; url: string }>;
  photos?: string[];
  favs?: number;
}

function tweetJson(t: TweetSpec): Record<string, unknown> {
  return {
    __typename: 'Tweet',
    id_str: t.id,
    text: t.text,
    created_at: 'Wed Jan 15 09:00:00 +0000 2026',
    favorite_count: t.favs ?? 1,
    user: { screen_name: t.author, name: t.author.toUpperCase() },
    ...(t.parent ? { in_reply_to_status_id_str: t.parent } : {}),
    ...(t.note ? { note_tweet: {} } : {}),
    entities: { urls: (t.links ?? []).map((l) => ({ url: l.tco, expanded_url: l.url })) },
    mediaDetails: (t.photos ?? []).map((url) => ({
      type: 'photo',
      media_url_https: url,
      original_info: { width: 640, height: 480 },
    })),
    ...(t.quoted ? { quoted_tweet: tweetJson(t.quoted) } : {}),
  };
}

/** A status page that lists other post IDs and, optionally, a note's full text. */
function page(opts: { ids?: string[]; noteText?: string; links?: Array<{ tco: string; url: string }> } = {}): string {
  return [
    '<html><body><script>',
    ...(opts.ids ?? []).map((id) => `{"rest_id":"${id}"}`),
    opts.noteText ? `{"text":${JSON.stringify(opts.noteText)}}` : '',
    ...(opts.links ?? []).map((l) => `{"expanded_url":"${l.url}","url":"${l.tco}"}`),
    '</script></body></html>',
  ].join('\n');
}

interface FakeWorld {
  tweets?: TweetSpec[];
  /** Unavailable via syndication (404 for every token). */
  missing?: string[];
  /** Keyed by `${author}/${id}`; a number is an HTTP error status. */
  pages?: Record<string, string | number>;
  fx?: Record<string, unknown>;
  images?: Record<string, number>;
  latencyMs?: number;
  files?: Record<string, number>;
}

function makeX(t: TestContext, world: FakeWorld) {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('real network used');
  });
  const tweets = new Map((world.tweets ?? []).map((tw) => [tw.id, tw]));
  const requests: string[] = [];
  const sleeps: number[] = [];
  const files = new Map<string, number>(Object.entries(world.files ?? {}));
  let now = 1_000_000;
  const latency = world.latencyMs ?? 100;

  const respond = (status: number, body: string | Buffer, contentType: string) => ({
    ok: status >= 200 && status < 300,
    status,
    finalUrl: '',
    headers: new Headers({ 'content-type': contentType }),
    buffer: Buffer.isBuffer(body) ? body : Buffer.from(body),
  });

  const ports: XThreadPorts = {
    http: async (url) => {
      now += latency;
      const u = new URL(url);
      if (u.hostname === 'cdn.syndication.twimg.com') {
        const id = u.searchParams.get('id')!;
        requests.push(`synd ${id}`);
        const tw = tweets.get(id);
        if (!tw || world.missing?.includes(id)) return respond(404, '', 'text/plain');
        return respond(200, JSON.stringify(tweetJson(tw)), 'application/json');
      }
      if (u.hostname === 'x.com') {
        const key = u.pathname.replace(/^\//, '').replace('/status/', '/');
        requests.push(`page ${key}`);
        const html = world.pages?.[key];
        if (html === undefined) return respond(404, '', 'text/html');
        if (typeof html === 'number') return respond(html, '', 'text/html');
        return respond(200, html, 'text/html; charset=utf-8');
      }
      if (u.hostname === 'api.fxtwitter.com') {
        const id = u.pathname.split('/').pop()!;
        requests.push(`fx ${id}`);
        const body = world.fx?.[id];
        return body ? respond(200, JSON.stringify(body), 'application/json') : respond(404, '', 'text/plain');
      }
      if (u.hostname === 'pbs.twimg.com') {
        requests.push(`img ${u.pathname}?${u.searchParams.get('name')}`);
        const status = world.images?.[u.pathname] ?? 200;
        return respond(status, status === 200 ? Buffer.alloc(32, 1) : '', 'image/jpeg');
      }
      throw new Error(`unexpected request ${url}`);
    },
    fs: {
      fileSize: (p) => files.get(p) ?? null,
      mkdirp: () => {},
      writeFile: (p, data) => {
        files.set(p, data.length);
      },
    },
    clock: {
      now: () => now,
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    },
  };
  const run = (target: string, options: FetchXThreadOptions = {}) => fetchXThread(target, options, ports);
  return { run, requests, sleeps, files };
}

test('thread: walks up, follows self-replies page by page, files replies, completes a note and nested quotes', async (t) => {
  const A1 = ID(101), A2 = ID(102), A3 = ID(103), B1 = ID(104), A4 = ID(105), Q1 = ID(50), Q2 = ID(40);
  const q2: TweetSpec = { id: Q2, author: 'dave', text: 'the original idea' };
  const q1: TweetSpec = { id: Q1, author: 'carol', text: 'commenting on it', quoted: q2 };
  const gh = { tco: 'https://t.co/gh', url: 'https://github.com/alice/tool' };
  const fx = makeX(t, {
    tweets: [
      { id: A1, author: 'alice', text: 'Thread start', photos: ['https://pbs.twimg.com/media/A1.jpg'] },
      { id: A2, author: 'alice', text: 'second', parent: A1 },
      { id: A3, author: 'alice', text: 'Long note start about MCP… https://t.co/n1', parent: A2, note: true },
      { id: B1, author: 'bob', text: 'nice thread', parent: A2 },
      { id: A4, author: 'alice', text: 'last one', parent: A3, quoted: q1 },
      q1,
      q2,
    ],
    pages: {
      [`alice/${A2}`]: page({ ids: [A3, B1] }),
      [`alice/${A3}`]: page({
        ids: [A4],
        noteText: 'Long note start about MCP and the rest of the very long note body continues here https://t.co/gh',
        links: [gh],
      }),
      [`alice/${A4}`]: page(),
    },
  });

  const res = await fx.run(`https://x.com/alice/status/${A2}?s=20`, { downloadMedia: true, mediaDir: '/media' });

  assert.deepEqual(fx.requests, [
    `synd ${A2}`,
    `synd ${A1}`,
    `page alice/${A2}`,
    `synd ${A3}`,
    `synd ${B1}`,
    `page alice/${A3}`,
    `synd ${A4}`,
    `page alice/${A4}`,
    `synd ${Q1}`,
    `synd ${Q2}`,
    'img /media/A1.jpg?small',
  ]);
  assert.equal(res.source, 'syndication');
  assert.equal(res.canonicalUrl, `https://x.com/alice/status/${A2}`);
  assert.deepEqual(res.posts.map((p) => p.id), [A1, A2, A3, A4]);
  assert.deepEqual(res.replies.map((p) => p.id), [B1]);
  assert.deepEqual(res.ancestors, []);
  assert.deepEqual(res.quoted.map((q) => [q.id, q.quoteOf]), [[Q1, A4], [Q2, Q1]]);
  assert.equal(
    res.posts[2].text,
    'Long note start about MCP and the rest of the very long note body continues here https://github.com/alice/tool'
  );
  assert.equal(res.posts[2].noteCompleted, true);
  assert.deepEqual(res.externalLinks, ['https://github.com/alice/tool']);
  assert.equal(res.posts[0].media[0].localPath, path.join('/media', A1, '1-small.jpg'));
  assert.deepEqual([...fx.files.keys()], [path.join('/media', A1, '1-small.jpg')]);
  assert.deepEqual(res.notes, ['the reply list only includes replies exposed without a login.']);
  assert.deepEqual(res.diagnostics, {
    chainOk: true,
    startIncluded: true,
    notesCompleted: 1,
    tcoRemaining: 0,
    startPageOk: true,
    uncompletedLongform: 0,
    elapsedMs: 1100,
  });
  assert.equal(res.suggestedDraft.title, '@alice：Thread start');
  // Topic tags (MCP, ...) come from presets in services/capture.ts, not the fetcher.
  assert.deepEqual(res.suggestedDraft.tags, ['GitHub']);
  assert.ok(res.digest.startsWith(`[x-thread] @alice / 4 posts / root=${A1} / start=${A2}`));
  assert.ok(res.digest.includes(`[x-thread] quoted by the thread (2):`));
  assert.ok(res.digest.includes(`- ${B1} · @bob · `));
});

test('thread: a Japanese note that only lost its last link gets the link back', async (t) => {
  const N = ID(150);
  const body = '新しいモデルを公開しました！\n\n詳しくはブログをご覧ください！';
  const blog = { tco: 'https://t.co/blog', url: 'https://example.com/blog/model' };
  const fx = makeX(t, {
    tweets: [{ id: N, author: 'alice', text: `${body} https://t.co/photo`, note: true }],
    pages: { [`alice/${N}`]: page({ noteText: `${body}\n\n${blog.tco}`, links: [blog] }) },
  });

  const res = await fx.run(`https://x.com/alice/status/${N}`);

  assert.equal(res.posts[0].text, `${body}\n\n${blog.url}`);
  assert.equal(res.posts[0].noteCompleted, true);
  assert.deepEqual(res.externalLinks, [blog.url]);
  assert.equal(res.diagnostics.uncompletedLongform, 0);
});

test('thread: a reply to another author keeps that author as ancestors', async (t) => {
  const A1 = ID(201), B1 = ID(202), B2 = ID(203);
  const fx = makeX(t, {
    tweets: [
      { id: A1, author: 'alice', text: 'original post' },
      { id: B1, author: 'bob', text: 'my take, part 1', parent: A1 },
      { id: B2, author: 'bob', text: 'part 2', parent: B1 },
    ],
    pages: { [`bob/${B2}`]: page() },
  });

  const res = await fx.run(`https://x.com/bob/status/${B2}`);

  assert.deepEqual(res.posts.map((p) => p.id), [B1, B2]);
  assert.deepEqual(res.ancestors.map((p) => p.id), [A1]);
  assert.equal(res.author, 'bob');
  assert.equal(res.suggestedDraft.author, '@bob');
  assert.ok(res.digest.includes('[x-thread] parent context / ancestors (1):'));
  assert.deepEqual(fx.requests, [`synd ${B2}`, `synd ${B1}`, `synd ${A1}`, `page bob/${B2}`]);
});

test('an unavailable start post is an error, or the fxtwitter result when the fallback is allowed', async (t) => {
  const S = ID(301);
  const fx = makeX(t, {
    tweets: [{ id: S, author: 'alice', text: 'deleted?' }],
    missing: [S],
    fx: { [S]: { tweet: { id: S, author: { screen_name: 'alice', name: 'A' }, text: 'via fx https://example.com/x', likes: 5 } } },
  });

  await assert.rejects(fx.run(S), new RegExp(`Start post ${S} unavailable via syndication \\({"__status":404}\\)`));
  await assert.rejects(fx.run(S, { mode: 'post' }), new RegExp(`^Error: Post ${S} unavailable`));
  assert.equal(fx.requests.filter((r) => r === `synd ${S}`).length, 4, 'computed token, then token=0, per call');

  const res = await fx.run(`https://x.com/alice/status/${S}`, { allowFxTwitterFallback: true });
  assert.equal(res.source, 'fxtwitter_fallback');
  assert.equal(res.posts[0].text, 'via fx https://example.com/x');
  assert.equal(res.posts[0].favoriteCount, 5);
  assert.deepEqual(res.externalLinks, ['https://example.com/x']);
  assert.match(res.notes[0], /api\.fxtwitter\.com fallback/);
  assert.equal(fx.requests.at(-1), `fx ${S}`);
});

test('post mode fetches only the one post and flags long-form text as possibly truncated', async (t) => {
  const P = ID(401);
  const fx = makeX(t, {
    tweets: [{ id: P, author: 'alice', text: 'A note… https://t.co/x', note: true, parent: ID(400) }],
  });
  const res = await fx.run(P, { mode: 'post' });
  assert.deepEqual(fx.requests, [`synd ${P}`]);
  assert.equal(res.posts.length, 1);
  assert.equal(res.diagnostics.uncompletedLongform, 1);
  assert.equal(res.diagnostics.tcoRemaining, 1);
  assert.match(res.notes[0], /long-form post: text may be truncated in post mode/);
});

test('an unreachable status page is retried with growing waits on the clock port', async (t) => {
  const S = ID(501);
  const fx = makeX(t, {
    tweets: [{ id: S, author: 'alice', text: 'solo' }],
    pages: { [`alice/${S}`]: 503 },
  });
  const res = await fx.run(S);
  assert.deepEqual(fx.sleeps, [1200, 2400, 3600]);
  assert.equal(fx.requests.filter((r) => r.startsWith('page')).length, 4);
  assert.equal(res.diagnostics.startPageOk, false);
  assert.match(res.notes[0], /the start post page could not be fetched/);
});

test('the total timeout stops the walk early and says so', async (t) => {
  const P = ID(601), S = ID(602), C = ID(603);
  const fx = makeX(t, {
    latencyMs: 3000,
    tweets: [
      { id: P, author: 'alice', text: 'root' },
      { id: S, author: 'alice', text: 'start', parent: P },
      { id: C, author: 'alice', text: 'continuation', parent: S },
    ],
    pages: { [`alice/${S}`]: page({ ids: [C] }) },
  });
  const res = await fx.run(S, { totalTimeoutMs: 5000 });
  assert.deepEqual(fx.requests, [`synd ${S}`, `synd ${P}`]);
  assert.deepEqual(res.posts.map((p) => p.id), [P, S]);
  assert.deepEqual(res.notes.slice(0, 2), [
    'fetch stopped early after reaching total timeout (5000ms); some continuations, quotes, or long-form text may be incomplete.',
    'the start post page could not be fetched, so continuations, replies, and long-form completion may be missing.',
  ]);
  assert.equal(res.diagnostics.elapsedMs, 6000);
});

test('media goes through the fs port: existing files are reused, failures counted, 20 files at most', async (t) => {
  const P = ID(701);
  const photos = Array.from({ length: 23 }, (_, i) => `https://pbs.twimg.com/media/p${i + 1}.jpg`);
  const fx = makeX(t, {
    tweets: [{ id: P, author: 'alice', text: 'album', photos }],
    images: { '/media/p2.jpg': 404 },
    files: { [path.join('/m', P, '1-small.jpg')]: 10, [path.join('/m', P, '3-small.jpg')]: 0 },
  });
  const res = await fx.run(P, { mode: 'post', downloadMedia: true, mediaDir: '/m' });
  const media = res.posts[0].media;
  assert.equal(fx.requests.includes('img /media/p1.jpg?small'), false, 'an existing non-empty file is not fetched again');
  assert.equal(fx.requests.includes('img /media/p3.jpg?small'), true, 'an empty file is fetched again');
  assert.equal(media[1].localPath, undefined);
  assert.equal(media.filter((m) => m.localPath).length, 20);
  assert.equal(media[21].localPath, undefined);
  assert.deepEqual(res.notes, ['media download stopped after 20 files (run cap).', '1 image(s) could not be downloaded.']);
});
