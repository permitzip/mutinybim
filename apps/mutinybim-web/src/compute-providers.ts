/**
 * Where this server's heavy work runs: assistants' scripts and presentation
 * renders. Each is chosen once, as the server starts, and apart from the
 * other. A host that builds the app passes its own (`AppOptions.scripts`,
 * `AppOptions.renderer`, for instance from a web host adapter); what it leaves
 * out comes from the settings, as a server with no adapter gets it. The
 * features that use them never learn which one they got.
 */
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHILD_SHARES, childMemory, remoteRenderer, RenderJobError, renderServiceRenderer, scriptMachineRunner, type PresentationRenderer, type RenderServiceClientOptions, type ScriptMachineClientOptions } from "@permitzip/bim-mcp";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import type { RenderMachineConfig, ScriptMachineConfig, WebConfig } from "./config";
import { DEFAULT_RUNNER_DIR, localScripts, ScriptSandbox, scriptMachineIssue, scriptMachineScripts, scriptsOff, sealedScripts, type HostedScripts } from "./script-sandbox";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export interface ComputeProviders {
  readonly scripts: HostedScripts;
  /** Absent: a render job on this machine. */
  readonly renderer?: PresentationRenderer;
  /** What the start-up log says of each. Never a secret. */
  readonly where: { readonly scripts: string; readonly renders: string };
  /** Ends what was started here. A provider the host passed is the host's to end. */
  readonly dispose?: () => void;
}

/** The host's own providers where it passed one, else what the settings ask for. */
export function computeProviders(
  config: Pick<WebConfig, "render" | "scriptMachine" | "scripts">,
  given: { readonly scripts?: HostedScripts; readonly renderer?: PresentationRenderer } = {},
): ComputeProviders {
  const { scripts, dispose } = given.scripts ? { scripts: given.scripts, dispose: undefined } : scriptsFor(config);
  const renderer = given.renderer ?? renderMachineFor(config);
  return {
    scripts,
    ...(renderer ? { renderer } : {}),
    where: {
      scripts: given.scripts ? `the host's own: ${given.scripts.where}` : scriptsWords(config),
      renders: given.renderer ? "the host's own renderer" : machineWords(config.render && ("workerParts" in config.render || "worker" in config.render) ? "render worker" : "render machine", config.render) ?? "this machine",
    },
    ...(dispose ? { dispose } : {}),
  };
}

function scriptsWords(config: Pick<WebConfig, "scriptMachine" | "scripts">): string {
  const mode = config.scripts?.mode ?? "sealed";
  const machine = mode === "sealed" ? config.scriptMachine : null;
  const words = machineWords("script machine", machine);
  return !machine || !words ? mode : "issue" in machine ? words : `sealed, on the ${words}`;
}

/** A machine as the log names it: its host and what happens without it, or that it isn't set up. Null: none is set. */
function machineWords(name: string, machine: RenderMachineConfig | ScriptMachineConfig | null | undefined): string | null {
  if (!machine) return null;
  if ("issue" in machine) return `refused: the ${name} isn't set up`;
  return `${name} at ${new URL(machine.url).host}${machine.fallback === "local" ? ", else this machine" : ""}`;
}

/**
 * Who makes presentation renders: the render machine or the render workers
 * when they are configured, else (undefined) a render job on this machine, as
 * before. One that can't be reached refuses the render in words unless the operator chose
 * MUTINYBIM_WEB_RENDER_FALLBACK=local: rendering here instead would load the
 * shared machine the render machine exists to spare, and hide the outage.
 */
export function renderMachineFor(
  config: Pick<WebConfig, "render">,
  log: (line: string) => void = (line) => console.warn(`[mutinybim-web] ${line}`),
  /** Tests shorten how long a stopped render machine is waited for. */
  client: Pick<RenderServiceClientOptions, "wakeMs"> = {},
): PresentationRenderer | undefined {
  const chosen = config.render;
  if (!chosen) return undefined;
  if ("issue" in chosen) {
    log(chosen.issue);
    return async () => {
      throw new RenderJobError(chosen.issue);
    };
  }
  if (chosen.workerParts !== undefined) return remoteRenderer({ ...client, url: chosen.url, secret: chosen.secret, fallback: chosen.fallback, parallel: chosen.workerParts, ...(chosen.build ? { build: chosen.build } : {}), log });
  return renderServiceRenderer({ ...client, url: chosen.url, secret: chosen.secret, fallback: chosen.fallback, ...(chosen.build ? { build: chosen.build } : {}), log });
}

/**
 * Sealed scripts on the script machine when one is configured, else
 * (undefined) in this machine's box, as before. A script machine that can't
 * be reached refuses the script in words unless the operator chose
 * MUTINYBIM_WEB_SCRIPT_FALLBACK=local: running here instead would load the
 * shared machine the script machine exists to spare, and hide the outage.
 */
export function scriptMachineFor(
  config: Pick<WebConfig, "scriptMachine" | "scripts">,
  /** This machine's own box: used only for MUTINYBIM_WEB_SCRIPT_FALLBACK=local. */
  local: () => Pick<ScriptSandbox, "runHere">,
  log: (line: string) => void = (line) => console.warn(`[mutinybim-web] ${line}`),
  /** Tests shorten how long a stopped script machine is waited for. */
  client: Pick<ScriptMachineClientOptions, "wakeMs"> = {},
): HostedScripts | undefined {
  const chosen = config.scriptMachine;
  if (!chosen || (config.scripts?.mode ?? "sealed") !== "sealed") return undefined;
  if ("issue" in chosen) {
    log(chosen.issue);
    return scriptMachineIssue(chosen.issue);
  }
  const box = chosen.fallback === "local" ? local() : null;
  const machine = scriptMachineRunner({ ...client, url: chosen.url, secret: chosen.secret, fallback: chosen.fallback, ...(box ? { local: { run: (request) => box.runHere(request) } } : {}), ...(chosen.build ? { build: chosen.build } : {}), log });
  return scriptMachineScripts(machine, { ...(config.scripts?.maxRunning ? { maxRunning: config.scripts.maxRunning } : {}) });
}

/** The scripts setting as a runner: the sealed box (default; on the script machine when one is set), off, or this computer's own runner (loopback servers only). */
function scriptsFor(config: Pick<WebConfig, "scriptMachine" | "scripts">): { readonly scripts: HostedScripts; readonly dispose?: () => void } {
  const chosen = config.scripts ?? { mode: "sealed" };
  if (chosen.mode === "off") return { scripts: scriptsOff("Scripts are off on this server. Turn on a tool family with bim_enable_pack and use its tools, or run the script with the open-source kit on your own computer and send its output to bim_apply_output.") };
  if (chosen.mode === "local") {
    console.warn("[mutinybim-web] scripts run in plain local processes (MUTINYBIM_WEB_SCRIPTS=local): for one person's own computer only");
    const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT });
    return { scripts: localScripts(runner), dispose: () => runner.dispose() };
  }
  const box = () => new ScriptSandbox({ runnerDir: chosen.runnerDir ?? DEFAULT_RUNNER_DIR, workDir: path.join(os.tmpdir(), "mutinybim-script-requests"), holdMemory: () => childMemory.take(CHILD_SHARES.script), ...(chosen.maxRunning ? { maxRunning: chosen.maxRunning } : {}) });
  return { scripts: scriptMachineFor(config, box) ?? sealedScripts(box()) };
}
