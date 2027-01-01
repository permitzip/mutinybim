// SPDX-License-Identifier: Apache-2.0

// Only names in this list can reach the log. Never bucket by user, model, URL or arbitrary tool name.
const operations = new Set([
  "GET /healthz", "GET /m", "socket upgrade", "model message hello", "model message command",
  "tool bim_model_summary", "tool bim_query_elements", "tool bim_run_script",
  "model read wait", "model file read", "model file encode", "model file install",
]);
const boundsMs = [10, 25, 50, 100, 250, 500, 1000, 2000, 4000, 8000, 15000, 30000];
const windowMs = 60_000;

interface Distribution {
  counts: number[];
  maxMs: number;
}

/** One fixed-size distribution per operation, with an extra bucket above the last boundary. */
export class WebLatency {
  private readonly samples = new Map<string, Distribution>();
  private since: number;
  private readonly build: string | null;

  constructor(now: number, build: string | undefined) {
    this.since = now;
    this.build = build && /^(?:[a-f0-9]{12}|[a-f0-9]{40})$/.test(build) ? build : null;
  }

  record(operation: string, ms: number): void {
    if (!operations.has(operation) || !Number.isFinite(ms) || ms < 0) return;
    let sample = this.samples.get(operation);
    if (!sample) {
      sample = { counts: Array.from({ length: boundsMs.length + 1 }, () => 0), maxMs: 0 };
      this.samples.set(operation, sample);
    }
    const first = boundsMs.findIndex(upper => ms <= upper);
    const index = first < 0 ? boundsMs.length : first;
    sample.counts[index] = (sample.counts[index] ?? 0) + 1;
    sample.maxMs = Math.max(sample.maxMs, Math.ceil(ms));
  }

  flush(now: number, final = false): void {
    const elapsedMs = Math.round(now - this.since);
    if (!final && elapsedMs < windowMs) return;
    this.since = now;
    for (const [operation, { counts, maxMs }] of this.samples) {
      console.log("[mutinybim-web] latency", JSON.stringify({ build: this.build, elapsedMs, operation, boundsMs, counts, maxMs }));
    }
    this.samples.clear();
  }
}

// Shares the lifetime and tick of the server's existing event-loop watcher.
let current: WebLatency | undefined;
export function watchWebLatency(now: number) {
  const window = new WebLatency(now, process.env.MUTINYBIM_BUILD);
  current = window;
  return {
    tick: (at: number) => window.flush(at),
    stop() {
      if (current === window) current = undefined;
      window.flush(performance.now(), true);
    },
  };
}

export function elapsedWebTime(operation: string, since: number): void {
  current?.record(operation, performance.now() - since);
}
