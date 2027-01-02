import { availableParallelism } from "node:os";
import { join } from "node:path";
import { clearTimeout, setTimeout } from "node:timers";
import { modelStatePackSet } from "@permitzip/bim-kernel/packs";
import { RUNNER_CONTRACT, sliceAsModel, type DiscoveryRequest, type RunnerLimits, type ScriptRunRequest, type ScriptRunResult, type ScriptRunner, type ScriptTurn } from "@permitzip/bim-script";
import { buildScriptRunner } from "./build";
import { prepareRun } from "./supervisor";
import { abandonedRun, discoveryLimits, requestFileFor, RUNNER_RESULT_SCHEMA, toDiscoveryResult, toScriptRunResult } from "./result";
import { ScriptRunQueue } from "./sandbox";
import { createRunnerTempDir, removeRunnerTempDir } from "./temp-dir";

export { RUNNER_TEMP_PREFIX, STALE_RUNNER_DIR_MS, runnerTempDirPrefix, sweepStaleRunnerDirs } from "./temp-dir";

/**
 * The script runner on this computer, for one person running their own
 * scripts (a laptop, a local MutinyBIM tool server). Each run is a fresh Node
 * process started by the supervisor with Node's permission model (it reads
 * only its loader, bundle and code cache; no file writes, child processes, worker threads,
 * addons or WASI), an empty environment and the kit's caps (1 GB, 30 s,
 * 2 MB). The script is evaluated in a context that holds only the kit.
 *
 * Overlapping runs take turns. Each script's 30 s is wall-clock time, so
 * scripts that all start together would spend it waiting for a processor and
 * be stopped though each fits the cap alone. A few run at once and the rest
 * wait, in the order they came; the clock starts when a run does.
 *
 * LOCAL ONLY. Node's permission model does not cover sockets, so a hostile
 * script that escapes its context could reach the network. Never host other
 * people's scripts with this runner: run the same files on a sealed
 * machine with a deny-all network instead.
 */
export interface LocalScriptRunnerOptions {
  /** Source checkout or installed package root from which the runner's sources resolve. */
  readonly repoRoot: string;
  /** Where the bundled files go; default a fresh temporary directory, removed when the runner is disposed or this process ends, however it ends (`temp-dir.ts`). */
  readonly outDir?: string;
  readonly tsconfig?: string | null;
  /** The opt-in add-ons the child carries (`buildScriptRunner`); default: `MUTINYBIM_OPT_IN_ADDONS`. */
  readonly optInAddOns?: readonly string[];
  readonly limits?: RunnerLimits;
  /** The Node binary for the script process (default: this one). */
  readonly nodePath?: string;
  /** Scripts running at once (default: half this computer's processors, 1 to 4). The rest wait their turn; none is refused for waiting. */
  readonly maxRunning?: number;
}

export type LocalRunnerAvailability = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Node 22 or later: the permission model the child is started with. */
const MIN_NODE_MAJOR = 22;
/** An unused standby process shouldn't keep a loaded kit in memory indefinitely. */
const STANDBY_IDLE_MS = 30_000;

/** Half the processors: the model server, the editor and the next standby need the rest. Each run may take 1 GB, so four at most. */
export const localRunsAtOnce = (processors: number = availableParallelism()): number => Math.max(1, Math.min(4, Math.floor(processors / 2)));

function notBuilt(err: unknown, ms: number): ScriptRunResult {
  console.error("[script-runner] the local runner couldn't be built", err);
  return { ok: false, code: "runner_error", message: `the local script runner couldn't be built (${err instanceof Error ? err.message : String(err)})`, ms };
}

/** One person runs their own scripts here, so they are all in one line. */
const ONE_PERSON = "local";

interface StandbySlot {
  standby?: ReturnType<typeof prepareRun>;
  timer?: NodeJS.Timeout;
  untrack?: () => void;
}

/** Currently-alive standby disposers, killed if this process exits without `dispose()`. */
const activeStandbys = new Set<() => void>();
let exitHookRegistered = false;

