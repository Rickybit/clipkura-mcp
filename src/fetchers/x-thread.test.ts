import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSuggestedDraft,
  candidatesIn,
  decodeHtmlEntities,
  extractArticleFullText,
  extractNoteFullText,
  parseXStatusTarget,
  partitionUpwalkChain,
  type FetchedTweetPost,
} from './x-thread.js';
import { assertSafeUrl, decodeBufferText, isPrivateOrReservedIp } from './ssrf.js';
import { decodeHtml, getMeta } from './web.js';
import { fetchUrlSmart } from './index.js';

test('parseXStatusTarget handles x.com, twitter.com, fxtwitter, oembed, 18-digit and bare IDs', () => {
  assert.deepEqual(
    parseXStatusTarget('https://x.com/example_maker/status/2100000000000000017?s=20'),
    { authorHint: 'example_maker', postId: '2100000000000000017' }
  );
  assert.deepEqual(
    parseXStatusTarget('https://mobile.twitter.com/Robo_Notes/status/2100000000000000086'),
    { authorHint: 'Robo_Notes', postId: '2100000000000000086' }
  );
  assert.deepEqual(
    parseXStatusTarget('https://fxtwitter.com/ui_sketch/status/2100000000000000062'),
    { authorHint: 'ui_sketch', postId: '2100000000000000062' }
  );
  assert.deepEqual(
    parseXStatusTarget('https://x.com/older_user/status/987654321012345678'),
    { authorHint: 'older_user', postId: '987654321012345678' }
  );
  assert.deepEqual(
    parseXStatusTarget('987654321012345678'),
    { authorHint: null, postId: '987654321012345678' }
  );
  assert.deepEqual(
    parseXStatusTarget('2100000000000000017'),
    { authorHint: null, postId: '2100000000000000017' }
  );
  assert.equal(parseXStatusTarget('https://github.com/example-org/tiny-tts'), null);
  assert.equal(
    parseXStatusTarget("javascript:alert('https://x.com/example_maker/status/2100000000000000017')"),
    null
  );
});

test('extractNoteFullText recovers full note text from embedded HTML JSON', () => {
  const truncated = 'これは長いノートの冒頭です… https://t.co/abc123';
  const full =
    'これは長いノートの冒頭です。ここから続きの本文がたっぷり書かれていて、トークン節約やメモリ設計についての詳細な解説が最後までしっかり収録されています。';
  const html = `<script>window.__DATA__ = {"text":"${full}"};</script>`;
  assert.equal(extractNoteFullText(html, truncated), full);
});

test('extractNoteFullText recovers a note that only lost its last link', () => {
  // A Japanese note just over the weighted limit: syndication drops the final
  // link and appends the photo's t.co, so the full text is barely longer.
  const body = '新しいモデルを公開しました！\n\n詳しくはブログをご覧ください！';
  const truncated = `${body} https://t.co/photo1`;
  const full = `${body}\n\nhttps://t.co/blog1`;
  const html = `<script>{"text":${JSON.stringify(truncated)}}{"text":${JSON.stringify(full)}}</script>`;
  assert.equal(extractNoteFullText(html, truncated), full);
});

test('extractNoteFullText skips the truncated text and returns null without a fuller one', () => {
  const truncated = '新しいモデルを公開しました！詳しくは… https://t.co/photo123456';
  const longer = '新しいモデルを公開しました！詳しくは後日';
  const withLonger = `{"text":${JSON.stringify(truncated)}}{"text":${JSON.stringify(longer)}}`;
  assert.equal(extractNoteFullText(withLonger, truncated), longer);
  assert.equal(extractNoteFullText(`{"text":${JSON.stringify(truncated)}}`, truncated), null);
});

