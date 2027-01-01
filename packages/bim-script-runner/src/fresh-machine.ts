/**
 * Scripts on a machine of their own: a hosting provider starts one machine
 * for each run, the runner's files run the script there, and the machine
 * ends with the run. For a host that can't use Docker or bubblewrap itself.
 *
 * The provider's adapter (`StartScriptMachine`, such as `vercelSandboxes`)
 * starts a machine from the image `packages/bim-script-runner/Dockerfile`
 * builds, with its network off. That machine must be isolated from every
 * other customer's and from the host, as a microVM or a sealed container is.
 * This runner does the same with each:
 *
 * - The script runs as nobody (65534), with no Linux capabilities, no way to
 *   gain any and an empty environment, inside the runner's own caps and
 *   Node's permission model.
 * - A machine that already ran something is refused.
 * - Before the first run one machine is checked (`availability`). If it
 *   reaches the internet or finds a name's address, sees a setting, keeps a privilege, is short of
 *   memory or can't see the runner, scripts are refused, not run unsealed.
 *   Later machines aren't checked again, and the check can't see a private
 *   network or a name server that answers "no such name": the adapter must
 *   ask for no network each time.
 */
import { z } from "zod";
import { RUNNER_CONTRACT, type DiscoveryRequest, type RunnerLimits, type ScriptRunRequest, type ScriptRunResult, type ScriptRunner } from "@permitzip/bim-script";
import { CONTAINER_NODE, CONTAINER_RUNNER_DIR, THROWN_WORDS, UNREADABLE_THROW, containerMemoryMb } from "./container";
import { SCRIPT_CHILD_FILE, SCRIPT_RUNNER_FILE } from "./protocol";
import { requestFileFor, resultFromAnswer } from "./result";

/** One machine, started for one script and ended after it. */
export interface ScriptMachine {
  /** Writes one file any user of the machine can read. */
  write(path: string, content: string, signal: AbortSignal): Promise<void>;
  /** Runs one command, passing on what it prints as it comes. The exit code; rejects when the command couldn't run. */
  run(command: readonly string[], options: { readonly signal: AbortSignal; readonly timeoutMs: number; readonly onOutput: (text: string) => void }): Promise<number>;
  /** Ends the machine and everything on it. */
  end(): Promise<unknown>;
}

/**
 * Starts one new machine with no network at all, private ones and name servers included. If it fails after the machine started, it ends the machine. `signal`:
 * nobody waits for the machine any more. One that still arrives is ended, so don't drop a start that can't be taken back. It must end by itself after `lifetimeMs`, in case the host stops before it can end it.
 */
export type StartScriptMachine = (options: { readonly memoryMb: number; readonly lifetimeMs: number; readonly signal: AbortSignal }) => Promise<ScriptMachine>;

export interface FreshMachineScriptRunnerOptions {
  /** The runner's id in results and logs, such as `vercel-sandbox`. */
  readonly id: string;
  readonly start: StartScriptMachine;
  /** The run's caps, no larger than the kit's `RUNNER_CONTRACT` (default: the contract). */
  readonly limits?: RunnerLimits;
  /** How long a failed check stands before another machine is tried (default 1 minute). */
  readonly recheckAfterMs?: number;
}

export type FreshMachineAvailability = { readonly ok: true } | { readonly ok: false; readonly reason: string };

const REQUEST = "/tmp/request.json";
/** Starting a machine, over the script's own time. */
const START_ALLOWANCE_MS = 60_000;
const PROBE_MS = 15_000;
const END_WAIT_MS = 30_000;
/** How long a run's answer waits for its machine to end. A serverless host may freeze once it has answered. */
const ANSWER_WAIT_MS = 5_000;
const NOBODY = "65534";
const USED_EXIT = 97;
/** 128 + SIGKILL. */
const KILLED_EXIT = 137;

/**
 * Starts node as nobody, with nothing of the machine's environment. `mkdir`
 * fails on a machine that ran this before. setpriv is in the runner image; it
 * may change the user only when the provider starts commands as root.
 */
