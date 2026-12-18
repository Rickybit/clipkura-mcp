/**
 * Tells whether the name of a project the AI wants to make names a theme that is already there. The AI sees its
 * projects when it sorts an item, but it still asks now and then for "M5StickC腕時計の自作" next to
 * "M5Stack で作る腕時計端末". The names become vectors (with the topic prefix, as for icons), and a close enough one
 * wins: the item goes into the project already there, or, when the close one is a project the user deleted, nowhere.
 *
 * Measured with Ruri v3 310m on pairs of names: the same theme put another way scored 0.91 to 0.97, different themes
 * of the same field 0.82 to 0.90 (AIエージェントの長期記憶 and AIエージェントのハーネス設計: 0.90). 0.93 keeps every
 * pair of different themes apart and still joins most rewordings; one that slips through only makes a second project,
 * which the user can delete.
 */
import { EmbeddingApiError, type EmbedFn } from './client.js';

/** Names at least this close name the same theme. */
export const SAME_THEME_SIMILARITY = 0.93;
const MAX_NAME_CHARS = 200;
/** Vectors kept between calls; past this the cache starts over. */
const MAX_CACHED = 2000;

export interface NameMatch {
  /** Index into the candidates. */
  index: number;
  /** Cosine similarity, 1 for the same direction. */
  score: number;
}

/** The candidate closest to the name, or null when there are none. Throws when the embedding server fails. */
export type MatchNameFn = (name: string, candidates: string[]) => Promise<NameMatch | null>;

export interface ProjectNameConfig {
  /** Put before every name (Ruri v3: トピック: ). */
  topicPrefix: string;
  batchSize: number;
}

export class ProjectNameMatcher {
  private model = '';
  private readonly cache = new Map<string, Float32Array>();

  constructor(
    private readonly embed: EmbedFn,
    private readonly config: ProjectNameConfig
  ) {}

  readonly closest: MatchNameFn = async (name, candidates) => {
    if (candidates.length === 0) return null;
    const [target, ...others] = await this.vectors([name, ...candidates].map((n) => n.trim().slice(0, MAX_NAME_CHARS)));
    let best: NameMatch | null = null;
    others.forEach((vector, index) => {
      let score = 0;
      for (let i = 0; i < vector.length; i += 1) score += vector[i] * target[i];
      if (!best || score > best.score) best = { index, score };
    });
    return best;
  };

  private async vectors(texts: string[]): Promise<Float32Array[]> {
    const missing = [...new Set(texts.filter((t) => !this.cache.has(t)))];
    if (missing.length > 0) {
      if (this.cache.size + missing.length > MAX_CACHED) this.cache.clear();
      const made = await this.embedAll(missing);
      if (made.model !== this.model) {
        // Vectors of two models cannot be compared: start over with the one the server uses now.
        this.cache.clear();
        this.model = made.model;
        const rest = [...new Set(texts)].filter((t) => !missing.includes(t));
        if (rest.length > 0) {
          const more = await this.embedAll(rest);
          if (more.model !== made.model) throw new EmbeddingApiError(`the server changed models (${made.model}, then ${more.model})`);
          rest.forEach((t, i) => this.cache.set(t, more.vectors[i]));
        }
      }
      missing.forEach((t, i) => this.cache.set(t, made.vectors[i]));
    }
    return texts.map((t) => this.cache.get(t)!);
  }

  private async embedAll(texts: string[]): Promise<{ model: string; vectors: Float32Array[] }> {
    const vectors: Float32Array[] = [];
    let model = '';
    for (let start = 0; start < texts.length; start += this.config.batchSize) {
      const batch = texts.slice(start, start + this.config.batchSize).map((t) => `${this.config.topicPrefix}${t}`);
      const result = await this.embed(batch);
      if (model && result.model !== model) throw new EmbeddingApiError(`the server changed models (${model}, then ${result.model})`);
      model = result.model;
      vectors.push(...result.vectors);
    }
    return { model, vectors };
  }
}
