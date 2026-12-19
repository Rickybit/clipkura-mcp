/** One fetchXThread call: its options, ports and total-time budget. */
import type { FetchXThreadOptions } from '../types.js';
import { DEFAULT_TOTAL_TIMEOUT_MS } from './constants.js';
import type { XThreadPorts } from './ports.js';

export interface XFetchRun {
  readonly options: FetchXThreadOptions;
  readonly ports: XThreadPorts;
  readonly startMs: number;
  readonly totalTimeoutMs: number;
  /** Wall-clock time (ms) by which the whole fetch should stop. */
  readonly deadline: number;
  /** Why earlier routes gave up ("X API: ..."); the route that answers lists them in its notes. */
  readonly handovers: string[];
  isTimedOut(): boolean;
  /** Time left for one request: at most cap, never below 1ms. */
  budgetMs(cap: number): number;
  elapsedMs(): number;
}

export function startRun(options: FetchXThreadOptions, ports: XThreadPorts): XFetchRun {
  const { clock } = ports;
  const startMs = clock.now();
  const totalTimeoutMs = options.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS;
  const deadline = startMs + totalTimeoutMs;
  return {
    options,
    ports,
    startMs,
    totalTimeoutMs,
    deadline,
    handovers: [],
    isTimedOut: () => clock.now() >= deadline,
    budgetMs: (cap) => Math.max(1, Math.min(cap, deadline - clock.now())),
    elapsedMs: () => clock.now() - startMs,
  };
}