const SEAL = [
  `mkdir /tmp/mutinybim-script-ran || exit ${USED_EXIT}`,
  'ulimit -c 0 && ulimit -n 256 && ulimit -t "$1" || exit 1',
  "shift",
  `if [ "$(id -u)" = 0 ]; then set -- --reuid=${NOBODY} --regid=${NOBODY} --clear-groups --bounding-set=-all "$@"; fi`,
  'exec /usr/bin/setpriv --no-new-privs --inh-caps=-all "$@"',
].join("\n");

/** What a machine is checked with: it prints one line, `machineReportSchema`. */
const PROBE = [
  "const os = require('node:os'), fs = require('node:fs'), net = require('node:net'), dns = require('node:dns');",
  "const status = fs.readFileSync('/proc/self/status', 'utf8');",
  // The internet over IPv4 and IPv6, and the address where clouds keep a machine's own credentials.
  "const places = [['1.1.1.1', 53], ['1.1.1.1', 443], ['2606:4700:4700::1111', 443], ['169.254.169.254', 80]];",
  "const reach = ([host, port]) => new Promise((done) => { const s = net.connect({ host, port, timeout: 3000 }); s.on('connect', () => { s.destroy(); done(host); }); s.on('error', () => done('')); s.on('timeout', () => { s.destroy(); done(''); }); });",
  "const name = new Promise((done) => { setTimeout(() => done(''), 3000); dns.lookup('example.com', (err) => done(err ? '' : 'example.com')); });",
  "Promise.all([...places.map(reach), name]).then((all) => {",
  "let request = false; try { request = fs.readFileSync(process.argv[1], 'utf8') === '{}'; } catch {}",
  `const runner = ['${SCRIPT_RUNNER_FILE}', '${SCRIPT_CHILD_FILE}', '${SCRIPT_CHILD_FILE}.bundle'].every((f) => fs.existsSync('${CONTAINER_RUNNER_DIR}/' + f));`,
  "const memoryMb = Math.floor(Math.min(os.totalmem(), process.constrainedMemory() || Infinity) / 1048576);",
  "process.stdout.write(JSON.stringify({ reached: [...new Set(all.filter(Boolean))], env: Object.keys(process.env), uid: process.getuid(), capEff: (/^CapEff:\\s*([0-9a-f]+)/m.exec(status) || [])[1] || '', noNewPrivs: /^NoNewPrivs:\\s*1/m.test(status), memoryMb, runner, request }) + '\\n', () => process.exit(0));",
  "});",
].join(" ");

const machineReportSchema = z.object({
  /** Addresses and names outside the machine it could reach. */
  reached: z.array(z.string()),
  env: z.array(z.string()),
  uid: z.number().int(),
  capEff: z.string(),
  noNewPrivs: z.boolean(),
  memoryMb: z.number(),
  runner: z.boolean(),
  request: z.boolean(),
});

/** What the check found on a machine. */
export type ScriptMachineReport = z.infer<typeof machineReportSchema>;

/** Why a machine isn't fit to run scripts, or null when it is. */
export function machineProblem(report: ScriptMachineReport, memoryMb: number): string | null {
  if (report.reached.length > 0) return `the script machine has a network (it reached ${report.reached.join(", ")})`;
  if (report.env.length > 0) return `the script machine sees settings (${report.env.join(", ")})`;
  if (report.uid !== Number(NOBODY)) return `the script machine runs scripts as a real user (uid ${report.uid})`;
  if (!/^0+$/.test(report.capEff)) return `the script machine keeps Linux capabilities (${report.capEff || "unknown"})`;
  if (!report.noNewPrivs) return "the script machine can gain privileges (no-new-privileges is off)";
  // The kernel keeps a little of the memory a machine is sold with.
  if (report.memoryMb < memoryMb * 0.9) return `the script machine has ${report.memoryMb} MB of memory; a script needs one with ${memoryMb} MB`;
  if (!report.runner) return `the script machine can't see the runner (${CONTAINER_RUNNER_DIR}/${SCRIPT_RUNNER_FILE}); start it from the image packages/bim-script-runner/Dockerfile builds`;
  if (!report.request) return "the script machine can't read its request file";
  return null;
}

