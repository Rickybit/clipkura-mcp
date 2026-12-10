/**
 * Long-form text that syndication truncates: Note Tweets and X Articles,
 * recovered from the JSON embedded in a status page (ported from muse-tan).
 */
import { decodeHtmlEntities } from '../../core/html.js';
import type { TweetLink } from '../types.js';

const TEXT_RE = /"text":"((?:[^"\\]|\\.)*)"/g;
const EXPANDED_RE = /"expanded_url":"((?:[^"\\]|\\.)*)"[^{}]{0,240}?"url":"((?:[^"\\]|\\.)*)"/g;

function norm(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function decodeJsonStringLiteral(raw: string): string | null {
  try {
    const v = JSON.parse(`"${raw}"`);
    return typeof v === 'string' ? v : null;
  } catch {
    return null;
  }
}

function decodeJsonStrings(html: string): string[] {
  const unescaped = html.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  const out: string[] = [];
  TEXT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TEXT_RE.exec(unescaped)) !== null) {
    const v = decodeJsonStringLiteral(m[1]);
    if (v !== null) out.push(v);
  }
  return out;
}

/** The truncated text without the t.co link and ellipsis X appends to it. */
function truncatedBody(text: string): string {
  return norm(text)
    .replace(/\s*https?:\/\/t\.co\/\w+\s*$/i, '')
    .replace(/…\s*$/, '')
    .trim();
}

/**
 * The note's full text, longer than the truncated text without its trailing
 * link, or null. A note can be barely longer: X counts CJK characters double,
 * so a Japanese note just over the limit may lose only its last link, with a
 * media link appended in its place.
 */
export function extractNoteFullText(html: string, truncated: string): string | null {
  const body = truncatedBody(truncated);
  const key = body.slice(0, 120);
  if (!key) return null;
  const truncatedNorm = norm(truncated);
  const starts = decodeJsonStrings(html).filter((t) => {
    const n = norm(t);
    return n.startsWith(key) && n.length > body.length && n !== truncatedNorm;
  });
  if (starts.length === 0) return null;
  return starts.reduce((best, cur) => (cur.length > best.length ? cur : best), starts[0]);
}

/** t.co links and their targets embedded in a status page. */
export function linksFromHtml(html: string): TweetLink[] {
  const un = html.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  const out: TweetLink[] = [];
  const seen = new Set<string>();
  EXPANDED_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = EXPANDED_RE.exec(un)) !== null) {
    const url = decodeJsonStringLiteral(m[1]);
    const tco = decodeJsonStringLiteral(m[2]);
    if (!url || !tco || !tco.startsWith('https://t.co/') || seen.has(tco)) continue;
    seen.add(tco);
    out.push({ tco, url });
  }
  return out;
}

function extractJsonArray(text: string, start: number): unknown[] | null {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '[') depth += 1;
    else if (c === ']') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(text.slice(start, i + 1));
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function tolerantUnescape(s: string): string {
  const simple: Record<string, string> = {
    '"': '"',
    '\\': '\\',
    '/': '/',
    b: '\b',
    f: '\f',
    n: '\n',
    r: '\r',
    t: '\t',
  };
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) {
      const n = s[i + 1];
      if (n in simple) {
        out.push(simple[n]);
        i += 2;
        continue;
      }
      if (n === 'u') {
        const hp = s.slice(i + 2, i + 6);
        if (/^[0-9a-fA-F]{4}$/.test(hp)) {
          out.push(String.fromCharCode(Number.parseInt(hp, 16)));
          i += 6;
          continue;
        }
      }
      out.push('\\\\', n);
      i += 2;
      continue;
    }
    out.push(c);
    i += 1;
  }
  return out.join('');
}

function extractArticleBlocksEscaped(pageHtml: string): unknown[] | null {
  const m = /\\"blocks\\":\[/.exec(pageHtml);
  if (!m) return null;
  const start = m.index + m[0].length - 1;
  let depth = 0;
  let inStr = false;
  let i = start;
  while (i < pageHtml.length) {
    const c = pageHtml[i];
    if (c === '\\') {
      if (i + 1 < pageHtml.length && pageHtml[i + 1] === '"') {
        inStr = !inStr;
      }
      i += 2;
      continue;
    }
    if (!inStr) {
      if (c === '[') depth += 1;
      else if (c === ']') {
        depth -= 1;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(tolerantUnescape(pageHtml.slice(start, i + 1)));
            return Array.isArray(parsed) ? parsed : null;
          } catch {
            return null;
          }
        }
      }
    }
    i += 1;
  }
  return null;
}

function articleCodeBlocks(pageHtml: string): string[] {
  const un = pageHtml.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  const codes: string[] = [];
  const re = /class="x-article-code group/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(un)) !== null) {
    const preStart = un.indexOf('<pre', m.index);
    if (preStart < 0) continue;
    const preEnd = un.indexOf('</pre>', preStart);
    if (preEnd < 0) continue;
    const text = decodeHtmlEntities(un.slice(preStart, preEnd).replace(/<[^>]+>/g, '')).trim();
    if (text && !codes.includes(text)) {
      codes.push(text);
    }
  }
  return codes;
}

export function extractArticleFullText(
  html: string,
  title: string | null,
  preview: string | null
): string | null {
  const un = html.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  const idx = un.indexOf('"content_state"');
  if (idx < 0) return null;
  const bidx = un.indexOf('"blocks":', idx);
  if (bidx < 0) return null;
  const start = un.indexOf('[', bidx);
  if (start < 0) return null;

  let blocks = extractJsonArray(un, start);
  if (!blocks) blocks = extractArticleBlocksEscaped(html);
  if (!blocks) return null;

  const parts: Array<{ kind: 'text'; value: string } | { kind: 'atomic' }> = [];
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    const rec = b as { type?: unknown; text?: unknown };
    const btype = String(rec.type || 'unstyled');
    const text = String(rec.text || '');
    if (btype === 'atomic') {
      parts.push({ kind: 'atomic' });
      continue;
    }
    if (!text.trim()) continue;
    parts.push({ kind: 'text', value: btype.startsWith('header') ? `## ${text}` : text });
  }

  const texts = parts.filter((p) => p.kind === 'text').map((p) => p.value);
  if (texts.length === 0) return null;

  if (preview) {
    const plain = texts.join('\n\n').replace(/^## /gm, '');
    if (!norm(plain).startsWith(norm(preview).slice(0, 40))) {
      return null;
    }
  }

  const codes = articleCodeBlocks(html);
  const atomicIndices = parts
    .map((p, i) => (p.kind === 'atomic' ? i : -1))
    .filter((i) => i >= 0);

  if (codes.length === 1 && atomicIndices.length > 0) {
    parts[atomicIndices[atomicIndices.length - 1]] = {
      kind: 'text',
      value: `\`\`\`\n${codes[0]}\n\`\`\``,
    };
  } else if (codes.length > 0) {
    for (const code of codes) {
      parts.push({ kind: 'text', value: `\`\`\`\n${code}\n\`\`\`` });
    }
  }

  let body = parts
    .filter((p): p is { kind: 'text'; value: string } => p.kind === 'text')
    .map((p) => p.value)
    .join('\n\n');

  if (title && !norm(body).includes(norm(title))) {
    body = `# ${title}\n\n${body}`;
  }
  return body;
}
