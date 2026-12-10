/**
 * How close a post is to the vault, without any API: TF-IDF over Japanese
 * character bigrams and ASCII words, cosine similarity against every vault
 * item. Cheap enough to score a few hundred posts against a few thousand
 * items, and it names the items a post is closest to, which the UI shows as
 * the reason for a pick.
 */

export interface SimilarityDoc {
  id: number;
  text: string;
  /** Multiplies this doc's similarity (e.g. items in a project count more). */
  weight?: number;
}

export interface Neighbor {
  id: number;
  similarity: number;
}

type Vector = Map<string, number>;

const URL_RE = /https?:\/\/\S+/g;
const MENTION_RE = /@[A-Za-z0-9_]{1,15}/g;
const ASCII_WORD_RE = /[a-z0-9][a-z0-9._+#-]*[a-z0-9+#]|[a-z0-9]{2,}/g;
// Kanji, kana and the prolonged sound mark; runs of these are split into bigrams.
const CJK_RUN_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆]+/gu;
const HIRAGANA_ONLY_RE = /^[\p{Script=Hiragana}ー]+$/u;

const ASCII_STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'you', 'your', 'are', 'was', 'have', 'has', 'not', 'but',
  'can', 'will', 'just', 'all', 'out', 'now', 'new', 'get', 'got', 'one', 'how', 'what', 'its', 'our', 'more',
  'www', 'com', 'http', 'https', 'amp',
]);

/** Terms and their counts: ASCII words (2+ chars) and CJK bigrams (not pure hiragana, which is mostly grammar). */
export function extractTerms(raw: string): Map<string, number> {
  const text = raw.normalize('NFKC').toLowerCase().replace(URL_RE, ' ').replace(MENTION_RE, ' ');
  const terms = new Map<string, number>();
  const add = (t: string) => terms.set(t, (terms.get(t) ?? 0) + 1);

  for (const w of text.match(ASCII_WORD_RE) ?? []) {
    if (w.length >= 2 && !ASCII_STOP.has(w) && !/^\d+$/.test(w)) add(w);
  }
  for (const run of text.match(CJK_RUN_RE) ?? []) {
    const chars = [...run];
    if (chars.length === 1) {
      if (!HIRAGANA_ONLY_RE.test(run)) add(run);
      continue;
    }
    for (let i = 0; i < chars.length - 1; i += 1) {
      const bigram = chars[i] + chars[i + 1];
      if (!HIRAGANA_ONLY_RE.test(bigram)) add(bigram);
    }
  }
  return terms;
}

function normalize(vec: Vector): Vector {
  let sum = 0;
  for (const v of vec.values()) sum += v * v;
  const norm = Math.sqrt(sum);
  if (norm === 0) return vec;
  for (const [k, v] of vec) vec.set(k, v / norm);
  return vec;
}

function dot(a: Vector, b: Vector): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let s = 0;
  for (const [k, v] of small) {
    const w = large.get(k);
    if (w !== undefined) s += v * w;
  }
  return s;
}

/** The vault (or any set of texts) indexed for "which of these is this text closest to?". */
export class SimilarityIndex {
  private readonly idf = new Map<string, number>();
  private readonly docs: Array<{ id: number; weight: number; vec: Vector }> = [];
  private readonly defaultIdf: number;

  constructor(docs: SimilarityDoc[]) {
    const termSets = docs.map((d) => extractTerms(d.text));
    const df = new Map<string, number>();
    for (const terms of termSets) {
      for (const t of terms.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    }
    const n = docs.length;
    for (const [t, f] of df) this.idf.set(t, Math.log((n + 1) / (f + 1)) + 1);
    // Terms the vault never uses still count toward a text's length.
    this.defaultIdf = Math.log(n + 1) + 1;
    docs.forEach((d, i) => {
      this.docs.push({ id: d.id, weight: d.weight ?? 1, vec: this.weigh(termSets[i]) });
    });
  }

  get size(): number {
    return this.docs.length;
  }

  private weigh(terms: Map<string, number>): Vector {
    const vec: Vector = new Map();
    for (const [t, tf] of terms) vec.set(t, (1 + Math.log(tf)) * (this.idf.get(t) ?? this.defaultIdf));
    return normalize(vec);
  }

  vectorize(text: string): Vector {
    return this.weigh(extractTerms(text));
  }

  /** The k closest docs (similarity × weight, capped at 1), best first; zero matches are left out. */
  nearest(text: string, k = 3): Neighbor[] {
    const vec = this.vectorize(text);
    if (vec.size === 0) return [];
    const scored: Neighbor[] = [];
    for (const d of this.docs) {
      const s = Math.min(1, dot(vec, d.vec) * d.weight);
      if (s > 0) scored.push({ id: d.id, similarity: s });
    }
    scored.sort((a, b) => b.similarity - a.similarity || a.id - b.id);
    return scored.slice(0, k);
  }
}

/** One number for "how close to the vault": mostly the best match, partly the next ones. */
export function closeness(neighbors: Neighbor[]): number {
  if (neighbors.length === 0) return 0;
  const top = neighbors[0].similarity;
  const mean = neighbors.reduce((s, n) => s + n.similarity, 0) / neighbors.length;
  return 0.6 * top + 0.4 * mean;
}
