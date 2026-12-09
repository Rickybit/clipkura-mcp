/**
 * HTML entity decoding for fetched pages (web articles, X article code blocks).
 *
 * Decodes in a single pass, so an escaped entity stays escaped once:
 * "&amp;lt;" becomes "&lt;", not "<". Supported: &amp; &lt; &gt; &quot;
 * &nbsp; (as a plain space) and numeric references (&#39; &#x3042;).
 * Out-of-range code points are left untouched.
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  nbsp: ' ',
};

const ENTITY_RE = /&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|nbsp));/g;

function safeFromCodePoint(cp: number, fallback: string): string {
  if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff) return fallback;
  try {
    return String.fromCodePoint(cp);
  } catch {
    return fallback;
  }
}

export function decodeHtmlEntities(input: string): string {
  return input.replace(
    ENTITY_RE,
    (match: string, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
      if (hex !== undefined) return safeFromCodePoint(Number.parseInt(hex, 16), match);
      if (dec !== undefined) return safeFromCodePoint(Number.parseInt(dec, 10), match);
      return (name && NAMED_ENTITIES[name]) ?? match;
    }
  );
}

/** Same as decodeHtmlEntities; kept under the name web.ts has always used. */
export function decodeHtml(s: string): string {
  return decodeHtmlEntities(s);
}
