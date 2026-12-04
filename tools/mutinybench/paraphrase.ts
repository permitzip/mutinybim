import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { RunChecks } from "./check";
import { checkRun, type CheckRunOptions } from "./check-run";
import { parseRequestSet } from "./plan";

/**
 * Paraphrase comparison: the same request asked in other words should score
 * the same. The request set's history already rewords part of it (v2 to v3:
 * AR-01 and CK-02 pinned their measurements, FR-13 was reframed; see
 * `requests/rewordings.json`), so two run folders made on two versions give
 * a reworded copy of those requests. This puts their scores side by side,
 * with the requests whose text didn't change as the noise floor: what
 * differs between two runs of the very same words.
 *
 * Read-only: checks are evaluated in memory and nothing is written to either
 * run folder.
 */

export type Relation = "reworded" | "different_request" | "same_text" | "text_differs";

/** A curated note on a request whose text changed between versions. */
export interface Rewording {
  readonly id: string;
  /** The id in the other set, when it differs (a paraphrase kept under its own id). */
  readonly other_id?: string;
  readonly from: string;
  readonly to: string;
  /** "reworded": the same ask in other words. "different_request": the id was reused for another ask; not a paraphrase. */
  readonly relation: "reworded" | "different_request";
  readonly note: string;
}

export interface RunSide {
  readonly request_id: string;
  readonly text: string;
  readonly k: number;
  readonly passes: number;
  readonly verdicts: readonly string[];
  /** Runs left out: a harness or environment fault says nothing about the wording. */
  readonly not_counted: number;
}

export interface PairRow {
  readonly a_id: string;
  readonly b_id: string;
  readonly relation: Relation;
  readonly note: string;
  readonly a: RunSide;
  readonly b: RunSide;
}

const counted = (r: RunChecks) => r.attribution === "agent" || r.attribution === "timeout";

/** Every run's checks in a run folder, in memory, with each request's text from its trace. */
export function readRunChecks(runDir: string, options: CheckRunOptions): { readonly checks: RunChecks[]; readonly texts: Map<string, string> } {
  const checks: RunChecks[] = [];
  const texts = new Map<string, string>();
  for (const entry of readdirSync(runDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name.startsWith("_")) continue;
    for (const rep of readdirSync(path.join(runDir, entry.name)).sort((a, b) => Number(a) - Number(b))) {
      const dir = path.join(runDir, entry.name, rep);
      const result = checkRun(runDir, dir, options);
      if (!result) continue;
      checks.push(result);
      const trace = path.join(dir, "trace.jsonl");
      if (!texts.has(result.request_id) && existsSync(trace)) {
        const start = JSON.parse(readFileSync(trace, "utf8").split("\n")[0] ?? "{}") as { request?: { request?: unknown } };
        if (typeof start.request?.request === "string") texts.set(result.request_id, start.request.request);
      }
    }
  }
  return { checks, texts };
}

function side(id: string, checks: readonly RunChecks[], texts: ReadonlyMap<string, string>): RunSide {
  const all = checks.filter((r) => r.request_id === id);
  const runs = all.filter(counted);
  return { request_id: id, text: texts.get(id) ?? "", k: runs.length, passes: runs.filter((r) => r.verdict === "pass").length, verdicts: runs.map((r) => r.verdict), not_counted: all.length - runs.length };
}

/**
 * Pairs the two runs' requests: by id, and by `other_id` for a curated
 * paraphrase kept under another id. A pair whose texts are the same is the
 * noise floor; one whose texts differ is labelled by `rewordings`, or
 * "text_differs" when nobody has said what the change was.
 */
export function pairRuns(a: { checks: readonly RunChecks[]; texts: ReadonlyMap<string, string> }, b: { checks: readonly RunChecks[]; texts: ReadonlyMap<string, string> }, rewordings: readonly Rewording[]): PairRow[] {
  const rows: PairRow[] = [];
  const aIds = [...new Set(a.checks.map((r) => r.request_id))];
  const bIds = new Set(b.checks.map((r) => r.request_id));
  for (const aId of aIds) {
    const curated = rewordings.find((w) => w.id === aId);
    const bId = curated?.other_id ?? aId;
    if (!bIds.has(bId)) continue;
    const left = side(aId, a.checks, a.texts);
    const right = side(bId, b.checks, b.texts);
    const sameText = left.text.replace(/\s+/g, " ").trim() === right.text.replace(/\s+/g, " ").trim();
    const relation: Relation = sameText ? "same_text" : (curated?.relation ?? "text_differs");
    rows.push({ a_id: aId, b_id: bId, relation, note: sameText ? "" : (curated?.note ?? ""), a: left, b: right });
  }
  const order: Relation[] = ["reworded", "text_differs", "different_request", "same_text"];
  return rows.sort((x, y) => order.indexOf(x.relation) - order.indexOf(y.relation) || x.a_id.localeCompare(y.a_id));
}

/** Passes over counted runs, on the pairs with counted runs on both sides only, so both sides cover the same requests. */
const rate = (rows: readonly PairRow[], which: "a" | "b") => {
  const both = rows.filter((r) => r.a.k > 0 && r.b.k > 0);
  return `${both.reduce((n, r) => n + r[which].passes, 0)}/${both.reduce((n, r) => n + r[which].k, 0)}`;
};

