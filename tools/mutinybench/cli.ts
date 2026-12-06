/**
 * MutinyBench, the trace runner. Run on demand; not part of CI.
 *
 *   npm run mutinybench -- --agent noop                       every request, the agent that does nothing
 *   npm run mutinybench -- --agent reference --only RJ-01     one request, its reference script replayed
 *   npm run mutinybench -- --agent my-agent --agent-command '<shell command>' --repeat 3 --jobs 2
 *   npm run mutinybench -- report <run-id>                    write index.json and reader.html again
 *   npm run mutinybench -- read <run-id>                      open the reader and save notes to the run folder
 *   npm run mutinybench -- selftest <run-id>                  check a built-in agent's run against what it must do
 *   npm run mutinybench -- check <run-id> [--requests <file>] evaluate the drafted checks (diagnostic only; writes checks.json)
 *   npm run mutinybench -- feedback-report <study.json>     compare locally retained paired feedback metadata
 *   npm run mutinybench -- list [--requests <file.jsonl>]     the requests
 *
 * See README.md here.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { ECHO_REPLY } from "./agents/builtin";
import { checkReport, checkRunFolder } from "./check-run";
import { pairedFeedbackReport } from "./feedback-report";
import { RUN_USAGE, parseRequestSet, parseRunArgs, validFolderName, type BenchRequest } from "./plan";
import { attributionLine, readerData, serveReader, writeReader } from "./reader";
import type { RunSummary } from "./run-one";
import { DEFAULT_OUT, DEFAULT_REQUESTS, REPO_ROOT, readSummaries, runCommand } from "./runner";

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function runDirOf(args: readonly string[]): string | null {
  const outAt = args.indexOf("--out");
  const out = outAt >= 0 ? args[outAt + 1] : undefined;
  const runId = args.find((a, i) => !a.startsWith("--") && !(i > 0 && ["--out", "--port", "--requests"].includes(args[i - 1] as string)));
  if (!runId || !validFolderName(runId)) return null;
  const dir = path.join(path.resolve(out ?? DEFAULT_OUT), runId);
  return existsSync(path.join(dir, "manifest.json")) ? dir : null;
}

/**
 * What a built-in agent must leave behind, whatever the request. This checks
 * the runner, not an agent: if `noop` shows a changed model, the runner is
 * wrong. It is not a score and says nothing about a real agent.
 */
export function selftestProblems(agent: string, summaries: readonly RunSummary[], requests: readonly BenchRequest[]): string[] {
  const problems: string[] = [];
  for (const s of summaries) {
    const where = `${s.request_id}/${s.rep}`;
    const bad = (what: string) => problems.push(`${where}: ${what}`);
    if (s.attribution !== "agent") bad(`ended as ${s.attribution}${s.harness_fault ? ` (${s.harness_fault.stage}: ${s.harness_fault.message})` : ""}`);
    if (s.agent_exit && s.agent_exit.code !== 0) bad(`the agent exited with ${s.agent_exit.code}`);
    if (agent === "noop" || agent === "echo") {
      if (s.mcp.tool_calls !== 0) bad(`${s.mcp.tool_calls} tool calls were recorded, expected none`);
      if (s.flags.applied || s.flags.model_changed) bad("the model changed, and this agent touches nothing");
      if (agent === "noop" && s.reply.text !== "") bad("a reply was recorded, and this agent says nothing");
      if (agent === "echo" && s.reply.text.trim() !== ECHO_REPLY) bad(`the reply isn't the canned sentence: ${JSON.stringify(s.reply.text.slice(0, 80))}`);
    }
    if (agent.startsWith("reference")) {
      const request = requests.find((r) => r.id === s.request_id);
      const names = s.mcp.calls.map((c) => c.name);
      if (names[0] !== "bim_check_output" || names[1] !== "bim_run_script") bad(`the calls were ${names.join(" → ") || "none"}, expected bim_check_output → bim_run_script first`);
      if (s.mcp.tool_errors > 0 || s.mcp.unanswered_calls > 0) bad(`${s.mcp.tool_errors} tool errors, ${s.mcp.unanswered_calls} calls with no answer`);
      // A part script lands in the firm library, not the model: saved, and the model unchanged.
      const savedParts = s.mcp.calls.some((c) => c.name === "bim_save_part_type" && c.status === "saved");
      if (request?.applies_edit === true && !(s.flags.applied && (s.flags.model_changed || savedParts))) bad("the request set says this request ends in an applied edit, and nothing was applied");
      if (request?.applies_edit === false && (s.flags.applied || s.flags.model_changed)) bad("the request set says this request applies nothing, and the model changed");
      if (savedParts && s.flags.model_changed) bad("part types were saved to the library, and the model changed too");
      if (!savedParts && s.flags.applied !== s.flags.model_changed) bad(`applied is ${s.flags.applied} but model changed is ${s.flags.model_changed}`);
      if (!s.flags.replied) bad("no reply was recorded");
    }
  }
  return problems;
}

