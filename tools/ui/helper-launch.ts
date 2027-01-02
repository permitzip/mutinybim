// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3510: one way to plan the start of every
// helper process, with an allow-listed environment that holds no keys.
//
// A helper is any program a computer-use driver starts: the fresh browser
// today, later a desktop helper or an app adapter's command. A child process
// inherits the parent's whole environment by default, and ours can hold model
// provider keys, signing keys and tokens. `planHelperLaunch` works out exactly
// what would run and with what, and a driver passes its result to `spawn`
// unchanged.
//
// Core invariants:
// - The child's environment is built from a short allow-list per platform
//   (system paths, the temp folder, the locale and, on Linux, the display),
//   plus `DO_NOT_TRACK=1` and the helper's own telemetry-off variables.
//   Nothing else passes through. Windows names match without regard to case
//   and appear once. `HOME` and `USERPROFILE` are left out on purpose.
// - Fail closed: if the environment cannot be built (a required system
//   variable is missing, a value holds a NUL, a telemetry setting is not
//   a recognized opt-out, or reading our
//   own environment throws), nothing starts. There is no fallback to the
//   parent's environment.
// - A pinned helper is described as an app adapter's executable
//   (`AdapterExecutableSchema` in `app-adapter.ts`: an absolute path that is
//   not a shell, argv with no shell syntax, a `sha384:` digest), and its file
//   must hash to that digest before it runs (`computeSha384Digest`,
//   `timingSafeEqualSha384`). The browser already on the machine is the one
//   unpinned kind, and it is named as such.
// - Fixed arguments and no shell: `shell: false`, an absolute program path, no
//   NUL in any argument, and on Windows a `.bat` or `.cmd` is refused because
//   it would run through a shell.
// - A helper that speaks JSON lines on stdin and stdout must send its protocol
//   version and rule list as its first line; `checkHelperHandshake` refuses
//   unless both match exactly. The line is outside data, checked once here
//   with a schema.
// - The trace record names the helper, its version, its digest kind and
//   digest, and the names, never the values, of the variables it was given.
//
// Pure: nothing here starts a process. The only read is the pinned helper's
// file, through an injectable `readFile`.

import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { systemChromiumPaths } from "./chromium-paths";
import {
  AdapterExecutableSchema,
  Sha384DigestSchema,
  computeSha384Digest,
  timingSafeEqualSha384,
  type Sha384Digest,
} from "./app-adapter";

// ---------------------------------------------------------------------------
// 1. The allow-list
// ---------------------------------------------------------------------------

export type HelperPlatformKey = "win32" | "posix";

