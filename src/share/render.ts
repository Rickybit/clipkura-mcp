import type { ShareBundle, ShareItem } from './bundle.js';

/**
 * Renders a share as one self-contained HTML file: inline CSS, no script, no
 * external requests. Everything from the vault is escaped (saved posts and
 * articles are untrusted text), links are http(s) only, and the page asks not
 * to be indexed nor to leak its address through the Referer header.
 */

const KIND_LABELS: Record<ShareItem['kind'], string> = {
  tweet: 'ポスト',
  article: '記事',
  idea: 'アイデア',
};

const EYEBROWS: Record<'project' | 'tags' | 'keyword' | 'semantic', string> = {
  project: 'プロジェクト',
  tags: 'タグ',
  keyword: 'キーワード検索',
  semantic: 'AI 検索',
};

/** How the items of a search share are ordered, for the line under the title. */
const SEARCH_ORDER_LABELS = { keyword: '登録が新しい順', semantic: '意味の近い順' } as const;

/** Ideas up to this length are shown open; longer bodies fold into <details>. */
const OPEN_BODY_MAX_CHARS = 600;

export const CLIPKURA_REPO_URL = 'https://github.com/Rickybit/clipkura-mcp';

export interface RenderShareOptions {
  /** Shown on the page when the share has an end date (phase 2: hosted links). */
  expiresAt?: string | null;
}

/** The page's title and the inside of its <main>, shared by the file and the encrypted link page. */
export interface RenderedShare {
  title: string;
  main: string;
}

