import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeHttpUrlSyntax,
  checkHttpUrl,
  extractUrlsFromText,
  extractXStatusId,
  findUrlCandidates,
  isSafeHttpUrl,
  isXUrl,
  normalizeUrl,
  parseXStatusTarget,
} from './url.js';

// vault = extractXStatusId (dedupe/auto-link), fetcher = parseXStatusTarget.
// Both sit on parseXStatusUrl, so they agree on every URL; only bare post IDs
// differ (a fetch target, not a URL).
const X_CASES: Array<{
  input: string;
  vault: string | null;
  fetcher: { authorHint: string | null; postId: string } | null;
  isXUrl: boolean;
}> = [
  {
    input: 'https://x.com/User/status/123456',
    vault: '123456',
    fetcher: { authorHint: 'User', postId: '123456' },
    isXUrl: true,
  },
  {
    input: 'https://twitter.com/a/statuses/123456',
    vault: '123456',
    fetcher: { authorHint: 'a', postId: '123456' },
    isXUrl: true,
  },
  {
    input: 'https://mobile.x.com/a/status/123456?s=20',
    vault: '123456',
    fetcher: { authorHint: 'a', postId: '123456' },
    isXUrl: true,
  },
  {
    input: 'https://fxtwitter.com/a/status/123456',
    vault: '123456',
    fetcher: { authorHint: 'a', postId: '123456' },
    isXUrl: true,
  },
  {
    input: 'https://api.fxtwitter.com/a/status/123456',
    vault: '123456',
    fetcher: { authorHint: 'a', postId: '123456' },
    isXUrl: true,
  },
  {
    input: 'https://publish.twitter.com/?url=https://twitter.com/a/status/123456',
    vault: '123456',
    fetcher: { authorHint: 'a', postId: '123456' },
    isXUrl: true,
  },
  // The fetcher used to reject these four; both now share parseXStatusUrl.
  // /i/web/status links have no author.
  {
    input: 'https://x.com/i/web/status/123456',
    vault: '123456',
    fetcher: { authorHint: null, postId: '123456' },
    isXUrl: true,
  },
  {
    input: 'https://api.x.com/a/status/123456',
    vault: '123456',
    fetcher: { authorHint: 'a', postId: '123456' },
    isXUrl: true,
  },
  {
    input: 'https://www.fxtwitter.com/a/status/123456',
    vault: '123456',
    fetcher: { authorHint: 'a', postId: '123456' },
    isXUrl: true,
  },
  {
    input: 'https://publish.twitter.com/?url=https://fxtwitter.com/a/status/123456',
    vault: '123456',
    fetcher: { authorHint: 'a', postId: '123456' },
    isXUrl: true,
  },
  // Bare post IDs are fetch targets, not URLs.
  { input: '1234567890', vault: null, fetcher: { authorHint: null, postId: '1234567890' }, isXUrl: false },
  // Not X at all.
  { input: 'https://example.com/a/status/123456', vault: null, fetcher: null, isXUrl: false },
  { input: 'ftp://x.com/a/status/123456', vault: null, fetcher: null, isXUrl: false },
  // Explicit ports are not accepted (the fetcher used to allow them on mirror
  // hosts only, never on x.com itself).
  { input: 'https://fxtwitter.com:443/a/status/123456', vault: null, fetcher: null, isXUrl: false },
];

test('X status parsing: vault and fetcher agree on every URL', () => {
  for (const c of X_CASES) {
    assert.equal(extractXStatusId(c.input), c.vault, `extractXStatusId(${c.input})`);
    assert.deepEqual(parseXStatusTarget(c.input), c.fetcher, `parseXStatusTarget(${c.input})`);
    assert.equal(isXUrl(c.input), c.isXUrl, `isXUrl(${c.input})`);
  }
});

test('http(s) URL checks keep each caller semantics', () => {
  assert.deepEqual(checkHttpUrl('  '), { kind: 'empty' });
  assert.deepEqual(checkHttpUrl(' not a url '), { kind: 'invalid', input: 'not a url' });
  assert.deepEqual(checkHttpUrl('javascript:alert(1)'), {
    kind: 'unsupported_scheme',
    protocol: 'javascript:',
  });
  const ok = checkHttpUrl(' https://example.com/a ');
  assert.equal(ok.kind, 'ok');

  // assertSafeHttpUrlSyntax: empty means "no URL" and passes
  assert.doesNotThrow(() => assertSafeHttpUrlSyntax(''));
  assert.doesNotThrow(() => assertSafeHttpUrlSyntax('http://example.com'));
  assert.throws(() => assertSafeHttpUrlSyntax('not a url'), { message: 'Invalid URL syntax: "not a url"' });
  assert.throws(() => assertSafeHttpUrlSyntax('file:///etc/passwd'), {
    message: 'Unsupported URL scheme "file:" — only http: and https: URLs are allowed',
  });

  // isSafeHttpUrl: empty is NOT a safe URL
  assert.equal(isSafeHttpUrl(''), false);
  assert.equal(isSafeHttpUrl('data:text/html,x'), false);
  assert.equal(isSafeHttpUrl('not a url'), false);
  assert.equal(isSafeHttpUrl(' https://example.com '), true);
});

test('normalizeUrl canonicalizes web and X URLs', () => {
  assert.equal(normalizeUrl(null), null);
  assert.equal(normalizeUrl('   '), null);
  assert.equal(normalizeUrl('not a url'), 'not a url');
  assert.equal(
    normalizeUrl('https://Example.COM/path/?utm_source=x&id=1#frag'),
    'https://example.com/path/?id=1'
  );
  assert.equal(normalizeUrl('https://example.com/path/'), 'https://example.com/path');
  assert.equal(normalizeUrl('https://example.com/'), 'https://example.com/');
  assert.equal(normalizeUrl('https://fxtwitter.com/SomeUser/status/123?s=20'), 'https://x.com/someuser/status/123');
  assert.equal(normalizeUrl('https://x.com/i/web/status/123'), 'https://x.com/i/web/status/123');
});

test('URLs in free text: candidates keep order and duplicates, extraction normalizes and dedupes', () => {
  const text = '見て https://a.com/x）と https://b.com/y. と「https://c.com/z」 https://a.com/x?utm_source=t';
  assert.deepEqual(findUrlCandidates(text), [
    'https://a.com/x',
    'https://b.com/y',
    'https://c.com/z',
    'https://a.com/x?utm_source=t',
  ]);
  assert.deepEqual(extractUrlsFromText(text), ['https://a.com/x', 'https://b.com/y', 'https://c.com/z']);
  assert.deepEqual(findUrlCandidates('no urls here'), []);
});
