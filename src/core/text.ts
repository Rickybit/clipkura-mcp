/**
 * Text processing for search and briefs: Japanese-aware focus terms,
 * match-centered snippets and project slugs. Pure functions.
 */
import crypto from 'node:crypto';

const JA_STOP_WORDS = new Set([
  'する',
  'した',
  'して',
  'いる',
  'ある',
  'ない',
  'なる',
  'できる',
  'こと',
  'もの',
  'ため',
  'よう',
  'それ',
  'これ',
  'あれ',
  'その',
  'この',
  'あの',
  'から',
  'まで',
  'より',
  'など',
  'について',
  'に対して',
  'ます',
  'です',
  'たい',
  'ほしい',
  'ください',
  '方法',
  'どうやって',
  'という',
  'として',
  'による',
  'により',
  'において',
  'における',
  'また',
  'および',
  'さらに',
  'でも',
  'しかし',
  'ただし',
  'ので',
  'のみ',
  'ところ',
  'ここ',
  'どこ',
]);

const EN_STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'about',
  'to',
  'of',
  'in',
  'on',
  'at',
  'by',
  'is',
  'are',
  'be',
  'as',
  'it',
  'how',
  'what',
]);

const jaSegmenter = new Intl.Segmenter('ja', { granularity: 'word' });

export function extractFocusTerms(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const seen = new Set<string>();
  const out: string[] = [];

  const addTerm = (raw: string) => {
    const t = raw.trim().toLowerCase();
    if (!t || seen.has(t)) return;
    // Filter out punctuation-only or whitespace-only
    if (/^[\s\p{P}\p{S}]+$/u.test(t)) return;
    // Filter out 1-char hiragana particles (の, を, に, は, が, で, と, etc.)
    if (/^[ぁ-んー]$/.test(t)) return;
    // Filter out 1-char ASCII
    if (/^[a-z0-9]$/.test(t)) return;
    if (JA_STOP_WORDS.has(t) || EN_STOP_WORDS.has(t)) return;
    seen.add(t);
    out.push(t);
  };

  // 1. Preserve technical ASCII identifiers (e.g. DESIGN.md, ESP32-S3, llama.cpp, GPT-4o)
  const asciiMatches = trimmed.match(/[A-Za-z0-9][A-Za-z0-9._+-]{1,}/g);
  if (asciiMatches) {
    for (const m of asciiMatches) {
      const cleaned = m.replace(/[._+-]+$/, '');
      if (cleaned.length >= 2) {
        addTerm(cleaned);
      }
    }
  }

  // 2. Japanese/CJK word segmentation via Intl.Segmenter
  for (const seg of jaSegmenter.segment(trimmed)) {
    if (!seg.isWordLike) continue;
    addTerm(seg.segment);
  }

  // 3. Fallback: split on whitespace if segmenter yielded nothing (e.g. single CJK symbol)
  if (out.length === 0) {
    for (const part of trimmed.split(/[\s\u3000]+/)) {
      if (part.trim()) addTerm(part.trim());
    }
  }

  return out.slice(0, 24);
}

function shortHash(input: string, len = 8): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, len);
}

export function slugify(input: string): string {
  const normalized = input.normalize('NFKC').trim();
  const ascii = normalized
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const hasNonAsciiWord = /[^\x00-\x7f]/.test(normalized);

  if (!hasNonAsciiWord) {
    return ascii || `p-${shortHash(normalized || 'project')}`;
  }
  const hash = shortHash(normalized, 6);
  if (!ascii) {
    return `p-${shortHash(normalized, 8)}`;
  }
  return `${ascii}-${hash}`;
}

export function buildSmartSnippet(item: { title: string; body: string; memo: string | null }, tokens: string[]): string {
  const sources = [item.body, item.memo ?? '', item.title].filter((s) => s.trim().length > 0);
  if (sources.length === 0) return '';

  const lowerTokens = tokens.map((t) => t.toLowerCase()).filter(Boolean);
  let chosenSource = sources[0];
  let matchIdx = -1;

  for (const src of sources) {
    const lowerSrc = src.toLowerCase();
    for (const tok of lowerTokens) {
      const idx = lowerSrc.indexOf(tok);
      if (idx !== -1) {
        chosenSource = src;
        matchIdx = idx;
        break;
      }
    }
    if (matchIdx !== -1) break;
  }

  const singleLine = chosenSource.replace(/\s+/g, ' ').trim();
  const maxLen = 200;
  let excerpt: string;

  if (matchIdx === -1) {
    excerpt = singleLine.length > maxLen ? `${singleLine.slice(0, maxLen)}…` : singleLine;
  } else {
    const lowerSingle = singleLine.toLowerCase();
    let idx = -1;
    for (const tok of lowerTokens) {
      const pos = lowerSingle.indexOf(tok);
      if (pos !== -1 && (idx === -1 || pos < idx)) {
        idx = pos;
      }
    }
    if (idx === -1) idx = 0;
    const start = Math.max(0, idx - 60);
    const end = Math.min(singleLine.length, start + maxLen);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < singleLine.length ? '…' : '';
    excerpt = `${prefix}${singleLine.slice(start, end)}${suffix}`;
  }

  // Highlight matched tokens with 【...】
  if (lowerTokens.length > 0) {
    const escaped = [...new Set(tokens)]
      .filter(Boolean)
      .sort((a, b) => b.length - a.length)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (escaped.length > 0) {
      const re = new RegExp(`(${escaped.join('|')})`, 'gi');
      excerpt = excerpt.replace(re, '【$1】');
    }
  }
  return excerpt;
}
