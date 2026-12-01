/**
 * Scripts in a sealed container: the runner's two bundled files, baked into
 * the image `packages/bim-script-runner/Dockerfile` builds, started in a
 * fresh container for each run. Any machine with Docker can host other
 * people's scripts this way.
 *
 * The container:
 * - No network: `--network none` leaves only the loopback interface.
 * - Nothing of the host's: a read-only root file system holding Node and the
 *   runner (root-owned, read-only), a small /tmp in memory, no /dev/shm, and
 *   the one request file, mounted read-only. Docker still mounts its own
 *   /etc/hostname, /etc/hosts and /etc/resolv.conf, read-only. The image is
 *   pinned by its ID when it is checked and never pulled.
 * - Nobody: user 65534, every capability dropped, no new privileges, and an
 *   empty environment (`env -i`; Docker sets PATH, HOSTNAME and HOME
 *   otherwise). Docker keeps no log of what it prints.
 * - Limits: the runner's own caps (1 GB of JavaScript memory, 30 s, 2 MB of
 *   output), a memory cap on the whole container a little over the script's,
 *   a cap on processes, CPU seconds and open files, and no core dumps.
 * - Inside it the runner adds Node's permission model (no file writes, no
 *   child processes, no workers, no addons) and runs the script in a context
 *   holding only the kit.
 *
 * Before the first run the container is tried once (`availability`): if it
 * has a network, reaches the internet, can write anywhere but /tmp, sees a
 * setting, runs as root, keeps privileges or runs without its process and
 * memory caps, scripts are refused rather than run unsealed.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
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
/** After the answer, the container has this long to exit on its own before it is stopped. */
const EXIT_GRACE_MS = 5_000;
const MAX_PIDS_LIMIT = 4096;

export type ContainerRunnerAvailability = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface ContainerScriptRunnerOptions {
  /** The image built from packages/bim-script-runner/Dockerfile (default `mutinybim-script-runner`). */
  readonly image?: string;
  /** The container command: `docker` (default) or `podman`, on PATH or as a path. */
  readonly cliPath?: string;
  /** Request files go in a private folder made inside this one, one per run, removed after it (default: the system's temporary folder). */
  readonly workDir?: string;
  readonly limits?: RunnerLimits;
  /** Processes and threads one container may hold: a whole number from 1 to 4096 (default 64). */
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
    // No /dev/shm (Docker otherwise mounts a writable 64 MB one) and a private IPC namespace.
    "--ipc", "none",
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
    // What the script prints is the person's model output; the daemon keeps none of it.
    "--log-driver", "none",
    // --mount fails when the file is missing, where -v would make a root-owned folder in its place.
    "--mount", `type=bind,source=${input.requestFile},target=${CONTAINER_REQUEST},readonly`,
    "--entrypoint", "/usr/bin/env",
    input.image,
    "-i",
    CONTAINER_NODE,
  ];
}

/**
 * What the container is tried with: it must have no network and no setting,
 * write nowhere but /tmp (the root and the request mounted read-only, no
 * other writable mount, no folder nobody can write to), run as nobody
 * without privileges, run under its process and memory caps, and see the
 * runner and its request.
 */
