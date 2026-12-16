/**
 * Prompt-injection fencing for vault content embedded in AI briefs:
 * untrusted bodies go inside <<<UNTRUSTED_VAULT_ITEM>>> fences and
 * metadata lines are flattened to a single line.
 */
import type { ItemKind } from '../types.js';

const UNTRUSTED_FENCE_RE = /<<<\s*(?:END_)?UNTRUSTED_VAULT_ITEM/gi;

export function sanitizeSingleLine(value: string): string {
  return value
    .replace(/[\r\n]+/g, ' ')
    .replace(UNTRUSTED_FENCE_RE, '‹‹‹UNTRUSTED_VAULT_ITEM_ESCAPED')
    .trim();
}

export function sanitizeUntrustedBody(body: string): string {
  return body
    // Neutralize any attempt to close or forge the untrusted fence
    .replace(UNTRUSTED_FENCE_RE, '‹‹‹UNTRUSTED_VAULT_ITEM_ESCAPED')
    // Escape leading markdown headings so untrusted content cannot hijack brief structure
    .replace(/^(\s*)(#{1,6})(\s)/gm, '$1\\$2$3');
}

export function wrapUntrustedItemBody(item: { id: number; kind: ItemKind; url: string | null }, body: string): string {
  const safeSource = (item.url ?? 'local').replace(/["\r\n]/g, '');
  const sanitized = sanitizeUntrustedBody(body);
  return [
    `<<<UNTRUSTED_VAULT_ITEM id=#${item.id} kind=${item.kind} source="${safeSource}">>>`,
    sanitized,
    '<<<END_UNTRUSTED_VAULT_ITEM>>>',
  ].join('\n');
}