/** The side-by-side table and the summary lines. */
export function paraphraseLines(rows: readonly PairRow[], labels: { readonly a: string; readonly b: string }, showSame: boolean): string[] {
  const lines: string[] = [];
  const cell = (s: RunSide) => (s.k === 0 ? `not counted (${s.not_counted} runs met a fault)` : `${s.passes}/${s.k} pass${s.k > 1 ? "" : ` (${s.verdicts[0]})`}${s.not_counted ? `, ${s.not_counted} not counted` : ""}`);
  lines.push(`pair\trelation\t${labels.a}\t${labels.b}\tnote`);
  for (const r of rows) {
    if (r.relation === "same_text" && !showSame) continue;
    lines.push(`${r.a_id === r.b_id ? r.a_id : `${r.a_id} / ${r.b_id}`}\t${r.relation}\t${cell(r.a)}\t${cell(r.b)}\t${r.note}`);
  }
  const of = (rel: Relation) => rows.filter((r) => r.relation === rel);
  const differ = (rs: readonly PairRow[]) => rs.filter((r) => r.a.k > 0 && r.b.k > 0 && r.a.passes / r.a.k !== r.b.passes / r.b.k).length;
  const reworded = [...of("reworded"), ...of("text_differs")];
  const usable = (rs: readonly PairRow[]) => rs.filter((r) => r.a.k > 0 && r.b.k > 0).length;
  lines.push(
    `Reworded (${reworded.length} pairs, ${usable(reworded)} with counted runs on both sides): ${labels.a} ${rate(reworded, "a")} runs passed, ${labels.b} ${rate(reworded, "b")}; the score moved on ${differ(reworded)}.`,
    `Same text (${of("same_text").length} pairs, ${usable(of("same_text"))} with counted runs on both sides: the noise floor): ${labels.a} ${rate(of("same_text"), "a")}, ${labels.b} ${rate(of("same_text"), "b")}; the score moved on ${differ(of("same_text"))}.`,
  );
  if (of("different_request").length > 0) lines.push(`Left out of both: ${of("different_request").map((r) => r.a_id).join(", ")} (the id was reused for another request).`);
  lines.push("Diagnostic only: with this few pairs, a difference is a lead to read in the traces, not a measurement.");
  return lines;
}

export const PARAPHRASE_USAGE =
  "usage: npm run mutinybench -- paraphrase <run-a> <run-b> [--out <dir>] [--requests <file.jsonl>] [--rewordings <file.json>] [--all]\n" +
  "  <run-a>, <run-b>: run ids under --out (default .mutinybench/runs), or paths to run folders. --requests: score both runs with the same checks, so only the wording differs. --all: list the same-text pairs too.";

/** A run id under `out`, or a path to a run folder. */
export function runFolderOf(arg: string, out: string): string | null {
  for (const dir of [path.resolve(arg), path.join(out, arg)]) if (existsSync(path.join(dir, "manifest.json"))) return dir;
  return null;
}

/** `paraphrase <run-a> <run-b>`: the side-by-side report. Writes nothing. */
export function paraphraseCommand(argv: readonly string[], defaults: { readonly out: string; readonly rewordings: string }, say: (line: string) => void): number {
  const positional: string[] = [];
  let out = defaults.out;
  let requestsFile: string | null = null;
  let rewordingsFile = defaults.rewordings;
  let all = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    const value = () => argv[++i];
    if (arg === "--out") out = path.resolve(value() ?? "");
    else if (arg === "--requests") requestsFile = path.resolve(value() ?? "");
    else if (arg === "--rewordings") rewordingsFile = path.resolve(value() ?? "");
    else if (arg === "--all") all = true;
    else if (arg.startsWith("--")) {
      say(`Unknown option ${arg}. ${PARAPHRASE_USAGE}`);
      return 2;
    } else positional.push(arg);
  }
  if (positional.length !== 2) {
    say(PARAPHRASE_USAGE);
    return 2;
  }
  const dirs = positional.map((p) => runFolderOf(p, out));
  const missing = positional.filter((_p, i) => dirs[i] === null);
  if (missing.length > 0) {
    say(`No run folder ${missing.join(", ")} (looked for a manifest.json there and under ${out}). ${PARAPHRASE_USAGE}`);
    return 2;
  }
  const set = requestsFile ? (parseRequestSet(readFileSync(requestsFile, "utf8")) as unknown as Record<string, unknown>[]) : null;
  const options: CheckRunOptions = { requests: set, requestsLabel: requestsFile ? path.basename(requestsFile) : null };
  const rewordings = existsSync(rewordingsFile) ? ((JSON.parse(readFileSync(rewordingsFile, "utf8")) as { rewordings?: Rewording[] }).rewordings ?? []) : [];
  const [a, b] = dirs.map((d) => readRunChecks(d as string, options)) as [ReturnType<typeof readRunChecks>, ReturnType<typeof readRunChecks>];
  const labels = { a: path.basename(dirs[0] as string), b: path.basename(dirs[1] as string) };
  say(`Checks: ${requestsFile ? `${path.basename(requestsFile)} on both runs` : "each run's own request lines (give --requests to score both with the same checks)"}.`);
  for (const line of paraphraseLines(pairRuns(a, b, rewordings), labels, all)) say(line);
  return 0;
}
