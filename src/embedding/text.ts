/** What of an item is turned into a vector, and the hash that says when the vector is out of date. */
import { createHash } from 'node:crypto';

export interface EmbeddingSource {
  id: number;
  title: string;
  body: string;
  memo: string | null;
  /** The AI summary, when the item has one: a short digest of what it is about. */
  summary: string | null;
  tags: string[];
  /** What the AI (or the user) wrote about the item's images. */
  imageDescription?: string | null;
}

const URL_PATTERN = /https?:\/\/\S+/g;

/**
 * Title, summary, memo, tags, the image description, then the start of the body: the parts that say most about an item
 * come first, so a long body is what gets cut. The image description gets at most half, so some of the body stays. Links are dropped; they say little about the meaning.
 */
export function buildEmbeddingText(source: EmbeddingSource, maxChars: number): string {
  const images = (source.imageDescription ?? '').slice(0, Math.floor(maxChars / 2));
  const parts = [source.title, source.summary ?? '', source.memo ?? '', source.tags.join(' '), images, source.body]
    .map((part) => part.replace(URL_PATTERN, ' ').replace(/[ \t　]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim())
    .filter(Boolean);
  return parts.join('\n').slice(0, maxChars).trim();
}

/** Changes whenever the text sent for an item (prefix included) would change. */
export function hashEmbeddingText(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32);
}