export const CONTAINER_PROBE_SOURCE = [
  "const os = require('node:os'), fs = require('node:fs'), net = require('node:net');",
  "const read = (...files) => { for (const f of files) { try { return fs.readFileSync(f, 'utf8').trim(); } catch {} } return ''; };",
  "const mounts = read('/proc/self/mounts').split('\\n').filter(Boolean).map((l) => { const [, target = '', , opts = ''] = l.split(' '); return { target: target.replace(/\\\\(\\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))), rw: opts.split(',').includes('rw') }; });",
  "const skip = (t) => t === '/tmp' || t === '/dev' || t === '/dev/pts' || t === '/dev/mqueue' || t === '/proc' || t.startsWith('/proc/') || t === '/sys' || t.startsWith('/sys/');",
  "const writableMounts = mounts.filter((m) => m.rw && !skip(m.target)).map((m) => m.target);",
  "const places = [...new Set(['/', '/usr', '/runner', '/etc', '/home', '/run', '/var/tmp', '/dev', '/dev/shm', ...mounts.map((m) => m.target).filter((t) => !skip(t))])];",
  "const wrote = places.filter((p) => { try { fs.writeFileSync(p === '/request.json' ? p : (p === '/' ? '' : p) + '/.probe', '1'); return true; } catch { return false; } });",
  "const status = read('/proc/self/status');",
  "let request = false; try { request = fs.readFileSync('/request.json', 'utf8') === '{}'; } catch {}",
  `const runner = ['${SCRIPT_RUNNER_FILE}', '${SCRIPT_CHILD_FILE}'].every((f) => fs.existsSync('${CONTAINER_RUNNER_DIR}/' + f));`,
  "const pidsMax = read('/sys/fs/cgroup/pids.max', '/sys/fs/cgroup/pids/pids.max'), memoryMax = read('/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes');",
  "const report = (reached) => process.stdout.write(JSON.stringify({ interfaces: Object.keys(os.networkInterfaces()).filter((n) => n !== 'lo'), uid: process.getuid(), env: Object.keys(process.env), wrote, writableMounts, reached, runner, request, capEff: (/^CapEff:\\s*([0-9a-f]+)/m.exec(status) || [])[1] || '', noNewPrivs: /^NoNewPrivs:\\s*1/m.test(status), pidsMax, memoryMax }) + '\\n');",
  "const s = net.connect({ host: '1.1.1.1', port: 53, timeout: 3000 });",
  "s.on('connect', () => { s.destroy(); report(true); }); s.on('error', () => report(false)); s.on('timeout', () => { s.destroy(); report(false); });",
].join(" ");

export interface ContainerProbeReport {
  readonly interfaces: readonly string[];
  readonly uid: number;
  readonly env: readonly string[];
  /** Places the check could write a file (it tries the usual folders and every mount but /tmp). */
  readonly wrote: readonly string[];
  /** Mounts other than /tmp, /dev, /proc and /sys that aren't read-only (the root and the request among them). */
  readonly writableMounts: readonly string[];
  readonly reached: boolean;
  readonly runner: boolean;
  readonly request: boolean;
  /** The effective capabilities, as /proc/self/status gives them (hex). */
  readonly capEff: string;
  readonly noNewPrivs: boolean;
  /** The container's cgroup limits as the kernel holds them ("max" or "" when there is none). */
  readonly pidsMax: string;
  readonly memoryMax: string;
}

export function isContainerProbeReport(value: unknown): value is ContainerProbeReport {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  const strings = (a: unknown) => Array.isArray(a) && a.every((x) => typeof x === "string");
  return strings(v.interfaces) && typeof v.uid === "number" && strings(v.env) && strings(v.wrote) && strings(v.writableMounts) && typeof v.reached === "boolean" && typeof v.runner === "boolean" && typeof v.request === "boolean" && typeof v.capEff === "string" && typeof v.noNewPrivs === "boolean" && typeof v.pidsMax === "string" && typeof v.memoryMax === "string";
}

/** The caps the container was started with, which the check holds the kernel's numbers to. */
export interface ContainerCaps {
  readonly pids: number;
  readonly memoryMb: number;
}

