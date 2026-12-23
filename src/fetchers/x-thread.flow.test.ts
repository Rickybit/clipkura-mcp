/**
 * fetchXThread end to end against fake ports: a scripted X API, fxtwitter,
 * oEmbed, t.co and image host, an in-memory media directory and a fake
 * clock. The real network is stubbed to fail, so every request must go
 * through the injected HttpPort.
 */
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fetchUrlSmart } from './index.js';
import type { SafeFetchOptions } from './ssrf.js';
import { fetchXThread, type FetchXThreadOptions, type XThreadPorts } from './x-thread.js';

const ID = (n: number) => String(2100000000000000000n + BigInt(n));
const TOKEN = 'test-bearer-token-do-not-leak';

interface PostSpec {
  id: string;
  author: string;
  text: string;
  parent?: string;
  conversation?: string;
  quoted?: string;
  note?: string;
  links?: Array<{ tco: string; url: string }>;
  photos?: string[];
  video?: { poster: string; files: Array<{ url: string; bitrate: number }> };
  favs?: number;
  replies?: number;
  article?: { title: string; preview: string; blocks?: string[] };
}

interface FakeWorld {
  posts?: PostSpec[];
  /** HTTP status for X API lookups of these IDs (e.g. 402), or for the search. */
  xapiStatus?: Record<string, number>;
  /** The first X API request answers 400 about tweet.fields, as if only the newer names worked. */
  xapiNewNamesOnly?: boolean;
  fx?: boolean;
  /** fxtwitter's v2 endpoints fail; v1 still answers. */
  fxV2Down?: boolean;
  /** Posts oEmbed has no embed for (404). */
  oembedMissing?: string[];
  tco?: Record<string, string>;
  images?: Record<string, number>;
  files?: Record<string, number>;
}

