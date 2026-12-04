import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { effectiveAttribution } from "./attribution";
import { artifactExpectations, checkArtifacts } from "./artifacts";
import { CHECKS_SCHEMA, counts, evaluateRun, noopGateProblems, referenceGateProblems, verdictOf, type CallFact, type CheckItem, type RunChecks } from "./check";
import type { RunSummary } from "./run-one";

/**
 * `check <run-id>`: the drafted checks of each run in a run folder,
 * evaluated by check.ts, written to `checks.json` next to each run's
 * summary. Diagnostic only: it changes no summary and scores nothing.
 */

type Event = Record<string, unknown>;

function readEvents(file: string): Event[] {
  if (!existsSync(file)) return [];
  const out: Event[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as Event);
    } catch {
      // A torn last line in an interrupted trace.
    }
  }
  return out;
}

/** Every tool call with its arguments and its answer, in order. */
export function callFacts(events: readonly Event[]): CallFact[] {
  const starts = new Map<string, number>();
  const calls: CallFact[] = [];
  events.forEach((event, order) => {
    const id = String(event.call_id);
    if (event.type === "tool_call_start") {
      starts.set(id, calls.length);
      calls.push({ seq: Number(event.seq), name: String(event.name), arguments: event.arguments ?? {}, status: null, result: null, start_order: order });
    } else if (event.type === "tool_call_end") {
      const index = starts.get(id);
      const start = index === undefined ? undefined : calls[index];
      if (start && index !== undefined) {
        starts.delete(id);
        calls[index] = { ...start, status: typeof event.status === "string" ? event.status : null, result: event.result ?? null, is_error: event.is_error === true, end_order: order };
      }
    }
  });
  return calls;
}

function readJson(file: string): unknown {
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

export interface CheckRunOptions {
  /** A request set whose lines replace the ones the runs were started with, by id; ids it lacks keep the trace's line. */
  readonly requests: readonly Record<string, unknown>[] | null;
  readonly requestsLabel: string | null;
}

/** Checks one run folder. Pure apart from reading the run's files. */
export function checkRun(runDir: string, requestDir: string, options: CheckRunOptions): RunChecks | null {
  const summaryFile = path.join(requestDir, "summary.json");
  if (!existsSync(summaryFile)) return null;
  const summary = JSON.parse(readFileSync(summaryFile, "utf8")) as RunSummary;
  const events = readEvents(path.join(requestDir, "trace.jsonl"));
  const start = events.find((e) => e.type === "run_start");
  const fromTrace = (start?.request ?? null) as Record<string, unknown> | null;
  const fromSet = options.requests?.find((r) => r.id === summary.request_id) ?? null;
  const request = fromSet ?? fromTrace ?? {};
  const model = String(request.model ?? summary.request.model);
  const setup = request.setup_script ?? summary.request.setup_script;
  const baseFile = path.join(runDir, "_models", `${setup ? `${model}+setup-${summary.request_id}` : model}.model.json`);
  const artifactItems = checkArtifacts(requestDir, artifactExpectations(request.artifact_expectations), summary.artifacts);
  const modelItems = evaluateRun({
    request,
    base: readJson(baseFile) as never,
    after: readJson(path.join(requestDir, "model-after.json")) as never,
    diff: summary.model.diff,
    calls: callFacts(events),
    reply: summary.reply.text,
  });
  if (request.require_unchanged_model === true) {
    const diff = summary.model.diff;
    const item = { id: "model.unchanged", on: "model_diff", group: "nothing_else_changed", text: "The complete saved model and revision are unchanged." } as const;
    const evidence = diff && summary.model.before_fp && summary.model.after_fp;
    const changed = evidence && (diff.any_change || diff.revision[0] !== diff.revision[1] || summary.model.before_fp !== summary.model.after_fp);
    modelItems.push({
      ...item,
      status: !evidence ? "unchecked" : changed ? "fail" : "pass",
      reason: !evidence ? "The before and after models were not both captured." : changed ? "The model or its saved revision changed." : "The saved revision and the full model fingerprint match.",
    } satisfies CheckItem);
  }
  const items = [...modelItems, ...artifactItems];
  const ordinaryVerdict = verdictOf(items);
  const requiredUnread = artifactItems.some((item) => item.status === "unchecked") ||
    modelItems.some((item) => item.status === "unchecked" && (item.id === "model.unchanged" ||
      (artifactItems.length > 0 && item.group === "nothing_else_changed")));
  return {
    schema: CHECKS_SCHEMA,
    run_id: summary.run_id,
    request_id: summary.request_id,
    rep: summary.rep,
    checks_from: fromSet ? (options.requestsLabel ?? "request set") : "trace",
    attribution: effectiveAttribution(summary, events).attribution,
    verdict: ordinaryVerdict !== "fail" && requiredUnread ? "unchecked" : ordinaryVerdict,
    counts: counts(items),
    items,
  };
}

/** Checks every run in a run folder and writes each `checks.json`. */
export function checkRunFolder(runDir: string, options: CheckRunOptions): RunChecks[] {
  const results: RunChecks[] = [];
  for (const entry of readdirSync(runDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name.startsWith("_")) continue;
    for (const rep of readdirSync(path.join(runDir, entry.name)).sort((a, b) => Number(a) - Number(b))) {
      const dir = path.join(runDir, entry.name, rep);
      const result = checkRun(runDir, dir, options);
      if (!result) continue;
      writeFileSync(path.join(dir, "checks.json"), `${JSON.stringify(result, null, 2)}\n`);
      results.push(result);
    }
  }
  return results;
}

/** The lines `check` prints: one per run, then the totals and, for a built-in agent, its gate. */
export function checkReport(results: readonly RunChecks[], agent: { readonly name: string; readonly builtin: boolean }, requests: ReadonlyMap<string, Record<string, unknown>>): { readonly lines: string[]; readonly gateProblems: string[] } {
  const lines = results.map((r) => {
    const reasons = r.items.filter((i) => i.status === "fail").map((i) => `${i.id}: ${i.reason}`);
    return `${r.request_id}/${r.rep}\t${r.verdict.toUpperCase()}\t${r.counts.pass} pass, ${r.counts.fail} fail, ${r.counts.unchecked} unchecked${r.attribution !== "agent" ? `\t[${r.attribution}]` : ""}${reasons.length ? `\t${reasons.join(" | ").slice(0, 400)}` : ""}`;
  });
  const by = (v: string) => results.filter((r) => r.verdict === v).length;
  const items = results.flatMap((r) => r.items);
  lines.push(`${results.length} runs: ${by("pass")} pass, ${by("fail")} fail, ${by("unchecked")} with nothing checkable. ${items.length} checks: ${items.filter((i) => i.status === "pass").length} pass, ${items.filter((i) => i.status === "fail").length} fail, ${items.filter((i) => i.status === "unchecked").length} unchecked. Diagnostic only: no score.`);
  let gateProblems: string[] = [];
  if (agent.builtin && agent.name.startsWith("reference")) gateProblems = referenceGateProblems(results);
  else if (agent.builtin && agent.name === "noop") gateProblems = noopGateProblems(results, requests);
  if (agent.builtin && (agent.name.startsWith("reference") || agent.name === "noop")) {
    lines.push(...gateProblems.map((p) => `GATE ${p}`));
    lines.push(`Gate for the ${agent.name} agent (${agent.name === "noop" ? "every request whose do_nothing_passes is false must fail" : "every check that could be read must pass; checks on the reply's wording don't apply, its reply is the script's raw report"}): ${gateProblems.length === 0 ? "holds" : `${gateProblems.length} problems`}.`);
  }
  return { lines, gateProblems };
}