/** Variables a helper may inherit. Nothing else passes through. */
export const HELPER_ENV_ALLOW: Readonly<Record<HelperPlatformKey, readonly string[]>> = Object.freeze({
  win32: Object.freeze(["SystemRoot", "SystemDrive", "windir", "PATH", "PATHEXT", "TEMP", "TMP", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"]),
  posix: Object.freeze(["PATH", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR"]),
});

/** Variables without which the platform's own programs do not run. A missing one means the environment cannot be built. */
export const HELPER_ENV_REQUIRED: Readonly<Record<HelperPlatformKey, readonly string[]>> = Object.freeze({
  win32: Object.freeze(["SystemRoot"]),
  posix: Object.freeze([]),
});

/** Set for every helper, whatever its own telemetry variables are. */
export const TELEMETRY_OFF: Readonly<Record<string, string>> = Object.freeze({ DO_NOT_TRACK: "1" });

// An opt-out is a specific name and value. Extend this list only for a documented
// switch, never for a caller-selected environment key or an arbitrary string.
const optOuts = z.strictObject({
  DO_NOT_TRACK: z.literal("1").optional(),
  HELPER_TELEMETRY_OPTOUT: z.literal("1").optional(),
  DOTNET_CLI_TELEMETRY_OPTOUT: z.literal("1").optional(),
  OTEL_SDK_DISABLED: z.literal("true").optional(),
});

export const HELPER_REFUSAL_REASONS = ["helper_env_refused", "helper_launch_refused", "digest_mismatch", "helper_protocol_mismatch"] as const;
export type HelperRefusalReason = (typeof HELPER_REFUSAL_REASONS)[number];

export interface HelperRefusal {
  readonly outcome: "refuse";
  readonly reason: HelperRefusalReason;
  readonly ruleId: string;
  readonly detail: string;
}

const refuse = (reason: HelperRefusalReason, ruleId: string, detail: string): HelperRefusal => ({ outcome: "refuse", reason, ruleId, detail });

export const helperPlatformKey = (platform: NodeJS.Platform): HelperPlatformKey => (platform === "win32" ? "win32" : "posix");

export type HelperEnvResult =
  | { readonly outcome: "allow"; readonly env: Readonly<Record<string, string>>; readonly passed: readonly string[] }
  | HelperRefusal;

/**
 * The child's whole environment. Any problem, including an exception while reading our own environment, is a
 * refusal, never a quiet fallback to `process.env`.
 */
export function buildHelperEnv(
  parent: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  telemetryOff: Readonly<Record<string, string>> = {},
): HelperEnvResult {
  try {
    const key = helperPlatformKey(platform);
    const fold = key === "win32" ? (name: string) => name.toUpperCase() : (name: string) => name;
    const allow = new Map(HELPER_ENV_ALLOW[key].map((name) => [fold(name), name]));
    const env: Record<string, string> = {};
    Object.setPrototypeOf(env, null);
    for (const [name, value] of Object.entries(parent)) {
      const canonical = allow.get(fold(name));
      if (canonical === undefined || typeof value !== "string" || canonical in env) continue;
      if (value.includes("\0")) return refuse("helper_env_refused", "helper.env.nul", `The variable ${canonical} holds a NUL character.`);
      env[canonical] = value;
    }
    for (const name of HELPER_ENV_REQUIRED[key]) {
      if (!env[name]?.trim()) {
        return refuse("helper_env_refused", "helper.env.required", `The variable ${name} is not set, so the helper's environment cannot be built.`);
      }
    }
    const optOut = optOuts.safeParse(telemetryOff);
    if (!optOut.success) {
      return refuse("helper_env_refused", "helper.env.telemetry", "Use only supported telemetry opt-outs with their exact disabled values.");
    }
    for (const [name, value] of Object.entries(optOut.data)) {
      if (value === undefined) return refuse("helper_env_refused", "helper.env.telemetry", "An opt-out requires a value.");
      env[name] = value;
    }
    Object.assign(env, TELEMETRY_OFF);
    return { outcome: "allow", env: Object.freeze(env), passed: Object.freeze(Object.keys(env).sort()) };
  } catch {
    return refuse("helper_env_refused", "helper.env.unreadable", "Our own environment could not be read, so the helper does not start.");
  }
}

// ---------------------------------------------------------------------------
// 2. The handshake
// ---------------------------------------------------------------------------

export interface HelperHandshake {
  /** The protocol version the driver speaks. The helper must report exactly this. */
  readonly protocol: number;
  /** The rules the helper must say it implements: no more, no fewer. */
  readonly rules: readonly string[];
}

const handshakeShape = {
  protocol: z.number().int().nonnegative(),
  rules: z.array(z.string().min(1).max(128).refine(rule => rule === rule.trim() && !/\p{Cc}/u.test(rule)))
    .max(256).refine(rules => new Set(rules).size === rules.length),
};

/** The helper's first stdout line. A newer helper can add fields, but the two required fields stay exact. */
export const helperHandshakeLineSchema = z.looseObject(handshakeShape);
const expectedHandshakeSchema = z.strictObject(handshakeShape);

/** The most a helper may write before its handshake line ends. */
export const HELPER_HANDSHAKE_MAX_BYTES = 64 * 1024;

export type HelperHandshakeDecision = { readonly outcome: "allow"; readonly reason: "allowed"; readonly ruleId: string } | HelperRefusal;

/** Checks a helper's first stdout line against what the driver expects. A driver stops the helper on a refusal. */
export function checkHelperHandshake(line: unknown, expected: HelperHandshake): HelperHandshakeDecision {
  if (typeof line !== "string") return refuse("helper_protocol_mismatch", "helper.handshake.missing", "The helper gave no handshake line.");
  if (Buffer.byteLength(line, "utf8") > HELPER_HANDSHAKE_MAX_BYTES) return refuse("helper_protocol_mismatch", "helper.handshake.too_long", "The helper's first line is too long.");
  if (/[\r\n]/.test(line.replace(/\r?\n$/, ""))) return refuse("helper_protocol_mismatch", "helper.handshake.lines", "Expected one JSON line.");
  if (!expectedHandshakeSchema.safeParse(expected).success) return refuse("helper_protocol_mismatch", "helper.handshake.expected", "Invalid expected protocol or rules.");
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return refuse("helper_protocol_mismatch", "helper.handshake.not_json", "The helper's first line is not JSON.");
  }
  const parsed = helperHandshakeLineSchema.safeParse(value);
  if (!parsed.success) {
    return refuse("helper_protocol_mismatch", "helper.handshake.shape", "The helper's first line has no protocol version and rule list.");
  }
  if (parsed.data.protocol !== expected.protocol) {
    return refuse("helper_protocol_mismatch", "helper.handshake.protocol", `The helper speaks protocol ${parsed.data.protocol}, not ${expected.protocol}.`);
  }
  const want = [...new Set(expected.rules)].sort();
  const got = [...new Set(parsed.data.rules)].sort();
  const missing = want.filter((rule) => !got.includes(rule));
  const extra = got.filter((rule) => !want.includes(rule));
  if (missing.length > 0 || extra.length > 0) {
    const parts = [missing.length > 0 ? `missing ${missing.join(", ")}` : "", extra.length > 0 ? `unexpected ${extra.join(", ")}` : ""].filter(Boolean);
    return refuse("helper_protocol_mismatch", "helper.handshake.rules", `The helper's rule list does not match (${parts.join("; ")}).`);
  }
  return { outcome: "allow", reason: "allowed", ruleId: "helper.handshake.match" };
}

// ---------------------------------------------------------------------------
// 3. Planning a launch
// ---------------------------------------------------------------------------

/** Which binary runs: one pinned by a committed sha384 digest, or the browser already on the machine. */
export type HelperBinary = { readonly kind: "pinned"; readonly sha384: Sha384Digest } | { readonly kind: "system-browser" };

export interface HelperSpec {
  readonly name: string;
  /** The version expected, recorded in the trace. For the system browser, what it reported once known. */
  readonly version: string;
  /** An absolute path to the program. */
  readonly executable: string;
  readonly binary: HelperBinary;
  /** Fixed arguments, passed as they are with no shell. */
  readonly args: readonly string[];
  /** The helper's working folder: inside the run's temp folder. */
  readonly cwd: string;
  /** The helper's own telemetry-off variables, added to `DO_NOT_TRACK=1`. */
  readonly telemetryOff?: Readonly<Record<string, string>> | undefined;
  /** Present for a helper that speaks JSON lines on stdin and stdout. Its streams are piped; otherwise ignored. */
  readonly handshake?: HelperHandshake | undefined;
}

// Validate and snapshot before checking paths or reading a pinned executable.
// An unknown kind must never select the system browser exception.
const launchText = z.string().min(1).refine(text => text === text.trim() && !/\p{Cc}/u.test(text));
const helperSpecSchema = z.strictObject({
  name: launchText,
  version: launchText,
  executable: launchText,
  cwd: launchText,
  binary: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("pinned"), sha384: Sha384DigestSchema }),
    z.strictObject({ kind: z.literal("system-browser") }),
  ]),
  args: z.array(z.string().refine(arg => !arg.includes("\0"))),
  telemetryOff: z.record(z.string(), z.string()).optional(),
  handshake: expectedHandshakeSchema.optional(),
});