export function renderShareHtml(bundle: ShareBundle, options: RenderShareOptions = {}): string {
  const { title, main } = renderShareParts(bundle, options);
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<meta name="generator" content="clipkura">
<title>${text(title)}</title>
<style>${SHARE_STYLES}</style>
</head>
<body>
<main class="page">
${main}
</main>
</body>
</html>
`;
}

export function renderShareParts(bundle: ShareBundle, options: RenderShareOptions = {}): RenderedShare {
  const sections = bundle.sections.filter((s) => s.items.length > 0);
  const showToc = sections.length > 1;
  const source = bundle.source;
  const eyebrow = EYEBROWS[source.type === 'search' ? source.mode : source.type];

  const heroExtras: string[] = [];
  if (source.type === 'project') {
    if (source.description) heroExtras.push(`<p class="lead">${text(source.description)}</p>`);
    if (source.goal) {
      heroExtras.push(`<p class="goal"><span class="label">目的</span>${text(source.goal)}</p>`);
    }
  } else {
    if (source.type === 'search') {
      // The title starts as the search words; once it says something else, the words get a line of their own.
      if (bundle.title !== source.query) {
        heroExtras.push(`<p class="goal"><span class="label">検索語</span>${text(source.query)}</p>`);
      }
      const narrowed = [
        source.kind ? KIND_LABELS[source.kind] : null,
        source.project ? `プロジェクト「${source.project.name}」` : null,
      ].filter((p): p is string => p !== null);
      if (narrowed.length > 0) {
        heroExtras.push(`<p class="goal"><span class="label">絞り込み</span>${text(narrowed.join(' · '))}</p>`);
      }
    }
    if (source.tags.length > 0) {
      heroExtras.push(`<div class="tags">${source.tags.map((t) => `<span class="tag">#${text(t)}</span>`).join('')}</div>`);
    }
  }
  if (bundle.note) heroExtras.push(`<blockquote class="note">${text(bundle.note)}</blockquote>`);

  const metaParts = [`${bundle.itemCount} 件`];
  if (source.type === 'search') metaParts.push(SEARCH_ORDER_LABELS[source.mode]);
  metaParts.push(`${formatDate(bundle.generatedAt)} 作成`);
  if (options.expiresAt) metaParts.push(`${formatDate(options.expiresAt)} まで公開`);

  const toc = showToc
    ? `<nav class="toc" aria-label="目次">${sections
        .map((s, i) => `<a href="#s${i + 1}">${text(s.label ?? '')} <span class="count">${s.items.length}</span></a>`)
        .join('')}</nav>`
    : '';

  const body = sections
    .map((s, i) => {
      const heading = s.label
        ? `<h2 id="s${i + 1}">${text(s.label)} <span class="count">${s.items.length}</span></h2>`
        : '';
      return `<section>${heading}${s.items.map(renderItem).join('')}</section>`;
    })
    .join('');

  const main = `<header class="hero">
<div class="eyebrow">${eyebrow}</div>
<h1>${text(bundle.title)}</h1>
${heroExtras.join('\n')}
<div class="meta">${metaParts.join(' · ')}</div>
</header>
${toc}
${body}
<footer class="footer">ClipKura で作成 · <a href="${CLIPKURA_REPO_URL}" target="_blank" rel="noopener noreferrer">clipkura-mcp</a></footer>`;
  return { title: bundle.title, main };
}

function renderItem(item: ShareItem): string {
  const source = [hostOf(item.url), item.author, item.sourceDate ? formatDate(item.sourceDate) : null]
    .filter(Boolean)
    .map((p) => text(p as string))
    .join(' · ');
  const title = item.url
    ? `<a href="${attr(item.url)}" target="_blank" rel="noopener noreferrer nofollow">${text(item.title)}</a>`
    : text(item.title);

  const parts = [
    `<div class="item-head"><span class="kind kind-${item.kind}">${KIND_LABELS[item.kind]}</span>${
      source ? `<span class="src">${source}</span>` : ''
    }</div>`,
    `<h3>${title}</h3>`,
  ];
  if (item.summary) {
    parts.push(`<p class="summary"><span class="label">要約（AI）</span>${text(item.summary)}</p>`);
  }
  if (item.body) {
    const more = item.bodyTruncated ? '<p class="cut">（長いため途中までです。続きは元のページで）</p>' : '';
    const textBlock = `<div class="text">${text(item.body)}</div>${more}`;
    parts.push(
      item.kind === 'idea' && item.body.length <= OPEN_BODY_MAX_CHARS
        ? `<div class="body">${textBlock}</div>`
        : `<details class="body"><summary>${item.kind === 'idea' ? '本文' : '本文（抜粋）'}</summary>${textBlock}</details>`
    );
  }
  if (item.memo) parts.push(`<p class="memo"><span class="label">メモ</span>${text(item.memo)}</p>`);
  if (item.tags.length > 0) {
    parts.push(`<div class="tags">${item.tags.map((t) => `<span class="tag">#${text(t)}</span>`).join('')}</div>`);
  }
  return `<article class="item">${parts.join('')}</article>`;
}

/** File name for downloads: ASCII only, e.g. clipkura-share-keyboard-20261209.html */
export function shareFilename(bundle: ShareBundle): string {
  const { source } = bundle;
  const raw = source.type === 'project' ? source.slug : source.type === 'tags' ? source.tags.join('-') : source.query;
  const name = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const date = bundle.generatedAt.slice(0, 10).replace(/-/g, '');
  return `clipkura-share-${name || source.type}-${date}.html`;
}

export function text(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function attr(value: string): string {
  return text(value);
}

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function formatDate(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
}

export const SHARE_STYLES = `
:root{color-scheme:light dark;--bg:#f7f7f5;--card:#fff;--ink:#1d1d1f;--muted:#55565c;--subtle:#86878d;--line:#e4e4e2;--accent:#5e6ad2;--accent-soft:rgba(94,106,210,.09);--warn-soft:rgba(229,160,13,.10);--chip:#efeff0}
@media (prefers-color-scheme:dark){:root{--bg:#101012;--card:#18181b;--ink:#ececef;--muted:#b4b5bb;--subtle:#85868c;--line:#2a2a2f;--accent:#8b94f0;--accent-soft:rgba(139,148,240,.12);--warn-soft:rgba(229,160,13,.12);--chip:#24242a}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.7 system-ui,-apple-system,"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic UI",sans-serif;-webkit-text-size-adjust:100%}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.page{max-width:780px;margin:0 auto;padding:40px 20px 56px}
.hero{margin-bottom:22px}
.eyebrow{font-size:12px;font-weight:600;letter-spacing:.08em;color:var(--subtle)}
h1{margin:4px 0 10px;font-size:28px;line-height:1.3;letter-spacing:-.01em;overflow-wrap:anywhere}
.lead{margin:0 0 8px;color:var(--muted)}
.goal{margin:0 0 8px;color:var(--muted)}
.label{display:inline-block;margin-right:8px;padding:0 7px;border-radius:4px;background:var(--chip);color:var(--subtle);font-size:11.5px;font-weight:600;line-height:1.8;vertical-align:1px}
.note{margin:14px 0;padding:10px 14px;border-left:3px solid var(--accent);background:var(--accent-soft);border-radius:0 8px 8px 0;white-space:pre-wrap;overflow-wrap:anywhere}
.meta{margin-top:10px;font-size:12.5px;color:var(--subtle)}
.toc{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 24px}
.toc a{padding:3px 10px;border:1px solid var(--line);border-radius:999px;background:var(--card);font-size:13px;color:var(--muted)}
h2{margin:30px 0 12px;font-size:17px;scroll-margin-top:16px}
.count{color:var(--subtle);font-weight:500;font-size:.85em}
.item{margin:0 0 12px;padding:14px 16px;background:var(--card);border:1px solid var(--line);border-radius:10px}
.item-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:12px;color:var(--subtle)}
.kind{padding:0 7px;border-radius:4px;font-weight:600;line-height:1.8;background:var(--chip);color:var(--muted)}
.kind-idea{background:var(--warn-soft)}
.src{overflow-wrap:anywhere}
h3{margin:4px 0 6px;font-size:16px;line-height:1.5;overflow-wrap:anywhere}
.summary,.memo{margin:6px 0;color:var(--muted);white-space:pre-wrap;overflow-wrap:anywhere}
.body{margin:8px 0}
.body summary{cursor:pointer;color:var(--subtle);font-size:13px}
.text{margin-top:6px;white-space:pre-wrap;overflow-wrap:anywhere}
.cut{margin:6px 0 0;font-size:12.5px;color:var(--subtle)}
.tags{display:flex;flex-wrap:wrap;gap:5px;margin-top:8px}
.tag{padding:0 8px;border-radius:999px;background:var(--chip);color:var(--muted);font-size:12px;line-height:1.9}
.footer{margin-top:40px;padding-top:16px;border-top:1px solid var(--line);font-size:12.5px;color:var(--subtle)}
@media (max-width:520px){.page{padding:28px 14px 44px}h1{font-size:23px}.item{padding:12px 13px}}
`.trim();