/** Why a probe's report isn't sealed, or null when it is. `hostUid`: the user running the container command. */
export function containerProbeProblem(report: ContainerProbeReport, hostUid: number | null, caps: ContainerCaps): string | null {
  if (report.reached) return "the script container reached the internet";
  if (report.interfaces.length > 0) return `the script container has a network (${report.interfaces.join(", ")})`;
  if (report.writableMounts.length > 0) return `the script container has writable mounts (${report.writableMounts.join(", ")})`;
  if (report.wrote.length > 0) return `the script container could write to ${report.wrote.join(", ")}`;
  if (report.env.length > 0) return `the script container sees settings (${report.env.join(", ")})`;
  if (report.uid === 0 || (hostUid !== null && report.uid === hostUid)) return `the script container runs as a real user (uid ${report.uid})`;
  if (!/^0+$/.test(report.capEff)) return `the script container keeps Linux capabilities (${report.capEff || "unknown"})`;
  if (!report.noNewPrivs) return "the script container can gain privileges (no-new-privileges is off)";
  const pids = Number(report.pidsMax);
  if (!/^\d+$/.test(report.pidsMax) || pids > caps.pids) return `the script container has no process cap of ${caps.pids} (the kernel says ${report.pidsMax || "nothing"})`;
  const memory = Number(report.memoryMax);
  if (!/^\d+$/.test(report.memoryMax) || memory > caps.memoryMb * 1024 * 1024) return `the script container has no memory cap of ${caps.memoryMb} MB (the kernel says ${report.memoryMax || "nothing"})`;
  if (!report.runner) return `the script container can't see the runner (${CONTAINER_RUNNER_DIR}/${SCRIPT_RUNNER_FILE})`;
  if (!report.request) return "the script container can't read its request file (it is mounted read-only from the work folder; check that the folder is on a disk the container engine can mount)";
  return null;
}

/** Words for a container command that failed before the container said anything. */
export function containerStartWords(cli: string, image: string, message: string): string {
  if (/ENOENT/.test(message)) return `${cli} isn't installed or isn't on PATH (${message})`;
  if (/No such image|Unable to find image|image not known|pull access denied/i.test(message)) return `the script runner image isn't built (${image}): build it from the checkout with ${basename(cli)} build -f packages/bim-script-runner/Dockerfile -t ${image} .`;
  if (/permission denied|Cannot connect to the Docker daemon|Is the docker daemon running|connect: no such file/i.test(message)) return `${cli} can't reach its daemon from this account (${message.slice(0, 300)})`;
  return `the script container didn't start (${message.slice(0, 300)})`;
}

type Answer = { readonly kind: "line"; readonly line: string } | { readonly kind: "none"; readonly message: string; readonly code: number | null };

/** An error's own words (errors from Node's fs fail `instanceof Error` across realms, as under Jest). */
function messageOf(err: unknown): string {
  return typeof err === "object" && err !== null && typeof (err as { message?: unknown }).message === "string" ? (err as { message: string }).message : String(err);
}

/** Docker's and Podman's words for a container that is already gone. */
const ALREADY_GONE = /No such container|is not running|no container with (name|ID)/i;

export class ContainerScriptRunner implements ScriptRunner {
  readonly id = "container";
  readonly limits: RunnerLimits;
  private readonly image: string;
  private readonly cli: string;
  private readonly pidsLimit: number;
  private readonly workBase: string;
  private workDir: string | null = null;
  /** The image's ID when the check passed: every run starts that image, not whatever the tag names later. */
  private imageId: string | null = null;
  private probed: { readonly at: number; readonly answer: ContainerRunnerAvailability } | null = null;
  private probing: Promise<ContainerRunnerAvailability> | null = null;