function localAbsolutePath(value: string, windows: boolean): boolean {
  if (windows) {
    // A leading slash alone is relative to the current drive on Windows.
    return /^[a-z]:[\\/]/i.test(value) && !value.slice(2).includes(":") && !value.split(/[\\/]/).includes("..");
  }
  return path.posix.isAbsolute(value) && !value.split("/").includes("..");
}

function isSystemBrowser(file: string, platform: NodeJS.Platform): boolean {
  const installed = systemChromiumPaths(platform);
  if (platform !== "win32") return installed.includes(file);
  const windowsPath = file.replaceAll("/", "\\").toLowerCase();
  return installed.some(candidate => candidate.toLowerCase() === windowsPath);
}

/** What the trace records about a helper. Variable names only, never values. */
export interface HelperTrace {
  readonly name: string;
  readonly version: string;
  readonly binary: HelperBinary["kind"];
  readonly sha384: Sha384Digest | null;
  readonly passed: readonly string[];
}

/** Exactly what a driver passes to `spawn(command, args, options)`. */
export interface HelperLaunchPlan {
  readonly outcome: "allow";
  readonly command: string;
  readonly args: readonly string[];
  readonly options: {
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly shell: false;
    readonly windowsHide: true;
    readonly windowsVerbatimArguments: false;
    readonly stdio: "ignore" | readonly ["pipe", "pipe", "ignore"];
  };
  readonly handshake: HelperHandshake | null;
  readonly trace: HelperTrace;
}

