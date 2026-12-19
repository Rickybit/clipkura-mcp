import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSuggestedDraft,
  decodeHtmlEntities,
  parseEmbedDate,
  parseEmbedHtml,
  parseXStatusTarget,
  selfThread,
  snowflakeTime,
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

test('parseEmbedHtml reads the text, short links, photo count, handle and day from an oEmbed blockquote', () => {
  const html =
    '<blockquote class="twitter-tweet" data-dnt="true"><p lang="ja" dir="ltr">新しいモデルを公開しました&#39;s<br><br>詳しくは <a href="https://t.co/blog1">https://t.co/blog1</a> へ。<a href="https://twitter.com/bob?ref_src=twsrc%5Etfw">@bob</a> さんと <a href="https://t.co/pic1">pic.twitter.com/AbCdEf</a></p>&mdash; アリス (@alice_dev) <a href="https://x.com/alice_dev/status/2100000000000000017?ref_src=twsrc%5Etfw">December 7, 2026</a></blockquote>\n';
  const parsed = parseEmbedHtml(html);
  assert.equal(parsed.text, "新しいモデルを公開しました's\n\n詳しくは https://t.co/blog1 へ。@bob さんと");
  assert.deepEqual(parsed.shortLinks, ['https://t.co/blog1']);
  assert.equal(parsed.photos, 1);
  assert.equal(parsed.handle, 'alice_dev');
  assert.equal(parsed.date, '2026-12-07');

  // The embed drops the line break before a link that ends the post; the link must not stick to the sentence.
  const trailing = parseEmbedHtml(
    '<blockquote><p lang="en" dir="ltr">Read it.<br><br>So you get back.<a href="https://t.co/uaA">https://t.co/uaA</a></p>&mdash; C (@c) <a href="#">December 17, 2026</a></blockquote>'
  );
  assert.equal(trailing.text, 'Read it.\n\nSo you get back. https://t.co/uaA');
});

test('parseEmbedDate gives the calendar day without a time-zone shift', () => {
  assert.equal(parseEmbedDate('December 17, 2026'), '2026-12-17');
  assert.equal(parseEmbedDate('March 1, 2020'), '2020-03-01');
  assert.equal(parseEmbedDate('17 December 2026'), null);
  assert.equal(parseEmbedDate('Smarch 1, 2020'), null);
});

test('snowflakeTime reads when a post ID was made', () => {
  assert.equal(snowflakeTime('2133677663692947473'), '2026-12-17T21:36:11Z');
  assert.equal(snowflakeTime('20'), null);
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

test('selfThread keeps the own reply tree of the start author, side branches too, and the draft follows it', () => {
  // Bob replies to Alice's 2-post thread, continues with self-replies, and also answers someone on a side branch.
  const walked = [
    { id: '1000000000000000001', author: 'alice', parent: null, text: 'Alice root' },
    { id: '1000000000000000002', author: 'alice', parent: '1000000000000000001', text: 'Alice part 2' },
    { id: '1000000000000000003', author: 'bob', parent: '1000000000000000002', text: 'Bob reply 1' },
    { id: '1000000000000000004', author: 'bob', parent: '1000000000000000003', text: 'Bob reply 2 (shared)' },
    { id: '1000000000000000005', author: 'carol', parent: '1000000000000000004', text: 'Carol asks' },
    { id: '1000000000000000006', author: 'bob', parent: '1000000000000000005', text: 'Bob answers Carol' },
    { id: '1000000000000000007', author: 'bob', parent: '1000000000000000004', text: 'Bob reply 3' },
    { id: '1000000000000000008', author: 'bob', parent: '1000000000000000003', text: 'Bob adds to reply 1 later' },
  ];

  const posts = selfThread(walked, '1000000000000000004');
  assert.deepEqual(
    posts.map((p) => p.id),
    ['1000000000000000003', '1000000000000000004', '1000000000000000007', '1000000000000000008']
  );
  // From a side branch the whole self-reply tree comes too, but never what answers Carol.
  assert.deepEqual(
    selfThread(walked, '1000000000000000008').map((p) => p.id),
    ['1000000000000000003', '1000000000000000004', '1000000000000000007', '1000000000000000008']
  );
  assert.deepEqual(selfThread(walked, '9'), []);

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

  // Starting from the root walks down the same chain.
  assert.deepEqual(
    selfThread(walked, '1000000000000000001').map((p) => p.id),
    ['1000000000000000001', '1000000000000000002']
  );
});