test('extractArticleFullText parses Draft.js blocks and handles JS escapes', () => {
  const html = `{"content_state":{"blocks":[{"type":"header-one","text":"My Heading"},{"type":"unstyled","text":"First paragraph of the article body with details."}]}}`;
  const result = extractArticleFullText(html, 'Article Title', 'My Heading');
  assert.ok(result);
  assert.ok(result.includes('# Article Title'));
  assert.ok(result.includes('## My Heading'));
  assert.ok(result.includes('First paragraph of the article body'));
});

test('isPrivateOrReservedIp blocks private, loopback, link-local, CGNAT/Tailscale, IPv6 private, and IPv4-mapped IPv6', () => {
  const blocked = [
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '100.100.100.100',
    '100.127.255.254',
    '0.0.0.0',
    '198.18.0.1',
    '224.0.0.1',
    '240.0.0.1',
    '::1',
    '::',
    'fc00::1',
    'fd7a:115c:a1e0::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:100.64.0.1',
    '::ffff:169.254.169.254',
  ];
  for (const ip of blocked) {
    assert.equal(isPrivateOrReservedIp(ip), true, `expected ${ip} to be blocked`);
  }

  const allowed = ['8.8.8.8', '1.1.1.1', '100.63.255.255', '100.128.0.1', '172.15.0.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'];
  for (const ip of allowed) {
    assert.equal(isPrivateOrReservedIp(ip), false, `expected ${ip} to be allowed`);
  }
});

test('assertSafeUrl rejects unsafe protocols, localhost, and private/Tailnet IP literals', async () => {
  const rejected = [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,<h1>hi</h1>',
    'ftp://example.com/file.txt',
    'http://127.0.0.1:3847',
    'http://100.64.0.5:3847',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]:3847',
    'http://[fd7a:115c:a1e0::1]:3847',
    'http://localhost:3847',
    'http://sub.localhost/test',
    'http://printer.local/',
    'http://service.internal/',
  ];
  for (const u of rejected) {
    await assert.rejects(() => assertSafeUrl(u), `expected ${u} to be rejected`);
  }

  const okUrl = await assertSafeUrl('https://8.8.8.8/dns-query');
  assert.equal(okUrl.hostname, '8.8.8.8');
});

test('fetchUrlSmart rejects non-http/https targets cleanly before dispatching', async () => {
  await assert.rejects(() => fetchUrlSmart('file:///etc/passwd'), /non-HTTP\(S\)/i);
  await assert.rejects(() => fetchUrlSmart('javascript:alert(1)'), /non-HTTP\(S\)/i);
  await assert.rejects(() => fetchUrlSmart('data:text/plain,hello'), /non-HTTP\(S\)/i);
});

test('decodeBufferText decodes Shift_JIS from Content-Type header and HTML meta tag', () => {
  // "こんにちは" in Shift_JIS
  const sjisHello = Buffer.from([0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd]);
  assert.equal(decodeBufferText(sjisHello, 'text/plain; charset=Shift_JIS'), 'こんにちは');

  const htmlPrefix = Buffer.from('<html><head><meta charset="shift_jis"></head><body>', 'ascii');
  const htmlSuffix = Buffer.from('</body></html>', 'ascii');
  const fullHtml = Buffer.concat([htmlPrefix, sjisHello, htmlSuffix]);
  assert.ok(decodeBufferText(fullHtml, 'text/html').includes('こんにちは'));

  // Unknown charset falls back cleanly to UTF-8
  const utf8Buf = Buffer.from('Hello 世界', 'utf-8');
  assert.equal(decodeBufferText(utf8Buf, 'text/plain; charset=bogus-charset-xyz'), 'Hello 世界');
});

test('decodeHtmlEntities and decodeHtml handle invalid codepoints without throwing', () => {
  assert.equal(decodeHtmlEntities('A &amp; B &#65; &#x1F600;'), 'A & B A 😀');
  assert.equal(decodeHtmlEntities('bad &#x110000; and &#9999999999999;'), 'bad &#x110000; and &#9999999999999;');

  assert.equal(decodeHtml('A &amp; B &#65; &#x1F600;'), 'A & B A 😀');
  assert.equal(decodeHtml('bad &#x110000; and &#9999999999999;'), 'bad &#x110000; and &#9999999999999;');
});

