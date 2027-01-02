// SPDX-License-Identifier: Apache-2.0
//
// Second slice of permitzip/mutinybim#3530: the command line for the read-only person driver.
//
// `person-driver.ts` is the session and its terminal prompt; it drives nothing itself. This file gives it a
// live screen: the hardened headless browser from `cdp-browser-driver.ts`, on one loopback page.
//
// - `personScreenFromDriver` is the `PersonScreen`. The page host is read through the driver's trusted-origin
//   check (an isolated world's native getter, never page script), as `host:port`. A look is the driver's view
//   snapshot plus the page's accessibility tree, and the view token must still be fresh after the tree is
//   read, so the screenshot and the numbered controls come from the same page.
// - `runPersonDriverCli` checks everything it reads before the browser starts: the arguments, the URL
//   (loopback only, as the driver's own command line requires) and the session manifest file, which must be a
//   valid screen policy manifest in `read-only` mode. It then opens a trace marked as a person's, launches the
//   browser, opens the page and runs the prompt on the terminal's own streams. It opens no listener of its
//   own. The browser and its temporary profile are closed on every way out.
//
// Click and type for a person (interact mode) are not here: the session still runs read-only only.

import { readFileSync } from "node:fs";
import path from "node:path";
import { type Readable, type Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createLoopbackAllowList, isStrictLoopbackHost, parseStrictNavigationUrl } from "./browser-driver-guard";
import {
  launchHardenedCdpDriver,
  type CdpBrowserDriver,
  type LaunchHardenedCdpDriverOptions,
  type LaunchedCdpBrowserDriver,
} from "./cdp-browser-driver";
import { knownEvidence, unknownEvidence, type Evidence } from "./fail-closed-evidence";
import { PersonSession, runPersonPrompt, type PersonLook, type PersonPromptEnding, type PersonScreen } from "./person-driver";
import { policyManifestSchema, type PolicyManifest } from "./policy-replay";
import { createTraceStoreWriter, type TraceStoreWriter, type TraceWriterOptions } from "./trace-store";

// ---------------------------------------------------------------------------
// 1. The live screen
// ---------------------------------------------------------------------------

/** The part of the driver a person's screen uses: reads only, no input. */
export type PersonDriverSurface = Pick<
  CdpBrowserDriver,
  "readTrustedOrigin" | "captureViewSnapshot" | "readAccessibilityTree" | "isViewTokenFresh"
>;

/**
 * A `PersonScreen` over the hardened browser driver. The host is `unknown` whenever the trusted-origin check
 * refuses or fails, so the policy refuses the step. A look throws when any part of it fails, or when the page
 * moved on while the tree was read; the session turns that into a refused look.
 */
