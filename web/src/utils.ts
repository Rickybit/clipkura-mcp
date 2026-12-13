import type React from 'react';
import type { ItemKind } from '../../src/types';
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

/**
 * Unified Japanese display label for item kinds across all views.
 */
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
