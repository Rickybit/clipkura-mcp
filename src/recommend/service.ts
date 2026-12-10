/**
 * Runs recommendations once a day at RECOMMEND_TIME (server local time) and
 * on request, one run at a time. Lives in the long-lived server; the REST
 * routes use the same instance so a manual run and the schedule never overlap.
 * A day whose run time passed while the server was down is run at startup.
 */
import type { AppConfig } from '../config.js';
import type { VaultRepository } from '../db/vault.js';
import { createChatClient, type ChatFn } from '../enrichment/client.js';
import type { RecommendationsState } from '../types.js';
import { NotEnoughVaultError, runRecommendations, type RecommendRunResult } from './run.js';
import { createYahooSearch, type YahooSearchFn } from './yahoo.js';

const TICK_MS = 60_000;

export interface RecommenderDeps {
  search?: YahooSearchFn;
  /** Overrides the chat client built from ENRICH_* (null: never use AI). */
  chat?: ChatFn | null;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

export class Recommender {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<RecommendRunResult | null> | null = null;
  private chat: ChatFn | null | undefined;
  private readonly search: YahooSearchFn;

  constructor(
    private readonly repo: VaultRepository,
    private readonly config: AppConfig,
    private readonly deps: RecommenderDeps = {}
  ) {
    this.search = deps.search ?? createYahooSearch();
    this.chat = deps.chat;
  }

  get enabled(): boolean {
    return this.config.recommend.enabled;
  }

  get aiEnabled(): boolean {
    return this.deps.chat !== undefined ? this.deps.chat !== null : this.config.enrichment.enabled;
  }

  private now(): Date {
    return (this.deps.now ?? (() => new Date()))();
  }

  private log(message: string): void {
    (this.deps.log ?? console.log)(`[recommend] ${message}`);
  }

  private chatClient(): ChatFn | null {
    if (this.chat === undefined) {
      this.chat = this.config.enrichment.enabled ? createChatClient(this.config.enrichment) : null;
    }
    return this.chat;
  }

  /** Today's run time, as a Date in local time. */
  private slotOf(day: Date): Date {
    const slot = new Date(day);
    slot.setHours(this.config.recommend.hour, this.config.recommend.minute, 0, 0);
    return slot;
  }

  /** The slot that is due now (passed today, nothing run since), or null. */
  dueSlot(now: Date = this.now()): Date | null {
    const slot = this.slotOf(now);
    if (now < slot) return null;
    return this.repo.recommendations.hasRunSince(slot.toISOString()) ? null : slot;
  }

  nextRunAt(now: Date = this.now()): Date {
    const due = this.dueSlot(now);
    if (due) return now;
    const today = this.slotOf(now);
    if (now < today) return today;
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return tomorrow;
  }

  isRunning(): boolean {
    return this.running !== null;
  }

  /** Starts a run in the background; false when one is already going. */
  runNow(trigger: 'schedule' | 'manual', options: { regenerateKeywords?: boolean } = {}): boolean {
    if (this.running) return false;
    const rc = this.config.recommend;
    this.running = runRecommendations(
      this.repo,
      {
        search: this.search,
        chat: this.chatClient(),
        now: this.deps.now,
        sleep: this.deps.sleep,
        log: (m) => this.log(m),
      },
      {
        trigger,
        count: rc.count,
        minLikes: rc.minLikes,
        authorMinItems: rc.authorMinItems,
        regenerateKeywords: options.regenerateKeywords,
      }
    )
      .then((result) => {
        this.log(
          `${trigger} run #${result.runId}: ${result.queryCount} searches, ${result.candidateCount} candidates, ` +
            `${result.picked} picked${result.usedAi ? ' by AI' : ''}${result.note ? ` (${result.note})` : ''}`
        );
        return result;
      })
      .catch((err: unknown) => {
        const msg =
          err instanceof NotEnoughVaultError ? err.message : err instanceof Error ? err.message : String(err);
        this.log(`${trigger} run failed: ${msg}`);
        return null;
      })
      .finally(() => {
        this.running = null;
      });
    return true;
  }

  /** Resolves when the current run (if any) is over. */
  async idle(): Promise<void> {
    await this.running;
  }

  start(): void {
    if (!this.enabled || this.timer) return;
    const failed = this.repo.recommendations.failStaleRuns(this.now().toISOString());
    if (failed > 0) this.log(`marked ${failed} interrupted run(s) as failed`);
    const tick = () => {
      if (this.running || !this.dueSlot()) return;
      this.runNow('schedule');
    };
    this.timer = setInterval(tick, TICK_MS);
    this.timer.unref?.();
    tick();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => null);
  }

  state(): RecommendationsState {
    return {
      enabled: this.enabled,
      disabledReason: this.config.recommend.disabledReason,
      aiEnabled: this.aiEnabled,
      running: this.isRunning(),
      scheduleTime: this.config.recommend.time,
      nextRunAt: this.enabled ? this.nextRunAt().toISOString() : null,
      lastRun: this.repo.recommendations.lastRun(),
      items: this.repo.recommendations.listCurrent(),
    };
  }
}