function makeX(t: TestContext, world: FakeWorld) {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('real network used');
  });
  const posts = new Map((world.posts ?? []).map((p) => [p.id, p]));
  const requests: string[] = [];
  const calls: Array<{ url: string; options: SafeFetchOptions }> = [];
  const files = new Map<string, number>(Object.entries(world.files ?? {}));
  let now = 1_000_000;

  const respond = (status: number, body: string | Buffer, contentType: string, headers: Record<string, string> = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    finalUrl: '',
    headers: new Headers({ 'content-type': contentType, ...headers }),
    buffer: Buffer.isBuffer(body) ? body : Buffer.from(body),
  });
  const json = (status: number, body: unknown) => respond(status, JSON.stringify(body), 'application/json');

  const userId = (author: string) => `u-${author}`;
  const apiPost = (p: PostSpec, newNames: boolean) => {
    const refs = [
      ...(p.parent ? [{ type: 'replied_to', id: p.parent }] : []),
      ...(p.quoted ? [{ type: 'quoted', id: p.quoted }] : []),
    ];
    const note = p.note ? { text: p.note, entities: { urls: [] } } : undefined;
    return {
      id: p.id,
      text: p.text,
      ...(newNames ? {} : { author_id: userId(p.author) }),
      created_at: '2026-12-15T09:00:00.000Z',
      conversation_id: p.conversation ?? p.id,
      ...(refs.length ? (newNames ? { referenced_posts: refs } : { referenced_tweets: refs }) : {}),
      entities: { urls: (p.links ?? []).map((l) => ({ url: l.tco, expanded_url: l.url })) },
      ...(p.photos || p.video
        ? { attachments: { media_keys: [...(p.photos ?? []).map((_, i) => `3_${p.id}_${i}`), ...(p.video ? [`7_${p.id}`] : [])] } }
        : {}),
      public_metrics: { like_count: p.favs ?? 1, reply_count: p.replies ?? 1 },
      ...(note ? (newNames ? { note_post: note } : { note_tweet: note }) : {}),
      ...(p.article ? { article: { title: p.article.title, preview_text: p.article.preview } } : {}),
    };
  };
  /** The includes X sends with these posts: authors, photos, and the posts they reply to or quote. */
  const includesFor = (found: PostSpec[], newNames: boolean) => {
    const referenced = found
      .flatMap((p) => [p.parent, p.quoted])
      .filter((id): id is string => Boolean(id) && posts.has(id!))
      .map((id) => posts.get(id)!);
    const everyone = [...found, ...referenced];
    const authors = [...new Set(everyone.map((p) => p.author))];
    return {
      users: authors.map((a) => ({ id: userId(a), username: a, name: a.toUpperCase() })),
      media: everyone.flatMap((p) => [
        ...(p.photos ?? []).map((url, i) => ({ media_key: `3_${p.id}_${i}`, type: 'photo', url, width: 640, height: 480 })),
        ...(p.video
          ? [{
              media_key: `7_${p.id}`,
              type: 'video',
              preview_image_url: p.video.poster,
              duration_ms: 14_300,
              width: 1280,
              height: 1320,
              variants: p.video.files.map((f) => ({ url: f.url, bit_rate: f.bitrate, content_type: 'video/mp4' })),
            }]
          : []),
      ]),
      [newNames ? 'posts' : 'tweets']: referenced.map((p) => apiPost(p, newNames)),
    };
  };
  const fxStatus = (p: PostSpec): Record<string, unknown> => ({
    id: p.id,
    text: p.note ?? p.text,
    created_at: 'Mon Dec 15 09:00:00 +0000 2026',
    likes: p.favs ?? 1,
    author: { screen_name: p.author, name: p.author.toUpperCase() },
    is_note_tweet: Boolean(p.note),
    media: {
      photos: (p.photos ?? []).map((url) => ({ url, width: 800, height: 600 })),
      ...(p.video
        ? { videos: [{ thumbnail_url: p.video.poster, duration: 14.3, width: 1280, height: 1320, formats: p.video.files.map((f) => ({ ...f, container: 'mp4' })) }] }
        : {}),
    },
    ...(p.parent ? { replying_to: { status: p.parent } } : {}),
    ...(p.quoted && posts.has(p.quoted) ? { quote: fxStatus(posts.get(p.quoted)!) } : {}),
    ...(p.article
      ? {
          article: {
            title: p.article.title,
            preview_text: p.article.preview,
            content: { blocks: (p.article.blocks ?? []).map((text) => ({ text })) },
          },
        }
      : {}),
  });

  const ports: XThreadPorts = {
    http: async (url, options) => {
      now += 100;
      calls.push({ url, options });
      const u = new URL(url);
      if (u.hostname === 'api.x.com') {
        assert.equal(options.headers?.authorization, `Bearer ${TOKEN}`);
        const newNames = u.searchParams.has('post.fields');
        if (world.xapiNewNamesOnly && !newNames) {
          requests.push('xapi 400');
          return json(400, {
            errors: [
              {
                parameters: { 'tweet.fields': ['note_tweet'] },
                message: 'The `tweet.fields` query parameter value [note_tweet] is not one of [...]',
              },
            ],
            title: 'Invalid Request',
            detail: 'One or more parameters to your request was invalid.',
          });
        }
        if (u.pathname === '/2/tweets/search/all') {
          const query = u.searchParams.get('query')!;
          requests.push(`xapi search ${query} since ${u.searchParams.get('start_time')}`);
          if (world.xapiStatus?.search) {
            return json(world.xapiStatus.search, { title: 'Too Many Requests', detail: 'Too Many Requests' });
          }
          const [, cid, from] = /conversation_id:(\d+) from:(\w+)/.exec(query)!;
          const found = [...posts.values()].filter((p) => (p.conversation ?? p.id) === cid && p.author === from);
          return json(200, {
            data: found.map((p) => apiPost(p, newNames)),
            includes: includesFor(found, newNames),
            meta: { result_count: found.length },
          });
        }
        const id = u.pathname.split('/').pop()!;
        requests.push(`xapi ${id}`);
        const status = world.xapiStatus?.[id];
        if (status) {
          return json(status, { title: 'Payment Required', detail: 'Your enrolled account does not have any credits.' });
        }
        const p = posts.get(id);
        if (!p) return json(200, { errors: [{ title: 'Not Found Error', detail: `Could not find tweet with id: [${id}].` }] });
        return json(200, { data: apiPost(p, newNames), includes: includesFor([p], newNames) });
      }
      if (u.hostname === 'api.fxtwitter.com') {
        const parts = u.pathname.split('/').filter(Boolean);
        if (!world.fx) return json(500, {});
        if (parts[0] === '2') {
          requests.push(`fx2 ${parts[1]} ${parts[2]}`);
          if (world.fxV2Down) return json(503, {});
          const p = posts.get(parts[2]);
          if (!p) return json(404, { code: 404 });
          const thread =
            parts[1] === 'thread'
              ? [...posts.values()].filter((o) => (o.conversation ?? o.id) === (p.conversation ?? p.id) && o.author === p.author)
              : [];
          return json(200, { code: 200, status: fxStatus(p), thread: thread.map(fxStatus) });
        }
        requests.push(`fx1 ${parts[0]} ${parts[2]}`);
        const p = posts.get(parts[2]);
        return p ? json(200, { code: 200, tweet: fxStatus(p) }) : json(404, { code: 404 });
      }
      if (u.hostname === 'publish.x.com') {
        const id = u.searchParams.get('url')!.split('/').pop()!;
        requests.push(`oembed ${id}`);
        const p = posts.get(id);
        if (!p || world.oembedMissing?.includes(id)) return respond(404, '', 'text/html');
        const shown = (p.links ?? []).reduce((text, l) => text.replace(l.tco, `<a href="${l.tco}">${l.tco}</a>`), p.text);
        const pics = (p.photos ?? []).map((_, i) => ` <a href="https://t.co/pic${i}">pic.twitter.com/pic${i}</a>`).join('');
        return json(200, {
          url: `https://x.com/${p.author}/status/${p.id}`,
          author_name: p.author.toUpperCase(),
          author_url: `https://x.com/${p.author}`,
          html:
            `<blockquote class="twitter-tweet" data-dnt="true"><p lang="ja" dir="ltr">${shown.replace(/\n/g, '<br>')}${pics}</p>` +
            `&mdash; ${p.author.toUpperCase()} (@${p.author}) <a href="https://x.com/${p.author}/status/${p.id}?ref_src=twsrc%5Etfw">December 15, 2026</a></blockquote>\n`,
        });
      }
      if (u.hostname === 't.co') {
        requests.push(`tco ${u.pathname.slice(1)}`);
        const target = world.tco?.[url];
        return target ? respond(301, '', 'text/html', { location: target }) : respond(404, '', 'text/html');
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
        now += ms;
      },
    },
  };
  const run = (target: string, options: FetchXThreadOptions = {}) => fetchXThread(target, options, ports);
  /** The way every capture goes in: fetchUrlSmart tells X posts from web pages. */
  const runSmart = (target: string, options: FetchXThreadOptions = {}) => fetchUrlSmart(target, options, ports);
  return { run, runSmart, requests, calls, files };
}