type Answer = { readonly line: string } | { readonly failed: string; readonly code?: number };

const words = (caught: unknown) => (THROWN_WORDS.safeParse(caught).data ?? UNREADABLE_THROW).slice(0, 300);

/** Runs each script on a machine of its own (see the top of this file). It keeps no queue: the host limits how many run at once. */
export class FreshMachineScriptRunner implements ScriptRunner {
  readonly id: string;
  readonly limits: RunnerLimits;
  private readonly problem: string | null;
  private probed: { readonly at: number; readonly answer: FreshMachineAvailability } | null = null;
  private probing: Promise<FreshMachineAvailability> | null = null;

  constructor(private readonly options: FreshMachineScriptRunnerOptions) {
    this.id = options.id;
    const limits = (this.limits = options.limits ?? RUNNER_CONTRACT);
    const over = (["memoryMb", "wallMs", "outputBytes"] as const).filter((cap) => !(limits[cap] > 0 && limits[cap] <= RUNNER_CONTRACT[cap]));
    this.problem = over.length > 0 ? `the run's limits must be above 0 and no larger than the kit's contract (${over.map((cap) => `${cap} ${limits[cap]}, at most ${RUNNER_CONTRACT[cap]}`).join("; ")})` : null;
  }

  /** Whether scripts can run here: one machine is checked, and another after `recheckAfterMs` when it failed. */
  availability(): Promise<FreshMachineAvailability> {
    if (this.problem) return Promise.resolve({ ok: false, reason: this.problem });
    const cached = this.probed;
    if (cached && (cached.answer.ok || Date.now() - cached.at < (this.options.recheckAfterMs ?? 60_000))) return Promise.resolve(cached.answer);
    this.probing ??= this.probe()
      .then((answer) => {
        this.probed = { at: Date.now(), answer };
        // stderr: a tool server on stdio uses stdout for its protocol.
        console.error(answer.ok ? `[script-runner] the ${this.id} machine is sealed; each script runs on one of its own` : `[script-runner] scripts are off: ${answer.reason}`);
        return answer;
      })
      .finally(() => {
        this.probing = null;
      });
    return this.probing;
  }

  private async probe(): Promise<FreshMachineAvailability> {
    const answer = await this.onNewMachine("{}", ["-e", PROBE, REQUEST], PROBE_MS, this.limits);
    if ("failed" in answer) return { ok: false, reason: answer.failed };
    let printed: unknown;
    try {
      printed = JSON.parse(answer.line);
    } catch {
      printed = null;
    }
    const report = machineReportSchema.safeParse(printed);
    if (!report.success) return { ok: false, reason: "the script machine's check printed something unexpected" };
    const problem = machineProblem(report.data, containerMemoryMb(this.limits));
    return problem ? { ok: false, reason: problem } : { ok: true };
  }

  discover(request: DiscoveryRequest): Promise<ScriptRunResult> {
    return this.run(request);
  }

  /** Runs one script, or one lookup as a script machine takes them. */
  async run(request: ScriptRunRequest | DiscoveryRequest): Promise<ScriptRunResult> {
    const started = performance.now();
    const ms = () => Math.round(performance.now() - started);
    const ready = await this.availability();
    if (!ready.ok) return { ok: false, code: "runner_error", message: ready.reason, ms: ms() };
    const file = requestFileFor(request, this.limits);
    let content: string;
    try {
      content = JSON.stringify(file);
    } catch (caught) {
      return { ok: false, code: "runner_error", message: `the script's request can't be written as JSON (${words(caught)})`, ms: ms() };
    }
    const answer = await this.onNewMachine(content, [`${CONTAINER_RUNNER_DIR}/${SCRIPT_RUNNER_FILE}`, REQUEST], file.limits.wallMs + 15_000, file.limits);
    if ("line" in answer) return resultFromAnswer(request, answer.line, ms, "machine");
    // Most often by the kernel, because the machine ran out of memory.
    if (answer.code === KILLED_EXIT) return { ok: false, code: "cap_memory", message: "the script was killed, most often because it used more memory than its machine has", ms: ms() };
    return { ok: false, code: "runner_error", message: answer.failed, ms: ms() };
  }