export function personScreenFromDriver(driver: PersonDriverSurface): PersonScreen {
  return {
    async pageHost(): Promise<Evidence<string>> {
      try {
        const origin = await driver.readTrustedOrigin();
        // `host` keeps the brackets of an IPv6 address, so this is the origin without its scheme.
        return origin.ok ? knownEvidence(`${origin.host}:${String(origin.port)}`) : unknownEvidence(origin.code);
      } catch {
        return unknownEvidence("origin_read_failed");
      }
    },
    async look(): Promise<PersonLook> {
      const snapshot = await driver.captureViewSnapshot();
      const tree = await driver.readAccessibilityTree();
      if (!driver.isViewTokenFresh(snapshot.viewToken)) {
        throw new Error("the page changed while its accessibility tree was read");
      }
      return {
        viewToken: snapshot.viewToken,
        screenshot: new Uint8Array(Buffer.from(snapshot.screenshotBase64, "base64")),
        tree,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Arguments and the manifest file
// ---------------------------------------------------------------------------

export interface PersonDriverCliOptions {
  readonly url: string;
  readonly manifestPath: string;
  readonly traceDir: string;
  readonly keepScreenshots: boolean;
  readonly timeoutMs: number;
  readonly executablePath?: string;
}

export type PersonDriverCliArgs =
  | { readonly ok: true; readonly options: PersonDriverCliOptions }
  | { readonly ok: false; readonly help: true }
  | { readonly ok: false; readonly help: false; readonly message: string };

export const PERSON_DRIVER_USAGE =
  "Usage: node --import tsx tools/ui/person-driver-cli.ts <loopback-url> --manifest <manifest.json> --trace-dir <dir> [--keep-screenshots] [--timeout-ms <ms>] [--chrome <path>]";

const VALUE_OPTIONS = new Set(["--url", "--manifest", "--trace-dir", "--timeout-ms", "--chrome"]);

/** Reads the command line. Every value option takes `--name value` or `--name=value`. */
export function parsePersonDriverArgs(args: readonly string[]): PersonDriverCliArgs {
  const values = new Map<string, string>();
  let url: string | undefined;
  let keepScreenshots = false;
  const fail = (message: string): PersonDriverCliArgs => ({ ok: false, help: false, message });

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === undefined) continue;
    if (arg === "--help" || arg === "-h") return { ok: false, help: true };
    if (arg === "--keep-screenshots") {
      keepScreenshots = true;
      continue;
    }
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--") && eq > 0 ? arg.slice(0, eq) : arg;
    if (VALUE_OPTIONS.has(name)) {
      let value: string | undefined;
      if (name !== arg) {
        value = arg.slice(eq + 1).trim();
      } else {
        value = args[i + 1];
        i += 1;
      }
      if (value === undefined || value === "" || value.startsWith("-")) return fail(`${name} needs a value.`);
      if (values.has(name)) return fail(`${name} was given twice.`);
      values.set(name, value);
      continue;
    }
    if (arg.startsWith("-")) return fail(`unknown option "${arg}".`);
    if (url !== undefined) return fail(`unexpected extra argument "${arg}".`);
    url = arg;
  }

  const flagUrl = values.get("--url");
  if (flagUrl !== undefined && url !== undefined) return fail("give the page URL once.");
  const targetUrl = flagUrl ?? url;
  if (targetUrl === undefined) return fail("missing the loopback page URL.");
  const manifestPath = values.get("--manifest");
  if (manifestPath === undefined) return fail("missing --manifest <manifest.json>.");
  const traceDir = values.get("--trace-dir");
  if (traceDir === undefined) return fail("missing --trace-dir <dir>.");

  let timeoutMs = 15_000;
  const rawTimeout = values.get("--timeout-ms");
  if (rawTimeout !== undefined) {
    const parsed = Number(rawTimeout);
    if (!Number.isFinite(parsed) || parsed < 1000) return fail("--timeout-ms must be a number >= 1000.");
    timeoutMs = Math.floor(parsed);
  }
  const executablePath = values.get("--chrome");
  return {
    ok: true,
    options: {
      url: targetUrl,
      manifestPath,
      traceDir,
      keepScreenshots,
      timeoutMs,
      ...(executablePath !== undefined ? { executablePath } : {}),
    },
  };
}

export type ReadManifestResult =
  | { readonly ok: true; readonly manifest: PolicyManifest }
  | { readonly ok: false; readonly message: string };

/**
 * Reads the session manifest from a file, checked once here: JSON, then the policy's own manifest schema, then
 * read-only mode, because that is the only mode the person driver runs in. Every message names the file.
 */
export function readPersonManifest(filePath: string, read: (file: string) => string = (file) => readFileSync(file, "utf8")): ReadManifestResult {
  let text: string;
  try {
    text = read(filePath);
  } catch {
    return { ok: false, message: `cannot read the manifest file ${filePath}.` };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, message: `the manifest file ${filePath} is not JSON.` };
  }
  const parsed = policyManifestSchema.safeParse(json);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".") || "(top level)"))].join(", ");
    return { ok: false, message: `the manifest file ${filePath} is not a valid screen policy manifest (check: ${fields}).` };
  }
  if (parsed.data.mode !== "read-only") {
    return { ok: false, message: `the manifest file ${filePath} is in "${parsed.data.mode}" mode; the person driver runs only in read-only mode.` };
  }
  return { ok: true, manifest: parsed.data };
}

// ---------------------------------------------------------------------------
// 3. The command line
// ---------------------------------------------------------------------------

export interface PersonDriverCliIo {
  readonly input?: Readable;
  readonly output?: Writable;
  readonly stderr?: (line: string) => void;
  readonly signal?: AbortSignal;
}