test('getMeta preserves apostrophes inside double quotes and double quotes inside single quotes', () => {
  const html = `
    <head>
      <meta property="og:title" content="It's a wonderful day &amp; test">
      <meta content='He said "hello" to everyone' name='description'>
    </head>
  `;
  assert.equal(getMeta(html, ['og:title']), "It's a wonderful day & test");
  assert.equal(getMeta(html, ['description']), 'He said "hello" to everyone');
});

test('candidatesIn extracts 18-digit snowflake IDs and ignores timestamps/random numbers in fallback', () => {
  const htmlPrimary = `{"rest_id":"987654321012345678"} conversationthread-987654321012345699`;
  assert.deepEqual(candidatesIn(htmlPrimary, new Set(), '987654321012345600'), [
    '987654321012345678',
    '987654321012345699',
  ]);

  // Fallback mode (no rest_id / conversationthread-): extracts /status/ and id_str, ignores timestamps/randoms
  const htmlFallback = `
    <script>const tsMs = 1712345678901; const tsUs = 1712345678901234; const rnd = 999999999999999999;</script>
    <a href="/alice/status/987654321012345678">old post</a>
    <span>"id_str":"987654321012345690"</span>
  `;
  assert.deepEqual(candidatesIn(htmlFallback, new Set(), '0'), [
    '987654321012345678',
    '987654321012345690',
  ]);
});

test('partitionUpwalkChain anchors primary posts on startId when replying to another author', () => {
  // Bob replies to Alice's 2-post thread and continues with a 2-post self-reply
  const walked = [
    { id: '1000000000000000001', author: 'alice', parent: null, text: 'Alice root' },
    { id: '1000000000000000002', author: 'alice', parent: '1000000000000000001', text: 'Alice part 2' },
    { id: '1000000000000000003', author: 'bob', parent: '1000000000000000002', text: 'Bob reply 1' },
    { id: '1000000000000000004', author: 'bob', parent: '1000000000000000003', text: 'Bob reply 2 (shared)' },
  ];

  const { posts, ancestors } = partitionUpwalkChain(walked, '1000000000000000004');
  assert.deepEqual(
    posts.map((p) => p.id),
    ['1000000000000000003', '1000000000000000004']
  );
  assert.deepEqual(
    ancestors.map((p) => p.id),
    ['1000000000000000001', '1000000000000000002']
  );

  // Verify suggestedDraft is anchored on Bob's chain, not Alice's parent post
  const shapedPosts: FetchedTweetPost[] = posts.map((p) => ({
    id: p.id,
    author: p.author,
    createdAt: null,
    sourceDate: '2026-01-01',
    favoriteCount: 10,
    text: p.text,
    isNote: false,
    isArticle: false,
    articleTitle: null,
    noteCompleted: false,
    parent: p.parent,
    url: `https://x.com/${p.author}/status/${p.id}`,
    media: [],
  }));
  const draft = buildSuggestedDraft(shapedPosts, [], [], []);
  assert.equal(draft.author, '@bob');
  assert.equal(draft.url, 'https://x.com/bob/status/1000000000000000003');
  assert.ok(draft.title.startsWith('@bob：'));
  assert.ok(draft.body.includes('Bob reply 2 (shared)'));
  assert.ok(!draft.body.includes('Alice root'));

  // Self-thread remains intact with empty ancestors
  const selfThread = [
    { id: '2000000000000000001', author: 'alice', parent: null },
    { id: '2000000000000000002', author: 'alice', parent: '2000000000000000001' },
  ];
  const resSelf = partitionUpwalkChain(selfThread, '2000000000000000002');
  assert.deepEqual(
    resSelf.posts.map((p) => p.id),
    ['2000000000000000001', '2000000000000000002']
  );
  assert.equal(resSelf.ancestors.length, 0);
});