function trackStandby(stop: () => void): () => void {
  activeStandbys.add(stop);
  if (!exitHookRegistered) {
    exitHookRegistered = true;
    process.once("exit", () => {
      for (const dispose of [...activeStandbys]) dispose();
    });
  }
  return () => {
    activeStandbys.delete(stop);
  };
}

export class LocalScriptRunner implements ScriptRunner {
  readonly id = "local-process";
  readonly limits: RunnerLimits;
  /** Scripts running at once; the rest wait their turn. */
  readonly maxRunning: number;
  private line: { readonly files: ReturnType<LocalScriptRunner["files"]>; readonly queue: ScriptRunQueue } | undefined;
  private built: Promise<{ readonly runner: string; readonly child: string }> | null = null;
  private readonly runStandby: StandbySlot = {};
  private readonly discoveryStandby: StandbySlot = {};
  private ownedTempDir: string | null = null;

  constructor(private readonly options: LocalScriptRunnerOptions) {
    this.limits = options.limits ?? RUNNER_CONTRACT;
    this.maxRunning = Math.max(1, Math.floor(options.maxRunning ?? localRunsAtOnce()));
  }

  /** Remove the runner's temporary bundle directory (no-op when `outDir` was supplied by the caller). */
  dispose(): void {
    this.clearStandby(this.runStandby);
    this.clearStandby(this.discoveryStandby);
    this.built = null;
    if (this.ownedTempDir) {
      const dir = this.ownedTempDir;
      this.ownedTempDir = null;
      removeRunnerTempDir(dir);
    }
  }

  async availability(): Promise<LocalRunnerAvailability> {
    const major = Number(process.versions.node.split(".")[0]);
    if (!Number.isFinite(major) || major < MIN_NODE_MAJOR) return { ok: false, reason: `scripts need Node ${MIN_NODE_MAJOR} or later (this is ${process.versions.node})` };
    try {
      await this.files();
      return { ok: true };
    } catch (err) {
      console.error("[script-runner] the local runner couldn't be built", err);
      return { ok: false, reason: `the local script runner couldn't be built (${err instanceof Error ? err.message : String(err)})` };
    }
  }

  private files(): Promise<{ readonly runner: string; readonly child: string }> {
    if (!this.built) {
      let tempRoot: string | null = null;
      const out = this.options.outDir ?? (() => {
        tempRoot = createRunnerTempDir(this.options.nodePath ?? process.execPath);
        this.ownedTempDir = tempRoot;
        return join(tempRoot, "lib");
      })();
      const { tsconfig, optInAddOns } = this.options;
      const pending = buildScriptRunner(out, this.options.repoRoot, { local: true, ...(tsconfig === undefined ? {} : { tsconfig }), ...(optInAddOns === undefined ? {} : { optInAddOns }) }).catch((err: unknown) => {
        // A disposed build can reject after a new generation has started.
        if (this.built === pending) this.built = null;
        if (tempRoot) {
          if (this.ownedTempDir === tempRoot) this.ownedTempDir = null;
          removeRunnerTempDir(tempRoot);
        }
        throw err;
      });
      this.built = pending;
    }
    return this.built;
  }

  private clearStandby(slot: StandbySlot): void {
    clearTimeout(slot.timer);
    slot.timer = undefined;
    slot.untrack?.();
    slot.untrack = undefined;
    slot.standby?.dispose();
    slot.standby = undefined;
  }

  private rotateStandby(slot: StandbySlot, spawnFresh: () => ReturnType<typeof prepareRun>) {
    clearTimeout(slot.timer);
    slot.timer = undefined;
    slot.untrack?.();
    slot.untrack = undefined;
    const prev = slot.standby;
    slot.standby = undefined;
    const ready = prev?.alive() ? prev : (prev?.dispose(), spawnFresh());
    const next = spawnFresh();
    slot.standby = next;
    const stop = () => {
      if (slot.standby === next) this.clearStandby(slot);
      else next.dispose();
    };
    slot.untrack = trackStandby(stop);
    return {
      ready,
      armIdle: () => {
        if (slot.standby === next) {
          clearTimeout(slot.timer);
          slot.timer = setTimeout(stop, STANDBY_IDLE_MS).unref();
        }
      },
    };
  }

