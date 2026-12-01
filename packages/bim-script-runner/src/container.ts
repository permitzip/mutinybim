/**
 * Scripts in a sealed container: the runner's two bundled files, baked into
 * the image `packages/bim-script-runner/Dockerfile` builds, started in a
 * fresh container for each run. Any machine with Docker (or Podman) can host
 * other people's scripts this way.
 *
 * The container:
 * - No network: `--network none` leaves only the loopback interface.
 * - Nothing of the host's: a read-only root file system holding Node and the
 *   runner (root-owned, read-only), a small /tmp in memory, and the one
 *   request file, mounted read-only. The image is never pulled: only the
 *   copy built on this machine runs.
 * - Nobody: user 65534, every capability dropped, no new privileges, and an
 *   empty environment (`env -i`; Docker sets PATH, HOSTNAME and HOME
 *   otherwise).
 * - Limits: the runner's own caps (1 GB of JavaScript memory, 30 s, 2 MB of
 *   output), a memory cap on the whole container a little over the script's,
 *   a cap on processes, CPU seconds and open files, and no core dumps.
 * - Inside it the runner adds Node's permission model (no file writes, no
 *   child processes, no workers, no addons) and runs the script in a context
 *   holding only the kit.
 *
 * Before the first run the container is tried once (`availability`): if it
 * has a network, reaches the internet, writes a file, sees a setting, runs
 * as root or keeps privileges, scripts are refused rather than run unsealed.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUNNER_CONTRACT, type RunnerLimits, type ScriptRunRequest, type ScriptRunResult, type ScriptRunner } from "@permitzip/bim-script";
import { SCRIPT_CHILD_FILE, SCRIPT_RUNNER_FILE, type ScriptRunnerRequestFile } from "./protocol";
import { RUNNER_RESULT_SCHEMA, toScriptRunResult } from "./result";

/** The image's tag when it is built as the README says. */
export const DEFAULT_SCRIPT_RUNNER_IMAGE = "mutinybim-script-runner";
/** Where the image keeps the runner's two files. */
export const CONTAINER_RUNNER_DIR = "/runner";
export const CONTAINER_REQUEST = "/request.json";
/** Node in the official node images. */
export const CONTAINER_NODE = "/usr/local/bin/node";
const NOBODY = "65534:65534";
/** The container's memory over the script's own cap: the supervisor, the child's code and buffers. */
const MEMORY_HEADROOM_MB = 512;
/** Processes and threads in the container: the supervisor and the child use about 25. */
const DEFAULT_PIDS_LIMIT = 64;
const PROBE_WAIT_MS = 30_000;
const PROBE_RETRY_MS = 5 * 60_000;
/** Starting a container takes longer than starting a process. */
const START_ALLOWANCE_MS = 20_000;

export type ContainerRunnerAvailability = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface ContainerScriptRunnerOptions {
  /** The image built from packages/bim-script-runner/Dockerfile (default `mutinybim-script-runner`). */
  readonly image?: string;
  /** The container command: `docker` (default) or `podman`, on PATH or as a path. */
  readonly cliPath?: string;
  /** Request files go here, one per run, removed after it (default: a fresh temporary folder). */
  readonly workDir?: string;
  readonly limits?: RunnerLimits;
  /** Processes and threads one container may hold (default 64). */
  readonly pidsLimit?: number;
}

/** The whole container's memory cap in MB: the script's cap plus room for the supervisor. */
export function containerMemoryMb(limits: RunnerLimits): number {
  return limits.memoryMb + MEMORY_HEADROOM_MB;
}

/**
 * The container, as arguments to `docker` (or `podman`) up to the image's
 * command: append the node arguments. Exported so a test holds every flag:
 * a container that loses one of them (the network, the read-only root, the
 * empty environment, nobody's user) fails it.
 */