export interface PersonDriverCliDependencies {
  readonly launchDriver?: (options: LaunchHardenedCdpDriverOptions) => Promise<LaunchedCdpBrowserDriver>;
  readonly openTrace?: (options: TraceWriterOptions) => TraceStoreWriter;
  readonly readFile?: (file: string) => string;
  readonly now?: () => number;
}

/**
 * Runs a read-only person session against one loopback page.
 *
 * Exit codes:
 * - `0`: the person quit, or the input ended
 * - `1`: the browser could not start or open the page, or the trace stopped recording
 * - `2`: bad arguments, a page that is not loopback, a bad manifest file, or a trace folder that cannot be used
 */
export async function runPersonDriverCli(
  args: readonly string[],
  io: PersonDriverCliIo = {},
  deps: PersonDriverCliDependencies = {},
): Promise<number> {
  const output = io.output ?? process.stdout;
  const stderr = io.stderr ?? ((line: string) => console.error(line));

  const parsedArgs = parsePersonDriverArgs(args);
  if (!parsedArgs.ok) {
    if (parsedArgs.help) {
      output.write(`${PERSON_DRIVER_USAGE}\n`);
      return 0;
    }
    stderr(`Error: ${parsedArgs.message}`);
    stderr(PERSON_DRIVER_USAGE);
    return 2;
  }
  const options = parsedArgs.options;

  const target = parseStrictNavigationUrl(options.url);
  if (!target.ok) {
    stderr(`Error: invalid page URL: ${target.message}`);
    return 2;
  }
  if (!isStrictLoopbackHost(target.host)) {
    stderr(`Error: page host "${target.host}" is not a strict loopback host.`);
    return 2;
  }

  const read = readPersonManifest(options.manifestPath, deps.readFile);
  if (!read.ok) {
    stderr(`Error: ${read.message}`);
    return 2;
  }

  let trace: TraceStoreWriter;
  try {
    trace = (deps.openTrace ?? createTraceStoreWriter)({
      traceDir: options.traceDir,
      sessionId: read.manifest.sessionId,
      screenshotsOptIn: options.keepScreenshots,
      actor: "person",
    });
  } catch (err) {
    stderr(`Error: cannot open the trace folder: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }

  let driver: LaunchedCdpBrowserDriver | null = null;
  try {
    driver = await (deps.launchDriver ?? launchHardenedCdpDriver)({
      allowedHosts: createLoopbackAllowList([target.port], { hosts: [target.host], schemes: [target.scheme] }),
      loopbackOnly: true,
      ...(options.executablePath !== undefined ? { executablePath: options.executablePath } : {}),
      launchTimeoutMs: options.timeoutMs,
      commandTimeoutMs: options.timeoutMs,
    });
    const navigation = await driver.navigate(target.href, { waitForLoad: true, waitForLoadMs: options.timeoutMs });
    if (navigation.decision === "refuse") {
      stderr(`Error: the browser refused the page (${navigation.code}): ${navigation.message}`);
      return 1;
    }

    output.write(`person session ${read.manifest.sessionId} on ${target.sanitizedUrl}; trace in ${trace.traceDir}\n`);
    const session = new PersonSession(read.manifest, trace, personScreenFromDriver(driver), deps.now);
    const ending: PersonPromptEnding = await runPersonPrompt(session, {
      input: io.input ?? process.stdin,
      output,
      ...(io.signal ? { signal: io.signal } : {}),
    });
    output.write(`session ended (${ending})\n`);
    return ending === "trace_stopped" ? 1 : 0;
  } catch (err) {
    stderr(`Error: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  } finally {
    if (driver) {
      await driver.close().catch((err: unknown) => {
        stderr(`Error: the browser did not close cleanly: ${err instanceof Error ? err.message : String(err)}`);
      });
    }
  }
}

const isMain =
  typeof process !== "undefined" &&
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const abort = new AbortController();
  process.once("SIGINT", () => abort.abort());
  void runPersonDriverCli(process.argv.slice(2), { signal: abort.signal }).then((code) => {
    process.exitCode = code;
  });
}