const B = ID(100), A1 = ID(101), A2 = ID(102), C = ID(103), A3 = ID(104), A4 = ID(105), Q = ID(90);

/** Alice answers Bob's post with a 3-post self-thread (A1 → A2 → A3); she also answers Carol on a side branch. */
function threadWorld(): PostSpec[] {
  return [
    { id: B, author: 'bob', text: 'Bob asks about MCP', conversation: B },
    {
      id: A1,
      author: 'alice',
      text: 'Part 1 https://t.co/aaa',
      parent: B,
      conversation: B,
      links: [{ tco: 'https://t.co/aaa', url: 'https://example.com/one' }],
    },
    {
      id: A2,
      author: 'alice',
      text: 'Part 2 (start), quoting',
      parent: A1,
      conversation: B,
      quoted: Q,
      photos: ['https://pbs.twimg.com/media/a2.jpg'],
    },
    { id: C, author: 'carol', text: 'Carol jumps in', parent: A2, conversation: B },
    { id: A4, author: 'alice', text: 'Alice answers Carol', parent: C, conversation: B },
    {
      id: A3,
      author: 'alice',
      text: 'Part 3… https://t.co/n',
      note: 'Part 3 in full, every word of it',
      parent: A2,
      conversation: B,
      favs: 42,
    },
    { id: Q, author: 'dave', text: 'Dave was quoted' },
  ];
}