  private prepareDiscovery(childFile: string) {
    return prepareRun({ nodePath: this.options.nodePath ?? process.execPath, childFile, limits: discoveryLimits(this.limits) }, true);
  }

  async discover(request: DiscoveryRequest): Promise<ScriptRunResult> {
    const files = this.files();
    const { child } = await files;
    if (files !== this.built) return { ok: false, code: "runner_error", message: "The script runner was closed.", ms: 0 };
    const { ready, armIdle } = this.rotateStandby(this.discoveryStandby, () => this.prepareDiscovery(child));
    const { discover, offset, addOns } = request;
    try {
      return toDiscoveryResult(RUNNER_RESULT_SCHEMA.parse(await ready.run({ discover, offset, addOns })));
    } finally {
      armIdle();
    }
  }

  run(request: ScriptRunRequest, turn: ScriptTurn = {}): Promise<ScriptRunResult> {
    // A rejected turn has nobody to observe a build (or its rejection).
    if (turn.signal?.aborted) return Promise.resolve(abandonedRun());
    let files: ReturnType<LocalScriptRunner["files"]>;
    try {
      files = this.files();
    } catch (err) {
      return Promise.resolve(notBuilt(err, 0));
    }
    // One line per build: a run still waiting when the runner closes ends there, and never starts a new build.
    if (this.line?.files !== files) {
      this.line = {
        files,
        queue: new ScriptRunQueue({
          maxRunning: this.maxRunning, maxRunningPerPerson: this.maxRunning, maxWaitingPerPerson: Number.POSITIVE_INFINITY,
          runNow: (next, theirs) => ("discover" in next ? this.discover(next) : this.runNow(next, files, theirs.signal)),
        }),
      };
    }
    return this.line.queue.enqueue(ONE_PERSON, request, turn);
  }

  private async runNow(request: ScriptRunRequest, files: ReturnType<LocalScriptRunner["files"]>, signal: AbortSignal | undefined): Promise<ScriptRunResult> {
    const started = performance.now();
    const ms = () => Math.round(performance.now() - started);
    let childFile: string;
    try {
      childFile = (await files).child;
      if (files !== this.built) return { ok: false, code: "runner_error", message: "The script runner was closed.", ms: ms() };
    } catch (err) {
      return notBuilt(err, ms());
    }
    // The caller can leave after dequeue while the shared build is running.
    // Listening for future abort events would miss this one.
    if (signal?.aborted) return abandonedRun(ms());
    // Claim once, before yielding. The next process loads only the bundle,
    // with no input or script deadline until a later run claims it.
    const options = { nodePath: this.options.nodePath ?? process.execPath, childFile, limits: this.limits };
    const { ready, armIdle } = this.rotateStandby(this.runStandby, () => prepareRun(options));
    // Nobody will read the answer: stop, so the next in line starts.
    const stop = () => ready.dispose();
    signal?.addEventListener("abort", stop, { once: true });
    let supervised;
    try {
      supervised = await ready.run(requestFileFor(request, this.limits).run);
    } finally {
      signal?.removeEventListener("abort", stop);
      armIdle();
    }
    const line = RUNNER_RESULT_SCHEMA.safeParse(supervised);
    if (!line.success) {
      console.error("[script-runner] the supervisor's answer isn't a run result", { issues: line.error.issues.slice(0, 3) });
      return { ok: false, code: "runner_error", message: "the script runner's answer isn't a run result", ms: ms() };
    }
    return toScriptRunResult(line.data, ms, modelStatePackSet(sliceAsModel(request.slice)));
  }
}