export function containerArgs(input: { readonly image: string; readonly requestFile: string; readonly name: string; readonly limits: RunnerLimits; readonly pidsLimit?: number }): string[] {
  const memory = `${containerMemoryMb(input.limits)}m`;
  // CPU seconds: a little over the wall-clock cap, for the supervisor (as the hosted box's prlimit).
  const cpu = Math.ceil(input.limits.wallMs / 1000) + 15;
  return [
    "run",
    "--rm",
    "--name", input.name,
    "--pull", "never",
    "--network", "none",
    "--read-only",
    "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=16m",
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--user", NOBODY,
    "--memory", memory,
    "--memory-swap", memory,
    "--pids-limit", String(input.pidsLimit ?? DEFAULT_PIDS_LIMIT),
    "--ulimit", `cpu=${cpu}:${cpu}`,
    "--ulimit", "nofile=256:256",
    "--ulimit", "core=0:0",
    "--hostname", "script",
    "--workdir", "/",
    "-v", `${input.requestFile}:${CONTAINER_REQUEST}:ro`,
    "--entrypoint", "/usr/bin/env",
    input.image,
    "-i",
    CONTAINER_NODE,
  ];
}

/**
 * What the container is tried with: it must have no network and no setting,
 * write nothing, run as nobody without privileges, and see the runner and
 * its request.
 */
export const CONTAINER_PROBE_SOURCE = [
  "const os = require('node:os'), fs = require('node:fs'), net = require('node:net');",
  "const wrote = ['/', '/usr', '/runner', '/request.json'].filter((p) => { try { fs.writeFileSync(p === '/request.json' ? p : `${p.replace(/\\/$/, '')}/.probe`, '1'); return true; } catch { return false; } });",
  "let status = ''; try { status = fs.readFileSync('/proc/self/status', 'utf8'); } catch {}",
  "let request = false; try { request = fs.readFileSync('/request.json', 'utf8') === '{}'; } catch {}",
  `const runner = ['${SCRIPT_RUNNER_FILE}', '${SCRIPT_CHILD_FILE}'].every((f) => fs.existsSync('${CONTAINER_RUNNER_DIR}/' + f));`,
  "const report = (reached) => process.stdout.write(JSON.stringify({ interfaces: Object.keys(os.networkInterfaces()).filter((n) => n !== 'lo'), uid: process.getuid(), env: Object.keys(process.env), wrote, reached, runner, request, capEff: (/^CapEff:\\s*([0-9a-f]+)/m.exec(status) || [])[1] || '', noNewPrivs: /^NoNewPrivs:\\s*1/m.test(status) }) + '\\n');",
  "const s = net.connect({ host: '1.1.1.1', port: 53, timeout: 3000 });",
  "s.on('connect', () => { s.destroy(); report(true); }); s.on('error', () => report(false)); s.on('timeout', () => { s.destroy(); report(false); });",
].join(" ");

export interface ContainerProbeReport {
  readonly interfaces: readonly string[];
  readonly uid: number;
  readonly env: readonly string[];
  readonly wrote: readonly string[];
  readonly reached: boolean;
  readonly runner: boolean;
  readonly request: boolean;
  /** The effective capabilities, as /proc/self/status gives them (hex). */
  readonly capEff: string;
  readonly noNewPrivs: boolean;
}

export function isContainerProbeReport(value: unknown): value is ContainerProbeReport {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  const strings = (a: unknown) => Array.isArray(a) && a.every((x) => typeof x === "string");
  return strings(v.interfaces) && typeof v.uid === "number" && strings(v.env) && strings(v.wrote) && typeof v.reached === "boolean" && typeof v.runner === "boolean" && typeof v.request === "boolean" && typeof v.capEff === "string" && typeof v.noNewPrivs === "boolean";
}

/** Why a probe's report isn't sealed, or null when it is. `hostUid`: the user running the container command. */
export function containerProbeProblem(report: ContainerProbeReport, hostUid: number | null): string | null {
  if (report.reached) return "the script container reached the internet";
  if (report.interfaces.length > 0) return `the script container has a network (${report.interfaces.join(", ")})`;
  if (report.wrote.length > 0) return `the script container could write to ${report.wrote.join(", ")}`;
  if (report.env.length > 0) return `the script container sees settings (${report.env.join(", ")})`;
  if (report.uid === 0 || (hostUid !== null && report.uid === hostUid)) return `the script container runs as a real user (uid ${report.uid})`;
  if (!/^0+$/.test(report.capEff)) return `the script container keeps Linux capabilities (${report.capEff || "unknown"})`;
  if (!report.noNewPrivs) return "the script container can gain privileges (no-new-privileges is off)";
  if (!report.runner) return `the script container can't see the runner (${CONTAINER_RUNNER_DIR}/${SCRIPT_RUNNER_FILE})`;
  if (!report.request) return "the script container can't read its request file (user 65534 reads it through a read-only mount; check that the work folder is on a disk Docker can mount)";
  return null;
}

