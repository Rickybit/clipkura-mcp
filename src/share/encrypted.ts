import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { SHARE_STYLES, type RenderedShare } from './render.js';

/**
 * The page published for a share link. Only ciphertext goes to GitHub: the
 * AES-256-GCM key travels in the link's #fragment, which browsers never send
 * to the server, and a small inline script decrypts it with WebCrypto. The
 * public page shows nothing of the content, not even its title, and stops
 * showing it after the end date (the cleanup also deletes it from GitHub).
 */

/**
 * Viewer script, kept to plain ES2017 so old phones run it. It is the page's
 * only script; the CSP allows exactly this text by hash. Section links scroll
 * without touching location.hash, which holds the key.
 */
export const VIEWER_SCRIPT = `(function () {
  var status = document.getElementById('status');
  function show(message) { status.textContent = message; }
  function bytes(b64) {
    var s = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  var expires = Date.parse(document.documentElement.getAttribute('data-expires') || '');
  if (expires && Date.now() > expires) { show('この共有ページは公開期限を過ぎています。'); return; }
  var key = location.hash.replace(/^#/, '');
  if (!key) { show('リンクに鍵が含まれていません。受け取ったリンクを、# から後ろも含めてそのまま開いてください。'); return; }
  if (typeof crypto === 'undefined' || !crypto.subtle) { show('このブラウザでは開けません。新しいブラウザで開いてください。'); return; }
  var data;
  try { data = JSON.parse(document.getElementById('payload').textContent); } catch (e) { show('ページが壊れています。'); return; }
  crypto.subtle.importKey('raw', bytes(key), { name: 'AES-GCM' }, false, ['decrypt'])
    .then(function (k) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(data.iv) }, k, bytes(data.ct)); })
    .then(function (plain) {
      var page = JSON.parse(new TextDecoder().decode(plain));
      var main = document.querySelector('main');
      document.title = page.title;
      main.innerHTML = page.main;
      main.addEventListener('click', function (e) {
        var a = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
        if (!a) return;
        e.preventDefault();
        var target = document.getElementById(a.getAttribute('href').slice(1));
        if (target) target.scrollIntoView({ behavior: 'smooth' });
      });
    })
    .catch(function () { show('ページを開けませんでした。リンクが途中で切れていないか確かめてください。'); });
})();`;

const VIEWER_SCRIPT_HASH = createHash('sha256').update(VIEWER_SCRIPT, 'utf8').digest('base64');

export interface EncryptedSharePage {
  html: string;
  /** base64url, 32 bytes: goes after # in the link and nowhere else but the local DB. */
  key: string;
}

export function encryptSharePage(parts: RenderedShare, expiresAt: string): EncryptedSharePage {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify({ v: 1, title: parts.title, main: parts.main }), 'utf8');
  // WebCrypto expects the tag appended to the ciphertext.
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  const payload = JSON.stringify({ v: 1, iv: iv.toString('base64'), ct: ct.toString('base64') });
  // An ISO date, checked before it goes into an attribute.
  const expires = new Date(expiresAt).toISOString();

  const html = `<!DOCTYPE html>
<html lang="ja" data-expires="${expires}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${VIEWER_SCRIPT_HASH}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<meta name="generator" content="clipkura">
<title>共有ページ</title>
<style>${SHARE_STYLES}
.status{margin:48px 0;color:var(--subtle);text-align:center}</style>
</head>
<body>
<main class="page"><p class="status" id="status">読み込み中…</p><noscript><p class="status">このページを読むには JavaScript を有効にしてください。</p></noscript></main>
<script type="application/json" id="payload">${payload}</script>
<script>${VIEWER_SCRIPT}</script>
</body>
</html>
`;
  return { html, key: key.toString('base64url') };
}