  constructor(options: ContainerScriptRunnerOptions = {}) {
    this.limits = options.limits ?? RUNNER_CONTRACT;
    this.image = options.image ?? DEFAULT_SCRIPT_RUNNER_IMAGE;
    this.cli = options.cliPath ?? "docker";
    this.pidsLimit = options.pidsLimit ?? DEFAULT_PIDS_LIMIT;
    if (!Number.isInteger(this.pidsLimit) || this.pidsLimit < 1 || this.pidsLimit > MAX_PIDS_LIMIT) throw new Error(`pidsLimit must be a whole number from 1 to ${MAX_PIDS_LIMIT} (it is ${this.pidsLimit})`);
    this.workBase = options.workDir ? resolve(options.workDir) : tmpdir();
    // --mount reads its value as comma-separated fields.
    if (/[,"\n]/.test(this.workBase)) throw new Error(`the work folder's path can't hold a comma, a quote or a line break (it is ${this.workBase})`);
  }

  /** Whether scripts can run here, tried once (and again after a few minutes when it failed). */
  availability(): Promise<ContainerRunnerAvailability> {
    const cached = this.probed;
    if (cached && (cached.answer.ok || Date.now() - cached.at < PROBE_RETRY_MS)) return Promise.resolve(cached.answer);
    this.probing ??= this.probe()
      .then((answer) => {
        this.probed = { at: Date.now(), answer };
        if (!answer.ok) console.error("[script-runner] scripts are off: the script container can't be used", { image: this.image, reason: answer.reason });
        else console.log(`[script-runner] the script container (${this.image}, ${this.imageId}) is sealed; scripts run in it`);
        return answer;
      })
      .finally(() => {
        this.probing = null;
      });
    return this.probing;
  }

  private async probe(): Promise<ContainerRunnerAvailability> {
    this.imageId = null;
    const inspected = await this.cliOutput(["image", "inspect", "--format", "{{.Id}}", this.image]);
    const id = inspected.ok ? inspected.out.trim().split("\n")[0] ?? "" : "";
    if (!inspected.ok || !/^(sha256:)?[0-9a-f]{12,}$/.test(id)) return { ok: false, reason: containerStartWords(this.cli, this.image, inspected.ok ? `the image's ID is ${JSON.stringify(id.slice(0, 80))}` : inspected.message) };
    let requestFile: string | null = null;
    try {
      requestFile = this.requestFile("probe", "{}");
      const answer = await this.container(id, requestFile, ["-e", CONTAINER_PROBE_SOURCE], PROBE_WAIT_MS);
      if (answer.kind !== "line") return { ok: false, reason: containerStartWords(this.cli, this.image, answer.message) };
      let report: unknown;
      try {
        report = JSON.parse(answer.line);
      } catch (err) {
        console.error("[script-runner] the script container's check printed something that isn't JSON", { err });
        return { ok: false, reason: "the script container's check printed something unexpected" };
      }
      if (!isContainerProbeReport(report)) return { ok: false, reason: "the script container's check printed something unexpected" };
      const problem = containerProbeProblem(report, typeof process.getuid === "function" ? process.getuid() : null, { pids: this.pidsLimit, memoryMb: containerMemoryMb(this.limits) });
      if (problem) return { ok: false, reason: problem };
      this.imageId = id;
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: `the script container couldn't be tried (${messageOf(err)})` };
    } finally {
      if (requestFile) this.removeRequest(requestFile);
    }
  }

  /**
   * One request file, in a folder made for this runner inside the work
   * folder: this account's alone (0700, whatever the work folder's own
   * mode). The file is readable by others (0644) because the container's
   * user, 65534, reads it through its own mount, which doesn't pass through
   * the folder.
   */
  private requestFile(label: string, content: string): string {
    if (!this.workDir) {
      mkdirSync(this.workBase, { recursive: true });
      this.workDir = realpathSync(mkdtempSync(join(this.workBase, "mutinybim-container-runs-")));
    }
    const file = join(this.workDir, `${label}-${randomUUID()}.json`);
    writeFileSync(file, content, { mode: 0o644 });
    return file;
  }

  private removeRequest(file: string): void {
    try {
      rmSync(file, { force: true });
    } catch (err) {
      console.error("[script-runner] a request file couldn't be removed", { file, err });
    }
  }

  /** Runs the container command once and collects what it prints (a short command: `image inspect`). */
  private cliOutput(args: readonly string[]): Promise<{ readonly ok: true; readonly out: string } | { readonly ok: false; readonly message: string }> {
    return new Promise((resolve) => {
      const child = spawn(this.cli, args, { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), PROBE_WAIT_MS);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (out.length < 4096) out += chunk;
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        if (err.length < 4096) err += chunk;
      });
      child.on("error", (e) => {
        clearTimeout(timer);
        resolve({ ok: false, message: e.message });
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        resolve(code === 0 ? { ok: true, out } : { ok: false, message: `${basename(this.cli)} ${args.slice(0, 2).join(" ")} exited ${code ?? signal}${err ? `: ${err.trim().slice(0, 300)}` : ""}` });
      });
    });
  }

  /** Stops a container by name (--rm then removes it); says so when that fails for a reason other than it being gone already. */
  private stop(name: string): void {
    const kill = spawn(this.cli, ["kill", name], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    kill.stderr.setEncoding("utf8");
    kill.stderr.on("data", (chunk: string) => {
      if (err.length < 1024) err += chunk;
    });
    kill.on("error", (e) => console.error("[script-runner] a script container couldn't be stopped", { name, err: e.message }));
    kill.on("close", (code) => {
      if (code !== 0 && !ALREADY_GONE.test(err)) console.error("[script-runner] a script container couldn't be stopped", { name, code, err: err.trim().slice(0, 300) });
    });
  }

  /** Runs node in a fresh container with these arguments; the first line it prints, or why there wasn't one. */
  private container(image: string, requestFile: string, nodeArgs: readonly string[], waitMs: number): Promise<Answer> {
    const name = `mutinybim-script-${randomUUID()}`;
    const args = [...containerArgs({ image, requestFile, name, limits: this.limits, pidsLimit: this.pidsLimit }), ...nodeArgs];
    // The supervisor prints one line; anything much bigger is not a result.
    const maxAnswer = this.limits.outputBytes + 64 * 1024;
    return new Promise((resolve) => {
      // The container command's own environment (DOCKER_HOST, its config); the container gets none of it.
      const child = spawn(this.cli, args, { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      let settled = false;
      let closed = false;
      let grace: ReturnType<typeof setTimeout> | undefined;
      const halt = () => {
        child.kill("SIGKILL");
        // Killing the command leaves its container running; stop it by name.
        this.stop(name);
      };
      const done = (answer: Answer) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!closed) {
          // An answer: the container ends on its own; stop it if it hasn't shortly after. No answer: stop it now.
          if (answer.kind === "line") grace = setTimeout(halt, EXIT_GRACE_MS).unref();
          else halt();
        }
        resolve(answer);
      };
      const timer = setTimeout(() => done({ kind: "none", message: `no answer within ${Math.round(waitMs / 1000)} s`, code: null }), waitMs);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (settled) return;
        out += chunk;
        if (out.length > maxAnswer) return done({ kind: "none", message: "the answer was too large", code: null });
        const nl = out.indexOf("\n");
        if (nl >= 0) done({ kind: "line", line: out.slice(0, nl) });
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        if (err.length < 4096) err += chunk.slice(0, 4096 - err.length);
      });
      child.on("error", (e) => {
        closed = true;
        done({ kind: "none", message: e.message, code: null });
      });
      child.on("close", (code, signal) => {
        closed = true;
        clearTimeout(grace);
        done({ kind: "none", message: `the script container exited ${code ?? signal}${err ? `: ${err.trim().slice(0, 300)}` : ""}`, code });
      });
    });
  }

  async run(request: ScriptRunRequest): Promise<ScriptRunResult> {
    const started = performance.now();
    const ms = () => Math.round(performance.now() - started);
    const ready = await this.availability();
    if (!ready.ok || !this.imageId) return { ok: false, code: "runner_error", message: ready.ok ? "the script container hasn't been checked" : ready.reason, ms: ms() };
    const file: ScriptRunnerRequestFile = { v: 1, limits: this.limits, run: { source: request.source, scriptHash: request.scriptHash, values: request.values, slice: request.slice } };
    let requestFile: string;
    try {
      requestFile = this.requestFile("run", JSON.stringify(file));
    } catch (err) {
      console.error("[script-runner] the request file couldn't be written", { workDir: this.workBase, err });
      return { ok: false, code: "runner_error", message: `the script's request couldn't be written to the work folder ${this.workBase} (${messageOf(err)})`, ms: ms() };
    }
    try {
      const answer = await this.container(this.imageId, requestFile, [`${CONTAINER_RUNNER_DIR}/${SCRIPT_RUNNER_FILE}`, CONTAINER_REQUEST], this.limits.wallMs + START_ALLOWANCE_MS);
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
      this.removeRequest(requestFile);
    }
  }
}
