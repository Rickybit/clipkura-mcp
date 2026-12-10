/**
 * Drains the enrichment queue one item at a time. Runs inside the REST server
 * (the long-lived process); the CLI uses processNext() directly for backfills.
 */
import type { VaultRepository } from '../db/vault.js';
import type { ChatFn } from './client.js';
import { buildEnrichmentMessages, parseEnrichmentOutput } from './prompt.js';

export interface EnrichmentWorkerOptions {
  model: string;
  maxInputChars: number;
  pollIntervalMs: number;
  /** Add proposed tags right away (ENRICH_AUTO_APPLY_TAGS); off means they wait for approval like projects. */
  autoApplyTags?: boolean;
  log?: (message: string) => void;
}

export type ProcessOutcome =
  | { status: 'idle' }
  | { status: 'done'; itemId: number; suggestions: number; appliedTags: string[] }
  | { status: 'stale'; itemId: number }
  | { status: 'failed'; itemId: number; error: string; willRetry: boolean };

export class EnrichmentWorker {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;
  private stopped = false;

  constructor(
    private readonly repo: VaultRepository,
    private readonly chat: ChatFn,
    private readonly options: EnrichmentWorkerOptions
  ) {}

  private log(message: string): void {
    (this.options.log ?? console.log)(`[enrich] ${message}`);
  }

  start(): void {
    this.stopped = false;
    const requeued = this.repo.enrichment.requeueStale();
    if (requeued > 0) this.log(`re-queued ${requeued} item(s) left running by a previous process`);
    const tick = () => {
      if (this.stopped || this.running) return;
      this.running = this.drain().finally(() => {
        this.running = null;
      });
    };
    this.timer = setInterval(tick, this.options.pollIntervalMs);
    this.timer.unref?.();
    tick();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => {});
  }

  /** Processes due items until the queue has none left (or the worker is stopped). */
  private async drain(): Promise<void> {
    while (!this.stopped) {
      const outcome = await this.processNext();
      if (outcome.status === 'idle') return;
    }
  }

  /** Claims and enriches the next due item. Never throws: failures are recorded on the item. */
  async processNext(): Promise<ProcessOutcome> {
    let claimed;
    try {
      claimed = this.repo.enrichment.claimNext();
    } catch (err) {
      this.log(`could not read the queue: ${err instanceof Error ? err.message : String(err)}`);
      return { status: 'idle' };
    }
    if (!claimed) return { status: 'idle' };
    const { itemId } = claimed;

    try {
      const item = this.repo.getItemById(itemId);
      if (!item) {
        // Deleted between save and now; the row went with it (ON DELETE CASCADE).
        return { status: 'stale', itemId };
      }
      const projects = this.repo.listProjects();
      const messages = buildEnrichmentMessages({
        item,
        projects,
        tags: this.repo.listTags(),
        avoidTags: this.repo.enrichment.listAvoidedTags(),
        maxInputChars: this.options.maxInputChars,
      });
      const answer = await this.chat(messages);
      const result = parseEnrichmentOutput(answer, projects, this.options.model);
      const stored = this.repo.enrichment.complete(itemId, result, {
        autoApplyTags: this.options.autoApplyTags ?? false,
      });
      if (!stored) {
        this.log(`#${itemId}: changed while the model was working; queued again`);
        return { status: 'stale', itemId };
      }
      const { suggestions, appliedTags } = stored;
      this.log(
        `#${itemId}: summary saved, ${appliedTags.length} tag(s) added, ${suggestions} suggestion(s) to review`
      );
      return { status: 'done', itemId, suggestions, appliedTags };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      let next: string | null = null;
      try {
        next = this.repo.enrichment.fail(itemId, error);
      } catch (dbErr) {
        this.log(`#${itemId}: could not record the failure: ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`);
      }
      const willRetry = next === 'pending';
      this.log(`#${itemId}: failed (${error})${willRetry ? '; will retry' : ''}`);
      return { status: 'failed', itemId, error, willRetry };
    }
  }
}