export interface HelperLaunchDeps {
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly readFile?: (file: string) => Uint8Array;
}

/** Refuses unless the file's sha384 digest is the pinned one. The detail says how to fix it. */
export function checkHelperDigest(
  file: string,
  expected: Sha384Digest,
  readFile: (file: string) => Uint8Array = readFileSync,
): { readonly outcome: "allow"; readonly sha384: Sha384Digest } | HelperRefusal {
  let bytes: Uint8Array;
  try {
    bytes = readFile(file);
  } catch {
    return refuse("digest_mismatch", "helper.digest.unreadable", `The helper file ${path.basename(file)} could not be read, so its digest cannot be checked.`);
  }
  const actual = computeSha384Digest(bytes);
  if (!timingSafeEqualSha384(expected, actual)) {
    return refuse(
      "digest_mismatch",
      "helper.digest.mismatch",
      `The helper file ${path.basename(file)} has ${actual.slice(0, 23)}…, not the pinned ${expected.slice(0, 23)}…. Reinstall the pinned version, or update the committed digest in the same change that upgrades the helper.`,
    );
  }
  return { outcome: "allow", sha384: actual };
}

/**
 * Works out what would run, with what. A refusal means nothing may start. A driver spawns the plan's command, args and
 * options as they are, and for a helper with a handshake reads its first stdout line (at most
 * `HELPER_HANDSHAKE_MAX_BYTES`) into `checkHelperHandshake` before sending it anything.
 */
export function planHelperLaunch(input: HelperSpec, deps: HelperLaunchDeps = {}): HelperLaunchPlan | HelperRefusal {
  const parsed = helperSpecSchema.safeParse(input);
  if (!parsed.success) return refuse("helper_launch_refused", "helper.launch.spec", "Invalid helper specification.");
  const spec = parsed.data;
  const platform = deps.platform ?? process.platform;
  const windows = platform === "win32";
  if (!localAbsolutePath(spec.executable, windows) || !localAbsolutePath(spec.cwd, windows)) {
    return refuse("helper_launch_refused", "helper.launch.absolute", "Use absolute local paths for the helper and its working folder.");
  }
  if (windows && /\.(bat|cmd)$/i.test(spec.executable)) {
    return refuse("helper_launch_refused", "helper.launch.batch", "A batch file runs through a shell, so it cannot be a helper.");
  }
  const built = buildHelperEnv(deps.env ?? process.env, platform, spec.telemetryOff);
  if (built.outcome === "refuse") return built;
  let digest: Sha384Digest | null = null;
  if (spec.binary.kind === "system-browser") {
    if (!isSystemBrowser(spec.executable, platform)) {
      return refuse("helper_launch_refused", "helper.launch.browser", "Only a known system browser location can run unpinned. Pin a custom installation.");
    }
  } else {
    const described = AdapterExecutableSchema.safeParse({ pathPattern: spec.executable, sha384: spec.binary.sha384, argsTemplate: [...spec.args] });
    if (!described.success) {
      return refuse(
        "helper_launch_refused",
        "helper.launch.adapter_executable",
        `The pinned helper is not a valid app adapter executable: ${described.error.issues.map((issue) => issue.message).join("; ")}`,
      );
    }
    const checked = checkHelperDigest(spec.executable, spec.binary.sha384 as Sha384Digest, deps.readFile);
    if (checked.outcome === "refuse") return checked;
    digest = checked.sha384;
  }
  return {
    outcome: "allow",
    command: spec.executable,
    args: Object.freeze([...spec.args]),
    options: Object.freeze({
      cwd: spec.cwd,
      env: built.env,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: false,
      stdio: spec.handshake ? (Object.freeze(["pipe", "pipe", "ignore"]) as readonly ["pipe", "pipe", "ignore"]) : "ignore",
    }),
    handshake: spec.handshake ? Object.freeze({ protocol: spec.handshake.protocol, rules: Object.freeze(spec.handshake.rules) }) : null,
    trace: Object.freeze({ name: spec.name, version: spec.version, binary: spec.binary.kind, sha384: digest, passed: built.passed }),
  };
}