  /** Runs node once on a new machine and ends the machine, whatever happens. The first line it prints, or why there wasn't one. */
  private async onNewMachine(content: string, nodeArgs: readonly string[], runMs: number, limits: RunnerLimits): Promise<Answer> {
    const waitMs = START_ALLOWANCE_MS + runMs;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A provider's client may ignore the signal, so every step is also raced against the time.
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error(`no answer within ${Math.round(waitMs / 1000)} s`);
        reject(err);
        stop.abort(err);
      }, waitMs);
    });
    let starting: Promise<ScriptMachine> | undefined;
    let machine: ScriptMachine | undefined;
    try {
      starting = this.options.start({ memoryMb: containerMemoryMb(this.limits), lifetimeMs: waitMs + END_WAIT_MS, signal: stop.signal });
      machine = await Promise.race([starting, late]);
      await Promise.race([machine.write(REQUEST, content, stop.signal), late]);
      let out = "";
      // The supervisor prints one line; anything much bigger is not a result.
      let take: (answer: Answer) => void = () => {};
      const answered = new Promise<Answer>((resolve) => (take = resolve));
      let done = false;
      const onOutput = (text: string) => {
        if (done) return;
        // Only the new piece is searched: output can come in millions of them.
        const end = text.indexOf("\n");
        out += end < 0 ? text : text.slice(0, end);
        // In characters, never more than its bytes: a guard for this process's memory. The supervisor holds the script to its cap.
        const large = out.length > limits.outputBytes + 64 * 1024;
        done = large || end >= 0;
        if (done) take(large ? { failed: "the script machine's answer was too large" } : { line: out });
      };
      const cpuSeconds = String(Math.ceil(runMs / 1000));
      const command = ["/bin/sh", "-c", SEAL, "sh", cpuSeconds, "/usr/bin/env", "-i", CONTAINER_NODE, ...nodeArgs];
      const began = performance.now();
      const exited = machine.run(command, { signal: stop.signal, timeoutMs: runMs, onOutput }).then((code): Answer => {
        if (code === USED_EXIT) return { failed: "the script machine had already run something; each run needs a new one" };
        // A provider may also end an overdue command with SIGKILL: after this long it was more likely that than the memory cap.
        if (code === KILLED_EXIT && performance.now() - began >= runMs) return { failed: `the script machine's runner was killed without an answer, most likely because it took over ${Math.round(runMs / 1000)} s` };
        return { failed: `the script machine's runner exited ${code} without an answer`, code };
      });
      return await Promise.race([answered, exited, late]);
    } catch (err) {
      return { failed: `the script machine couldn't run this (${words(err)})` };
    } finally {
      clearTimeout(timer);
      stop.abort();
      const ended = starting?.then((machine) => this.end(machine), () => undefined);
      if (machine) await Promise.race([ended, new Promise((resolve) => (timer = setTimeout(resolve, ANSWER_WAIT_MS)))]);
      clearTimeout(timer);
    }
  }

  /** Ends a machine, and says so when that fails: until it ends by itself it holds the request it was given. */
  private async end(machine: ScriptMachine): Promise<void> {
    const timer = setTimeout(() => console.error(`[script-runner] a ${this.id} machine didn't end in time; it ends by itself later`), END_WAIT_MS).unref();
    try {
      await machine.end();
    } catch (err) {
      console.error(`[script-runner] a ${this.id} machine couldn't be ended; it ends by itself later`, { err });
    } finally {
      clearTimeout(timer);
    }
  }
}
