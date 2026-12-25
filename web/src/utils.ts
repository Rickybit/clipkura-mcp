import type React from 'react';
import type { ItemKind, VaultItem } from '../../src/types';
import { KIND_LABELS } from './labels';

/**
 * Returns a normalized href ONLY if the URL parses as http: or https:.
 * Blocks javascript:, data:, vbscript:, file:, etc. to prevent XSS.
 */
export function safeExternalHref(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/** A whole http(s) address with a host name: what the URL field fetches on its own. */
export function isCompleteHttpUrl(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

/**
 * The address in pasted text: all of it when it is one URL, else the first
 * http(s) address in it ("Title https://…" from a share sheet), without the
 * punctuation or Japanese text right after it.
 */
export function findHttpUrl(text: string): string | null {
  const trimmed = text.trim();
  if (isCompleteHttpUrl(trimmed)) return trimmed;
  const match = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i.exec(trimmed);
  if (!match) return null;
  let url = match[0];
  // A closing parenthesis stays when the URL opened one (Wikipedia titles).
  while (url.length > 0) {
    const last = url[url.length - 1];
    const unbalanced = last === ')' && url.split('(').length < url.split(')').length;
    if (!unbalanced && !".,;:!?'".includes(last)) break;
    url = url.slice(0, -1);
  }
  return isCompleteHttpUrl(url) ? url : null;
}

/**
 * Copies text to the clipboard with automatic fallback to a hidden textarea +
 * document.execCommand('copy') so copying also works over non-HTTPS Tailscale
 * IPs (e.g. http://100.x.x.x:3847).
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function' &&
    typeof window !== 'undefined' &&
    window.isSecureContext
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document === 'undefined') return false;

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);

  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return Boolean(document.execCommand('copy'));
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

/** Age such as "3時間前"; the date itself once it is more than a month old. */
export function ago(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (mins < 60) return `${mins}分前`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours}時間前`;
  const days = Math.round(hours / 24);
  return days <= 31 ? `${days}日前` : iso.slice(0, 10);
}

/** Local date and time as YYYY/MM/DD HH:MM. */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A recent moment in a word or two: "今日 07:01", or the day without its year. */
export function formatRecent(iso: string): string {
  const [day, time] = formatDateTime(iso).split(' ');
  return `${day === formatDateTime(new Date().toISOString()).split(' ')[0] ? '今日' : day.slice(5)} ${time}`;
}

/** The title without the leading "@author：" of saved posts, for places that show the author next to it. */
export function titleWithoutAuthor({ title, author }: Pick<VaultItem, 'title' | 'author'>): string {
  const prefix = `${author}：`;
  return author && title.startsWith(prefix) && title.length > prefix.length ? title.slice(prefix.length) : title;
}

/**
 * The body without the words the title already shows. Titles of saved posts are
 * the start of the body with its line breaks as spaces, cut with an ellipsis.
 */
export function bodyAfterTitle(title: string, body: string): string {
  const shown = title.replace(/…$/, '');
  let at = body.startsWith('【投稿1】') ? '【投稿1】'.length : 0;
  for (const ch of shown.replace(/\s+/g, '')) {
    while (/\s/.test(body[at] ?? '')) at++;
    if (!body.startsWith(ch, at)) return body;
    at += ch.length;
  }
  const rest = body.slice(at).trim();
  return rest && title.endsWith('…') ? `…${rest}` : rest;
}

/** Unified Japanese display label for item kinds across all views. */
export function kindLabel(kind: ItemKind): string {
  return KIND_LABELS[kind];
}

/**
 * Keyboard activation helper for non-button interactive containers (role="button").
 */
export function onActivateKeyDown(handler: () => void): React.KeyboardEventHandler {
  return (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handler();
    }
  };
}
