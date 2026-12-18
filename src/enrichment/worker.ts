/**
 * Drains the enrichment queue one item at a time. Runs inside the REST server
 * (the long-lived process); the CLI uses processNext() directly for backfills.
 */
import { projectNameKey, type AiProjectSummary } from '../db/repos/aiProjects.js';
import type { EnrichmentResult } from '../db/repos/enrichment.js';
import type { VaultRepository } from '../db/vault.js';
import { SAME_THEME_SIMILARITY, type MatchNameFn } from '../embedding/projectNames.js';
import type { ChatFn } from './client.js';
import { buildEnrichmentMessages, parseEnrichmentOutput } from './prompt.js';

export interface EnrichmentWorkerOptions {
  model: string;
  maxInputChars: number;
  pollIntervalMs: number;
  /** Add proposed tags right away (ENRICH_AUTO_APPLY_TAGS); off means they wait for approval. */
  autoApplyTags?: boolean;
  /**
   * Compares the name of a project the model wants to make with the AI projects there are (AI search's embedding
   * model). Without it, only the same name counts as the same project.
   */
  matchName?: MatchNameFn;
  log?: (message: string) => void;
}

export type ProcessOutcome =
  | { status: 'idle' }
  | { status: 'done'; itemId: number; suggestions: number; appliedTags: string[]; aiProjects: number; createdProject: string | null }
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
      const aiProjects = this.repo.aiProjects.list();
      const dismissedProjects = this.repo.aiProjects.listDismissedNames();
      const messages = buildEnrichmentMessages({
        item,
        aiProjects,
        dismissedProjects,
        tags: this.repo.listTags(),
        avoidTags: this.repo.enrichment.listAvoidedTags(),
        maxInputChars: this.options.maxInputChars,
      });
      const answer = await this.chat(messages);
      const parsed = parseEnrichmentOutput(answer, aiProjects, this.options.model);
      const result = await this.settleNewProject(itemId, parsed, aiProjects, dismissedProjects);
      const stored = this.repo.enrichment.complete(itemId, result, {
        autoApplyTags: this.options.autoApplyTags ?? false,
      });
      if (!stored) {
        this.log(`#${itemId}: changed while the model was working; queued again`);
        return { status: 'stale', itemId };
      }
      const { suggestions, appliedTags, aiProjects: placed, createdProject } = stored;
      this.log(
        `#${itemId}: summary saved, ${appliedTags.length} tag(s) added, ${suggestions} suggestion(s) to review, ` +
          `in ${placed} AI project(s)${createdProject ? ` (new: ${createdProject})` : ''}`
      );
      return { status: 'done', itemId, suggestions, appliedTags, aiProjects: placed, createdProject };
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

  /**
   * A new project the model asked for whose name is close to an AI project's becomes that project; one close to a
   * project the user deleted is dropped. When the names cannot be compared, the item still gets its summary, and the
   * new project is judged by its name alone when stored.
   */
  private async settleNewProject(
    itemId: number,
    result: EnrichmentResult,
    aiProjects: AiProjectSummary[],
    dismissedProjects: string[]
  ): Promise<EnrichmentResult> {
    const wanted = result.newProject;
    if (!wanted || !this.options.matchName) return result;
    const candidates = [...aiProjects.map((p) => p.name), ...dismissedProjects];
    // The same name needs no comparing: storing the result joins it, or drops it when the user deleted that name.
    const key = projectNameKey(wanted.name);
    if (candidates.some((name) => projectNameKey(name) === key)) return result;
    let match;
    try {
      match = await this.options.matchName(wanted.name, candidates);
    } catch (err) {
      this.log(`#${itemId}: could not compare the name of a new project (${err instanceof Error ? err.message : String(err)})`);
      return result;
    }
    if (!match || match.score < SAME_THEME_SIMILARITY) return result;
    if (match.index >= aiProjects.length) {
      this.log(`#${itemId}: not making "${wanted.name}", close to the deleted "${candidates[match.index]}"`);
      return { ...result, newProject: null };
    }
    const same = aiProjects[match.index];
    this.log(`#${itemId}: "${wanted.name}" is close to "${same.name}" (${match.score.toFixed(3)}); using it`);
    return {
      ...result,
      newProject: null,
      projects: [...result.projects, { projectId: same.id, role: wanted.role, reason: wanted.reason }],
    };
  }
}