/** Words for a container command that failed before the container said anything. */
export function containerStartWords(cli: string, image: string, message: string): string {
  if (/ENOENT/.test(message)) return `${cli} isn't installed or isn't on PATH (${message})`;
  if (/No such image|Unable to find image|image not known|pull access denied/i.test(message)) return `the script runner image isn't built (${image}): build it from the checkout with docker build -f packages/bim-script-runner/Dockerfile -t ${image} .`;
  if (/permission denied|Cannot connect to the Docker daemon|Is the docker daemon running|connect: no such file/i.test(message)) return `${cli} can't reach its daemon from this account (${message.slice(0, 300)})`;
  return `the script container didn't start (${message.slice(0, 300)})`;
}

type Answer = { readonly kind: "line"; readonly line: string } | { readonly kind: "none"; readonly message: string; readonly code: number | null };

export class ContainerScriptRunner implements ScriptRunner {
  readonly id = "container";
  readonly limits: RunnerLimits;
  private readonly image: string;
  private readonly cli: string;
  private workDir: string | null;
  private probed: { readonly at: number; readonly answer: ContainerRunnerAvailability } | null = null;
  private probing: Promise<ContainerRunnerAvailability> | null = null;

  constructor(private readonly options: ContainerScriptRunnerOptions = {}) {
    this.limits = options.limits ?? RUNNER_CONTRACT;
    this.image = options.image ?? DEFAULT_SCRIPT_RUNNER_IMAGE;
    this.cli = options.cliPath ?? "docker";
    this.workDir = options.workDir ?? null;
  }

  /** Whether scripts can run here, tried once (and again after a few minutes when it failed). */
  availability(): Promise<ContainerRunnerAvailability> {
    const cached = this.probed;
    if (cached && (cached.answer.ok || Date.now() - cached.at < PROBE_RETRY_MS)) return Promise.resolve(cached.answer);
    this.probing ??= this.probe()
      .then((answer) => {
        this.probed = { at: Date.now(), answer };
        if (!answer.ok) console.error("[script-runner] scripts are off: the script container can't be used", { image: this.image, reason: answer.reason });
        else console.log(`[script-runner] the script container (${this.image}) is sealed; scripts run in it`);
        return answer;
      })
      .finally(() => {
        this.probing = null;
      });
    return this.probing;
  }

  private async probe(): Promise<ContainerRunnerAvailability> {
    const requestFile = this.requestFile("probe", "{}");
    try {
      const answer = await this.container(requestFile, ["-e", CONTAINER_PROBE_SOURCE], PROBE_WAIT_MS);
      if (answer.kind !== "line") return { ok: false, reason: containerStartWords(this.cli, this.image, answer.message) };
      let report: unknown;
      try {
        report = JSON.parse(answer.line);
      } catch (err) {
        console.error("[script-runner] the script container's check printed something that isn't JSON", { err });
        return { ok: false, reason: "the script container's check printed something unexpected" };
      }
      if (!isContainerProbeReport(report)) return { ok: false, reason: "the script container's check printed something unexpected" };
      const problem = containerProbeProblem(report, typeof process.getuid === "function" ? process.getuid() : null);
      return problem ? { ok: false, reason: problem } : { ok: true };
    } catch (err) {
      return { ok: false, reason: `the script container couldn't be tried (${err instanceof Error ? err.message : String(err)})` };
    } finally {
      rmSync(requestFile, { force: true });
    }
  }

