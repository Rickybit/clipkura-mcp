import test from 'node:test';
import assert from 'node:assert/strict';
import { extractExternalUrls } from './x-thread.js';

test('extractExternalUrls keeps raw external links and drops X/t.co/media hosts', () => {
  assert.deepEqual(
    extractExternalUrls([
      'https://t.co/abc https://github.com/a/b',
      'https://x.com/u/status/1 https://github.com/a/b https://pbs.twimg.com/media/x.jpg https://hf.co/m?utm_source=x）',
      'https://mobile.x.com/u https://pic.twitter.com/z https://twitter.com/u',
    ]),
    // Unlike extractUrlsFromText, URLs are not normalized (tracking params stay).
    ['https://github.com/a/b', 'https://hf.co/m?utm_source=x']
  );
});
