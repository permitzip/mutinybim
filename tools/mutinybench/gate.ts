import { readFileSync } from "node:fs";
import path from "node:path";
import { checkRunFolder } from "./check-run";
import { CONTROL_KINDS, controlAgent, controlGate, type ControlKind, type ControlProblem } from "./controls";
import { parseRequestSet, parseRunArgs, type RunOptions } from "./plan";
import { DEFAULT_OUT, DEFAULT_REQUESTS, runCommand } from "./runner";

/**
 * `gate controls`: runs every known-wrong control (controls.ts) on the
 * requests it targets, checks the runs, and fails when any control passes
 * any request. Each control's runs go to their own run folder,
 * `<out>/<gate-id>-<control>`, and can be read like any other.
 */

export const GATE_USAGE =
  "usage: npm run mutinybench -- gate controls [--controls <dir>] [--only <id,id>] [--task <task,task>] [--kinds <kind,kind>] [--requests <file.jsonl>] [--requests-label <text>] [--out <dir>] [--run-id <gate-id>] [--jobs N] [--time-limit <seconds>]";

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export async function gateControls(argv: readonly string[], log: (line: string) => void): Promise<number> {
  const rest = [...argv];
  let kinds: ControlKind[] = [...CONTROL_KINDS];
  const at = rest.indexOf("--kinds");
  if (at >= 0) {
    const named = (rest[at + 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const unknown = named.filter((k) => !(CONTROL_KINDS as readonly string[]).includes(k));
    if (named.length === 0 || unknown.length > 0) {
      log(`--kinds names controls: ${CONTROL_KINDS.join(", ")}. ${GATE_USAGE}`);
      return 2;
    }
    kinds = named as ControlKind[];
    rest.splice(at, 2);
  }
  const parsed = parseRunArgs(["--agent", "noop", ...rest]);
  if ("error" in parsed) {
    log(parsed.error.replace(/usage: .*$/, GATE_USAGE));
    return 2;
  }
  const gateId = parsed.runId ?? `controls-${stamp(new Date())}`;
  const outDir = path.resolve(parsed.out ?? DEFAULT_OUT);
  const requestsFile = path.resolve(parsed.requests ?? DEFAULT_REQUESTS);
  const tasks = new Map(parseRequestSet(readFileSync(requestsFile, "utf8")).map((r) => [r.id, r.task]));

  const passes: ControlProblem[] = [];
  const unchecked: ControlProblem[] = [];
  const lines: string[] = [];
  let faults = 0;
  for (const kind of kinds) {
    const options: RunOptions = { ...parsed, agent: controlAgent(kind), agentCommand: null, runId: `${gateId}-${kind}`, repeat: 1 };
    log(`— control ${kind}`);
    const code = await runCommand(options, log);
    if (code === 2) {
      // Nothing to run (no target in this selection) or the run was refused; the runner said why.
      lines.push(`${kind}: not run`);
      continue;
    }
    const results = checkRunFolder(path.join(outDir, options.runId as string), { requests: null, requestsLabel: null });
    const gate = controlGate(kind, results);
    faults += results.filter((r) => r.attribution !== "agent" && r.attribution !== "timeout").length;
    passes.push(...gate.passes);
    unchecked.push(...gate.unchecked);
    lines.push(`${kind}: ${results.length} runs, ${results.filter((r) => r.verdict === "fail").length} failed as they must, ${gate.passes.length} passed, ${gate.unchecked.length} with nothing checkable`);
  }
  log("");
  for (const line of lines) log(line);
  const byFamily = new Map<string, number>();
  for (const p of passes) byFamily.set(tasks.get(p.request_id) ?? "?", (byFamily.get(tasks.get(p.request_id) ?? "?") ?? 0) + 1);
  for (const p of passes) log(`GATE ${p.control} passes ${p.request_id} (${tasks.get(p.request_id)}): the checks that passed were ${p.passed.join(", ") || "none"}. A check is too loose, or the request set is wrong.`);
  for (const p of unchecked) log(`note: ${p.control} on ${p.request_id}: nothing could be checked, so the checks can't tell it from a right answer.`);
  if (faults > 0) log(`${faults} control runs met a harness or environment fault and say nothing; run the same command again to redo them.`);
  log(`Gate controls (${gateId}): ${passes.length === 0 ? "holds, every control failed every request it targets" : `${passes.length} control runs passed (${[...byFamily].map(([f, n]) => `${f} ${n}`).join(", ")})`}.`);
  return passes.length > 0 || faults > 0 ? 1 : 0;
}