  /**
   * One request file. The folder is this account's alone (0700); the file is
   * readable by others (0644) because the container's user, 65534, reads it
   * through its own mount, which doesn't pass through the folder.
   */
  private requestFile(label: string, content: string): string {
    this.workDir ??= realpathSync(mkdtempSync(join(tmpdir(), "mutinybim-container-runs-")));
    mkdirSync(this.workDir, { recursive: true, mode: 0o700 });
    const file = join(this.workDir, `${label}-${randomUUID()}.json`);
    writeFileSync(file, content, { mode: 0o644 });
    return file;
  }

  /** Runs node in a fresh container with these arguments; the first line it prints, or why there wasn't one. */
  private container(requestFile: string, nodeArgs: readonly string[], waitMs: number): Promise<Answer> {
    const name = `mutinybim-script-${randomUUID()}`;
    const args = [...containerArgs({ image: this.image, requestFile, name, limits: this.limits, ...(this.options.pidsLimit === undefined ? {} : { pidsLimit: this.options.pidsLimit }) }), ...nodeArgs];
    // The supervisor prints one line; anything much bigger is not a result.
    const maxAnswer = this.limits.outputBytes + 64 * 1024;
    return new Promise((resolve) => {
      // The container command's own environment (DOCKER_HOST, its config); the container gets none of it.
      const child = spawn(this.cli, args, { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      let settled = false;
      const done = (answer: Answer, stop: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.kill("SIGKILL");
        // Killing the command leaves its container running; stop it by name (--rm removes it).
        if (stop) spawn(this.cli, ["kill", name], { stdio: "ignore" }).on("error", () => undefined).unref();
        resolve(answer);
      };
      const timer = setTimeout(() => done({ kind: "none", message: `no answer within ${Math.round(waitMs / 1000)} s`, code: null }, true), waitMs);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        out += chunk;
        if (out.length > maxAnswer) return done({ kind: "none", message: "the answer was too large", code: null }, true);
        const nl = out.indexOf("\n");
        if (nl >= 0) done({ kind: "line", line: out.slice(0, nl) }, false);
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        if (err.length < 4096) err += chunk.slice(0, 4096 - err.length);
      });
      child.on("error", (e) => done({ kind: "none", message: e.message, code: null }, false));
      child.on("close", (code, signal) => done({ kind: "none", message: `the script container exited ${code ?? signal}${err ? `: ${err.trim().slice(0, 300)}` : ""}`, code }, false));
    });
  }

  async run(request: ScriptRunRequest): Promise<ScriptRunResult> {
    const started = performance.now();
    const ms = () => Math.round(performance.now() - started);
    const ready = await this.availability();
    if (!ready.ok) return { ok: false, code: "runner_error", message: ready.reason, ms: ms() };
    const file: ScriptRunnerRequestFile = { v: 1, limits: this.limits, run: { source: request.source, scriptHash: request.scriptHash, values: request.values, slice: request.slice } };
    const requestFile = this.requestFile("run", JSON.stringify(file));
    try {
      const answer = await this.container(requestFile, [`${CONTAINER_RUNNER_DIR}/${SCRIPT_RUNNER_FILE}`, CONTAINER_REQUEST], this.limits.wallMs + START_ALLOWANCE_MS);
      if (answer.kind !== "line") {
        // 137: the kernel killed the supervisor itself (128 + SIGKILL), the container's memory cap.
        if (answer.code === 137) return { ok: false, code: "cap_memory", message: "the script used more memory than this container allows", ms: ms() };
        return { ok: false, code: "runner_error", message: answer.message, ms: ms() };
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(answer.line);
      } catch (err) {
        console.error("[script-runner] the script container printed something that isn't JSON", { err });
        return { ok: false, code: "runner_error", message: "the script container's answer isn't a run result", ms: ms() };
      }
      const line = RUNNER_RESULT_SCHEMA.safeParse(parsed);
      if (!line.success) return { ok: false, code: "runner_error", message: "the script container's answer isn't a run result", ms: ms() };
      // The supervisor reports its child's out-of-memory kill as an exit by SIGKILL.
      if (!line.data.ok && line.data.code === "runner_error" && /exited SIGKILL/.test(line.data.message)) return { ok: false, code: "cap_memory", message: "the script used more memory than this container allows", ms: line.data.ms };
      return toScriptRunResult(line.data, ms);
    } finally {
      rmSync(requestFile, { force: true });
    }
  }
}
