import type { RunChecks } from "./check";
import type { RunSummary } from "./run-one";

/**
 * Repetitions: `--reps k` runs each request k times. One pass says little
 * about an agent that passes one time in three, so the report gives, per
 * request and per family (the request's `task`), how many of its k runs
 * passed and pass^k: whether all k did. A run that met a harness or
 * environment fault says nothing about the agent and is not counted.
 */

export interface RequestReps {
  readonly request_id: string;
  readonly family: string;
  /** Runs that count: the agent's own, or stopped at the time limit. */
  readonly k: number;
  readonly passes: number;
  /** All k passed (false when k is 0). */
  readonly pass_k: boolean;
  /** Runs left out: a harness or environment fault. */
  readonly not_counted: number;
}

export interface FamilyReps {
  readonly family: string;
  readonly requests: number;
  readonly runs: number;
  readonly passes: number;
  /** Requests whose every counted run passed. */
  readonly pass_k: number;
}

export const PASS_K_SCHEMA = "mutinybench.pass_k/1";

export interface PassK {
  readonly schema: typeof PASS_K_SCHEMA;
  /** The most repetitions any request has. */
  readonly k: number;
  readonly requests: readonly RequestReps[];
  readonly families: readonly FamilyReps[];
  readonly totals: { readonly requests: number; readonly runs: number; readonly passes: number; readonly pass_k: number };
}

const counted = (attribution: string) => attribution === "agent" || attribution === "timeout";

export function passK(results: readonly RunChecks[], familyOf: (id: string) => string): PassK {
  const ids = [...new Set(results.map((r) => r.request_id))];
  const requests: RequestReps[] = ids.map((id) => {
    const runs = results.filter((r) => r.request_id === id);
    const judged = runs.filter((r) => counted(r.attribution));
    const passes = judged.filter((r) => r.verdict === "pass").length;
    return { request_id: id, family: familyOf(id), k: judged.length, passes, pass_k: judged.length > 0 && passes === judged.length, not_counted: runs.length - judged.length };
  });
  const familyNames = [...new Set(requests.map((r) => r.family))];
  const families: FamilyReps[] = familyNames.map((family) => {
    const of = requests.filter((r) => r.family === family);
    return { family, requests: of.length, runs: of.reduce((n, r) => n + r.k, 0), passes: of.reduce((n, r) => n + r.passes, 0), pass_k: of.filter((r) => r.pass_k).length };
  });
  return {
    schema: PASS_K_SCHEMA,
    k: Math.max(0, ...requests.map((r) => r.k + r.not_counted)),
    requests,
    families,
    totals: { requests: requests.length, runs: requests.reduce((n, r) => n + r.k, 0), passes: requests.reduce((n, r) => n + r.passes, 0), pass_k: requests.filter((r) => r.pass_k).length },
  };
}

/** The lines `check` prints for the repetitions. */
export function passKLines(report: PassK): string[] {
  const lines: string[] = [];
  if (report.k > 1) {
    for (const r of report.requests) lines.push(`${r.request_id}\t${r.passes}/${r.k} passed\tpass^${r.k} ${r.pass_k ? "yes" : "no"}${r.not_counted ? `\t(${r.not_counted} runs not counted: a fault)` : ""}`);
  }
  for (const f of report.families) lines.push(`family ${f.family}: ${f.requests} requests, ${f.passes}/${f.runs} runs passed, pass^k on ${f.pass_k} of ${f.requests}`);
  const t = report.totals;
  lines.push(`Repetitions: k = ${report.k}. ${t.passes}/${t.runs} runs passed; pass^k (every run of a request passed) on ${t.pass_k} of ${t.requests} requests. Diagnostic only: no score.`);
  return lines;
}

/** The manifest's record of one repetition. */
export interface RepetitionRecord {
  readonly request_id: string;
  readonly rep: number;
  readonly attribution: string;
  readonly started_at: string;
  readonly ended_at: string;
  readonly wall_ms: number;
  readonly applied: boolean;
  readonly model_changed: boolean;
}

export function repetitionRecord(s: RunSummary): RepetitionRecord {
  return { request_id: s.request_id, rep: s.rep, attribution: s.attribution, started_at: s.started_at, ended_at: s.ended_at, wall_ms: s.wall_ms, applied: s.flags.applied, model_changed: s.flags.model_changed };
}

/** Every repetition on disk, in request then repetition order. */
export function repetitionRecords(summaries: readonly RunSummary[], order: readonly string[]): RepetitionRecord[] {
  const at = (id: string) => (order.indexOf(id) < 0 ? Number.MAX_SAFE_INTEGER : order.indexOf(id));
  return summaries.map(repetitionRecord).sort((a, b) => at(a.request_id) - at(b.request_id) || a.request_id.localeCompare(b.request_id) || a.rep - b.rep);
}