async function main(argv: readonly string[]): Promise<number> {
  const [first, ...rest] = argv;
  if (first === "feedback-report") {
    if (rest.length !== 1 || !rest[0]) {
      say("Usage: npm run mutinybench -- feedback-report <study.json>");
      return 2;
    }
    const input = statSync(rest[0]);
    if (!input.isFile() || input.size > 4_000_000) {
      say("Use a regular metadata JSON file no larger than 4 MB.");
      return 2;
    }
    say(JSON.stringify(pairedFeedbackReport(JSON.parse(readFileSync(rest[0], "utf8"))), null, 2));
    return 0;
  }
  if (first === "list") {
    const at = rest.indexOf("--requests");
    const requests = parseRequestSet(readFileSync(at >= 0 && rest[at + 1] ? path.resolve(rest[at + 1] as string) : DEFAULT_REQUESTS, "utf8"));
    for (const r of requests) say(`${r.id}\t${r.task}\t${r.model}${r.setup_script ? "+setup" : ""}\t${r.reference_script ? "ref" : "-"}\t${r.request.replace(/\s+/g, " ").slice(0, 100)}`);
    return 0;
  }
  if (first === "report" || first === "read" || first === "selftest" || first === "check") {
    const dir = runDirOf(rest);
    if (!dir) {
      say(`Name a run that exists: npm run mutinybench -- ${first} <run-id> [--out <dir>]. Runs are under ${DEFAULT_OUT}.`);
      return 2;
    }
    if (first === "report") {
      say(`Wrote ${writeReader(dir)}`);
      say(attributionLine(readerData(dir)));
      return 0;
    }
    if (first === "check") {
      const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as { agent_name: string; agent_builtin: boolean; request_set: { file: string } };
      const at = rest.indexOf("--requests");
      const requestsFile = at >= 0 && rest[at + 1] ? path.resolve(rest[at + 1] as string) : null;
      const set = requestsFile ? (parseRequestSet(readFileSync(requestsFile, "utf8")) as unknown as Record<string, unknown>[]) : null;
      const results = checkRunFolder(dir, { requests: set, requestsLabel: requestsFile ? path.relative(REPO_ROOT, requestsFile).split(path.sep).join("/") : null });
      const lines = new Map<string, Record<string, unknown>>();
      for (const r of results) {
        const trace = path.join(dir, r.request_id, String(r.rep), "trace.jsonl");
        const first = readFileSync(trace, "utf8").split("\n")[0] ?? "{}";
        lines.set(r.request_id, set?.find((x) => x.id === r.request_id) ?? ((JSON.parse(first) as { request?: Record<string, unknown> }).request ?? {}));
      }
      const report = checkReport(results, { name: manifest.agent_name, builtin: manifest.agent_builtin }, lines);
      for (const line of report.lines) say(line);
      writeReader(dir);
      return report.gateProblems.length > 0 ? 1 : 0;
    }
    if (first === "selftest") {
      const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as { agent_name: string; agent_builtin: boolean; request_set: { file: string } };
      if (!manifest.agent_builtin) {
        say("selftest checks the runner with a built-in agent's run (noop, echo, reference). This run used another agent.");
        return 2;
      }
      const summaries = readSummaries(dir);
      const requestFile = path.resolve(REPO_ROOT, manifest.request_set.file);
      const problems = selftestProblems(manifest.agent_name, summaries, parseRequestSet(readFileSync(requestFile, "utf8")));
      for (const p of problems) say(p);
      say(`${manifest.agent_name}: ${summaries.length} runs checked, ${problems.length} problems.`);
      return problems.length > 0 ? 1 : 0;
    }
    const portAt = rest.indexOf("--port");
    const serving = await serveReader(dir, portAt >= 0 ? Number(rest[portAt + 1]) || 0 : 0);
    say(`Reader: ${serving.url}   Notes are saved to ${path.join(dir, "notes.json")}. Stop with Ctrl+C.`);
    await new Promise<void>((resolve) => process.on("SIGINT", () => void serving.close().then(resolve)));
    return 0;
  }
  if (first === undefined || first === "--help" || first === "-h") {
    say(RUN_USAGE);
    say("Other commands: report <run-id>, read <run-id> [--port N], selftest <run-id>, check <run-id> [--requests <file.jsonl>], list [--requests <file.jsonl>], feedback-report <study.json>.");
    return first === undefined ? 2 : 0;
  }
  const options = parseRunArgs(first === "run" ? rest : argv);
  if ("error" in options) {
    say(options.error);
    return 2;
  }
  return runCommand(options);
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
      process.exit(1);
    },
  );
}