test('with an X API token: the self-thread from a conversation search, with its parent, quote, photo and long text', async (t) => {
  const fx = makeX(t, { posts: threadWorld() });
  const res = await fx.run(`https://x.com/alice/status/${A2}`, { xApiBearerToken: TOKEN });

  assert.equal(res.source, 'x_api');
  assert.deepEqual(res.posts.map((p) => p.id), [A1, A2, A3]);
  assert.deepEqual(res.ancestors.map((p) => p.author), ['bob']);
  assert.equal(res.posts[0].text, 'Part 1 https://example.com/one');
  assert.equal(res.posts[1].media[0].url, 'https://pbs.twimg.com/media/a2.jpg');
  assert.equal(res.posts[2].text, 'Part 3 in full, every word of it');
  assert.equal(res.posts[2].noteCompleted, true);
  assert.equal(res.posts[2].favoriteCount, 42);
  assert.deepEqual(res.quoted.map((q) => [q.author, q.text, q.quoteOf]), [['dave', 'Dave was quoted', A2]]);
  assert.equal(res.canonicalUrl, `https://x.com/alice/status/${A2}`);
  assert.deepEqual(res.externalLinks, ['https://example.com/one']);
  assert.equal(res.diagnostics.chainOk, true);
  assert.equal(res.diagnostics.notesCompleted, 1);

  // One lookup and one search starting just before the conversation began; Bob's post came along as the one replied to.
  assert.deepEqual(fx.requests.slice(0, 1), [`xapi ${A2}`]);
  assert.match(fx.requests[1], new RegExp(`^xapi search conversation_id:${B} from:alice since \\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ$`));
  assert.equal(fx.requests.length, 2, fx.requests.join(" / "));
  assert.match(res.notes.at(-1)!, /^read via the X API \(\d+ post read\(s\) billed/);
  assert.equal(JSON.stringify(res).includes(TOKEN), false, 'the token never appears in the result');
});

test('fetchUrlSmart hands the X API token on, so captures use the X API before fxtwitter', async (t) => {
  const P = ID(151);
  const fx = makeX(t, { posts: [{ id: P, author: 'alice', text: 'Solo', replies: 0 }], fx: true });
  const res = await fx.runSmart(`https://x.com/alice/status/${P}`, { xApiBearerToken: TOKEN, allowFxTwitterFallback: true });
  assert.deepEqual(fx.requests, [`xapi ${P}`]);
  assert.equal(res.data.source, 'x_api');
  assert.equal(fx.calls[0].options.headers?.authorization, `Bearer ${TOKEN}`);
});

test('X API: a root post without replies is read without searching, and the newer field names work too', async (t) => {
  const P = ID(201);
  const fx = makeX(t, {
    posts: [{ id: P, author: 'alice', text: 'Solo, long…', note: 'Solo, long, and here is the rest', replies: 0 }],
    xapiNewNamesOnly: true,
  });
  const res = await fx.run(P, { xApiBearerToken: TOKEN });
  assert.deepEqual(fx.requests, ['xapi 400', `xapi ${P}`]);
  assert.equal(res.posts[0].author, 'alice', 'a lone user stands in for the missing author_id');
  assert.equal(res.posts[0].text, 'Solo, long, and here is the rest');
});

test('X API out of credits: fxtwitter reads it when allowed, oEmbed otherwise, and the notes say why', async (t) => {
  const P = ID(301);
  const world: FakeWorld = {
    posts: [
      { id: P, author: 'alice', text: 'Hello https://t.co/abc', links: [{ tco: 'https://t.co/abc', url: 'https://example.com/a' }] },
    ],
    xapiStatus: { [P]: 402 },
    fx: true,
    tco: { 'https://t.co/abc': 'https://example.com/a' },
  };
  const viaFx = await makeX(t, world).run(P, { xApiBearerToken: TOKEN, allowFxTwitterFallback: true });
  assert.equal(viaFx.source, 'fxtwitter');
  assert.equal(
    viaFx.notes[0],
    'X API: no credits left (402: Payment Required: Your enrolled account does not have any credits.); read another way instead.'
  );

  const viaOembed = await makeX(t, world).run(P, { xApiBearerToken: TOKEN });
  assert.equal(viaOembed.source, 'oembed');
  assert.equal(viaOembed.posts[0].text, 'Hello https://example.com/a');
  assert.match(viaOembed.digest, /X API: no credits left/);
  assert.equal(JSON.stringify(viaOembed).includes(TOKEN), false);
});

test('X API: a failed thread search keeps the start post and says the thread is incomplete', async (t) => {
  const fx = makeX(t, { posts: threadWorld(), xapiStatus: { search: 429 } });
  const res = await fx.run(A2, { xApiBearerToken: TOKEN });
  assert.deepEqual(res.posts.map((p) => p.id), [A2]);
  assert.equal(res.diagnostics.chainOk, false);
  assert.match(res.notes[0], /^X API: the rest of the thread could not be read \(rate limited \(429/);
});

test('fxtwitter (no token): the whole self-thread from /2/thread, with photos, quote and article text', async (t) => {
  const art = ID(400);
  const posts = threadWorld();
  posts.push({ id: art, author: 'erin', text: 'https://t.co/art', article: { title: 'My article', preview: 'Preview', blocks: ['Para one', 'Para two'] } });
  const fx = makeX(t, { posts, fx: true });

  const res = await fx.run(`https://x.com/alice/status/${A2}`, { allowFxTwitterFallback: true });
  assert.equal(res.source, 'fxtwitter');
  assert.deepEqual(fx.requests, [`fx2 thread ${A2}`]);
  // fxtwitter's /2/thread decides what the thread is; here the fake gives all of Alice's posts in it.
  assert.deepEqual(res.posts.map((p) => p.id), [A1, A2, A3, A4]);
  assert.equal(res.posts[1].media[0].width, 800);
  assert.equal(res.quoted[0].author, 'dave');
  assert.match(res.notes.at(-1)!, /api\.fxtwitter\.com/);

  const article = await fx.run(art, { allowFxTwitterFallback: true, mode: 'post' });
  assert.equal(fx.requests.at(-1), `fx2 status ${art}`);
  assert.equal(article.posts[0].text, '# My article\n\nPara one\n\nPara two');
  assert.equal(article.posts[0].noteCompleted, true);
});

test('fxtwitter v2 down: v1 gives the one post, and thread mode says the rest is missing', async (t) => {
  const fx = makeX(t, { posts: threadWorld(), fx: true, fxV2Down: true });
  const res = await fx.run(`https://x.com/alice/status/${A2}`, { allowFxTwitterFallback: true });
  assert.deepEqual(fx.requests, [`fx2 thread ${A2}`, `fx1 alice ${A2}`]);
  assert.deepEqual(res.posts.map((p) => p.id), [A2]);
  assert.equal(res.diagnostics.chainOk, false);
  assert.equal(res.notes[0], 'fxtwitter returned the one post only, without the rest of the thread.');
});

test('oEmbed (nothing set up): the text with resolved links, and notes on what it leaves out', async (t) => {
  const P = ID(501);
  const fx = makeX(t, {
    posts: [
      {
        id: P,
        author: 'alice',
        text: '新しいモデル\n詳しくは https://t.co/blog へ。続きは…',
        links: [{ tco: 'https://t.co/blog', url: 'https://example.com/blog' }],
        photos: ['https://pbs.twimg.com/media/x.jpg'],
      },
    ],
    tco: { 'https://t.co/blog': 'https://example.com/blog' },
  });
  const res = await fx.run(P);
  assert.equal(res.source, 'oembed');
  assert.deepEqual(fx.requests, [`oembed ${P}`, 'tco blog']);
  const tco = fx.calls.find((c) => c.url === 'https://t.co/blog')!;
  assert.equal(tco.options.stopAtRedirect, true, 'only the redirect is read, not the page behind it');
  const post = res.posts[0];
  assert.equal(post.text, '新しいモデル\n詳しくは https://example.com/blog へ。続きは…');
  assert.equal(post.author, 'alice');
  assert.equal(post.authorName, 'ALICE');
  assert.equal(post.sourceDate, '2026-12-15');
  assert.equal(post.isNote, true);
  assert.deepEqual(post.media, []);
  assert.deepEqual(res.externalLinks, ['https://example.com/blog']);
  assert.equal(res.diagnostics.chainOk, false, 'thread mode cannot know the rest of the thread');
  assert.equal(res.diagnostics.photosLeftOut, 1, 'the image worker reads it again for this photo');
  assert.deepEqual(res.notes, [
    'read via X oEmbed (text only): photos, the rest of the thread and quoted posts are not included. Turn on fxtwitter or set an X API token to get them.',
    'the post has 1 photo(s), which oEmbed does not include.',
    'the post is long and oEmbed cut it short.',
  ]);
  assert.equal(res.suggestedDraft.author, '@alice');
  assert.equal(res.suggestedDraft.sourceDate, '2026-12-15');
});

test('a post no route can read is one error that lists every reason', async (t) => {
  const P = ID(601);
  const fx = makeX(t, { posts: [], fx: true });
  await assert.rejects(fx.run(P, { xApiBearerToken: TOKEN, allowFxTwitterFallback: true }), (err: Error) => {
    assert.ok(err.message.startsWith(`Post ${P} could not be read from X (X API: post ${P} is not available (Not Found Error: Could not find tweet with id: [${P}].); fxtwitter: `));
    assert.match(err.message, /; oEmbed: HTTP 404\)$/);
    assert.equal(err.message.includes(TOKEN), false);
    return true;
  });
  await assert.rejects(fx.run('not a post'), /Not an X status URL or post ID/);
});

test('media goes through the fs port: existing files are reused, failures counted, 20 files at most', async (t) => {
  const P = ID(701);
  const photos = Array.from({ length: 23 }, (_, i) => `https://pbs.twimg.com/media/p${i + 1}.jpg`);
  const fx = makeX(t, {
    posts: [{ id: P, author: 'alice', text: 'album', photos }],
    fx: true,
    images: { '/media/p2.jpg': 404 },
    files: { [path.join('/m', P, '1-small.jpg')]: 10, [path.join('/m', P, '3-small.jpg')]: 0 },
  });
  const res = await fx.run(P, { mode: 'post', allowFxTwitterFallback: true, downloadMedia: true, mediaDir: '/m' });
  const media = res.posts[0].media;
  assert.equal(fx.requests.includes('img /media/p1.jpg?small'), false, 'an existing non-empty file is not fetched again');
  assert.equal(fx.requests.includes('img /media/p3.jpg?small'), true, 'an empty file is fetched again');
  assert.equal(media[1].localPath, undefined);
  assert.equal(media.filter((m) => m.localPath).length, 20);
  assert.equal(media[21].localPath, undefined);
  assert.deepEqual(res.notes.slice(-2), ['media download stopped after 20 files (run cap).', '1 image(s) could not be downloaded.']);
});

test('videos: poster, length and the MP4 files on X in order of size, from fxtwitter and the X API alike', async (t) => {
  const P = ID(701);
  const file = (bitrate: number) => ({ url: `https://video.twimg.com/v/${bitrate}.mp4?tag=29`, bitrate });
  const poster = 'https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg';
  const fx = makeX(t, {
    fx: true,
    posts: [
      {
        id: P,
        author: 'alice',
        text: 'watch',
        photos: ['https://pbs.twimg.com/media/x.jpg'],
        video: {
          poster,
          files: [
            { url: 'https://video.twimg.com/v/list.m3u8', bitrate: 0 },
            file(10_368_000),
            file(632_000),
            { url: 'https://evil.example/v.mp4', bitrate: 1 },
            { url: 'http://video.twimg.com/v/plain.mp4', bitrate: 2 },
          ],
        },
      },
    ],
  });
  for (const options of [{ allowFxTwitterFallback: true }, { xApiBearerToken: TOKEN }]) {
    const res = await fx.run(P, { ...options, mode: 'post' });
    const [photo, video] = res.posts[0].media;
    assert.equal(photo.type, 'photo');
    assert.equal(video.type, 'video');
    assert.equal(video.url, poster);
    assert.deepEqual(video.video, { seconds: 14.3, files: [file(632_000), file(10_368_000)] }, res.source);
  }
});
