/**
 * Keeps the vectors for AI search up to date: on a timer, finds items whose text (or the model) changed since their
 * vector was made, and sends them to the embedding server in batches. Runs inside the REST server; items saved by the
 * stdio MCP or the CLI are picked up at the next round. Each round also picks the icon of every project that has none
 * (src/embedding/projectIcons.ts). When the server cannot be reached, it waits longer each time (up to 15 minutes) and
 * logs only when that state changes.
 */
import type { EmbeddingConfig } from '../config.js';
import type { VaultRepository } from '../db/vault.js';
import type { EmbedFn } from './client.js';
import { ProjectIconPicker } from './projectIcons.js';
import { buildEmbeddingText, hashEmbeddingText } from './text.js';

const MAX_BACKOFF_MS = 15 * 60 * 1000;

export interface PendingItem {
  id: number;
  text: string;
  hash: string;
}

export interface EmbeddingProgress {
  /** Items whose vector is up to date. */
  embedded: number;
  /** Items still waiting for a vector (new, changed, or made by another model). */
  pending: number;
  total: number;
}

export interface EmbeddingWorkerStatus {
  /** The model the server reported last (the configured one until it has answered). */
  model: string;
  lastError: string | null;
  lastSuccessAt: string | null;
}

export type RoundOutcome =
  | { status: 'idle' }
  | { status: 'done'; embedded: number }
  | { status: 'failed'; embedded: number; error: string };

type WorkerConfig = Pick<
  EmbeddingConfig,
  'model' | 'documentPrefix' | 'topicPrefix' | 'maxInputChars' | 'batchSize' | 'pollIntervalMs'
>;

/** The text each item would be sent with, and which items need a new vector for this model. */
export function findPending(
  repo: VaultRepository,
  config: Pick<EmbeddingConfig, 'documentPrefix' | 'maxInputChars'>,
  model: string
): { pending: PendingItem[]; total: number } {
  const candidates = repo.embeddings.listCandidates();
  const pending: PendingItem[] = [];
  for (const c of candidates) {
    const body = buildEmbeddingText(c, config.maxInputChars);
    if (!body) continue;
    const text = `${config.documentPrefix}${body}`;
    const hash = hashEmbeddingText(text);
    if (c.storedModel !== model || c.storedHash !== hash) pending.push({ id: c.id, text, hash });
  }
  return { pending, total: candidates.length };
}

export class EmbeddingWorker {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;
  private stopped = false;
  private failures = 0;
  private retryAt = 0;
  private model: string;
  /** Whether the server has said which model it runs since this worker started. */
  private modelConfirmed = false;
  private lastError: string | null = null;
  private lastSuccessAt: string | null = null;
  private readonly icons: ProjectIconPicker;

  constructor(
    private readonly repo: VaultRepository,
    private readonly embed: EmbedFn,
    private readonly config: WorkerConfig,
    private readonly logFn: (message: string) => void = console.log
  ) {
    this.model = config.model;
    this.icons = new ProjectIconPicker(repo, embed, config);
  }

  private log(message: string): void {
    this.logFn(`[embed] ${message}`);
  }

  start(): void {
    this.stopped = false;
    this.timer = setInterval(() => this.tick(), this.config.pollIntervalMs);
    this.timer.unref?.();
    this.tick();
  }

  /** Runs a round soon, e.g. right after an item was saved (still skipped while waiting after a failure). */
  nudge(): void {
    if (this.timer) setTimeout(() => this.tick(), 1000).unref?.();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => {});
  }

  private tick(): void {
    if (this.stopped || this.running || Date.now() < this.retryAt) return;
    this.running = this.runRound().finally(() => {
      this.running = null;
    });
  }

  status(): EmbeddingWorkerStatus {
    return { model: this.model, lastError: this.lastError, lastSuccessAt: this.lastSuccessAt };
  }

  progress(): EmbeddingProgress {
    const { pending, total } = findPending(this.repo, this.config, this.model);
    return { embedded: total - pending.length, pending: pending.length, total };
  }

  /**
   * Picks the icon of every project that has none, for a project just saved: waits at most maxWaitMs, and the rest
   * goes on in the background. Skipped while waiting after a failure (a later round picks them). Never throws.
   */
  async pickProjectIcons(maxWaitMs: number): Promise<void> {
    if (this.stopped || Date.now() < this.retryAt) return;
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, maxWaitMs);
      timer.unref?.();
    });
    await Promise.race([this.pickIcons(), waited]);
    clearTimeout(timer);
  }

  /** Embeds every item that needs it, then picks the missing project icons. Never throws (see embedItems). */
  async runRound(): Promise<RoundOutcome> {
    const outcome = await this.embedItems();
    if (outcome.status !== 'failed' && !this.stopped) await this.pickIcons();
    return outcome;
  }

  private async pickIcons(): Promise<void> {
    try {
      const picked = await this.icons.pickMissing();
      if (picked > 0) {
        this.log(`picked the icon of ${picked} project(s)`);
        this.succeeded();
      }
    } catch (err) {
      this.failed(err instanceof Error ? err.message : String(err));
    }
  }

  /** Embeds every item that needs it, batch by batch. Never throws: a failure ends the round and sets the wait. */
  private async embedItems(): Promise<RoundOutcome> {
    if (!this.modelConfirmed) {
      // Ask once which model the server runs: if it is not the configured one, every vector must be made again.
      try {
        this.useModel((await this.embed([`${this.config.documentPrefix}確認`])).model);
        this.modelConfirmed = true;
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        this.failed(error);
        return { status: 'failed', embedded: 0, error };
      }
    }

    let pending: PendingItem[];
    try {
      pending = findPending(this.repo, this.config, this.model).pending;
    } catch (err) {
      this.log(`could not read the items: ${err instanceof Error ? err.message : String(err)}`);
      return { status: 'idle' };
    }
    if (pending.length === 0) return { status: 'idle' };

    let embedded = 0;
    for (let start = 0; start < pending.length && !this.stopped; start += this.config.batchSize) {
      const batch = pending.slice(start, start + this.config.batchSize);
      try {
        const result = await this.embed(batch.map((p) => p.text));
        this.repo.withTransaction(() => {
          batch.forEach((p, i) => this.repo.embeddings.save(p.id, result.model, p.hash, result.vectors[i]));
        });
        embedded += batch.length;
        this.useModel(result.model);
        this.succeeded();
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        this.failed(error);
        if (embedded > 0) this.log(`made ${embedded} vector(s) before the failure`);
        return { status: 'failed', embedded, error };
      }
    }
    if (embedded > 0) this.log(`made ${embedded} vector(s)`);
    return { status: 'done', embedded };
  }

  /** From now on, keeps vectors of this model up to date (the server may run another one than configured). */
  private useModel(model: string): void {
    if (model === this.model) return;
    this.log(`the server answers with ${model} (EMBED_MODEL is ${this.config.model})`);
    this.model = model;
  }

  private succeeded(): void {
    if (this.failures > 0) this.log('the embedding server answers again');
    this.failures = 0;
    this.retryAt = 0;
    this.lastError = null;
    this.lastSuccessAt = new Date().toISOString();
  }

  private failed(error: string): void {
    if (this.failures === 0 || error !== this.lastError) this.log(`embedding failed (${error}); will retry`);
    this.failures += 1;
    this.lastError = error;
    const wait = Math.min(this.config.pollIntervalMs * 2 ** (this.failures - 1), MAX_BACKOFF_MS);
    this.retryAt = Date.now() + wait;
  }
}
