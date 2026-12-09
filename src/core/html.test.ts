import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeHtml, decodeHtmlEntities } from './html.js';

const CASES: Array<{ input: string; expected: string }> = [
  { input: '&lt;b&gt; &amp; &quot;x&quot; &#39;y&#39;', expected: `<b> & "x" 'y'` },
  { input: '&#x3042;&#12354;', expected: 'ああ' },
  // Out-of-range code points are left as-is.
  { input: '&#x110000;', expected: '&#x110000;' },
  { input: 'a&nbsp;b', expected: 'a b' },
  // Single pass: an escaped entity stays escaped once (used to become "<").
  { input: '&amp;lt;', expected: '&lt;' },
  { input: '&amp;#39;', expected: '&#39;' },
  // Unsupported or malformed references are untouched.
  { input: '&AMP; &#X41; &apos; &#x; &#;', expected: '&AMP; &#X41; &apos; &#x; &#;' },
];

test('HTML entity decoding (one decoder for web pages and X articles)', () => {
  for (const c of CASES) {
    assert.equal(decodeHtmlEntities(c.input), c.expected, `decodeHtmlEntities(${c.input})`);
    assert.equal(decodeHtml(c.input), c.expected, `decodeHtml(${c.input})`);
  }
});
