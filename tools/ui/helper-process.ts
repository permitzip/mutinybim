// SPDX-License-Identifier: Apache-2.0
//
// Part of permitzip/mutinybim#3525: the process rules for a Windows desktop
// helper, rules 1 to 3.
//
// A desktop driver asks a small helper (a PowerShell script for the read-only
// spike, a .NET program later) to read a window's tree or capture it. Known
// failures in other Windows bridges come from long-lived helpers and loose
// pipes: a UI Automation provider cache that goes bad after one timeout and
// stays bad for the life of the process, a console window that flashes and
// takes focus, and non-ASCII names that arrive as `?`. So this wrapper:
//
// 1. **One operation per process.** Each request gets a fresh helper process
//    that writes one reply and exits, so no bad cache carries over. A helper
//    that does not exit is ended at the timeout. One
//    spare process is started ahead of time, so a call waits only for its own
//    work, and a new spare is started as soon as one is taken.
// 2. **No console window and no shell.** Every start uses `windowsHide: true`
//    and `shell: false`. The environment is exactly what the caller passes:
//    nothing is inherited from this process.
// 3. **UTF-8 JSON lines.** The request is one JSON line in UTF-8 on stdin,
//    with no byte order mark, and stdin is closed. The reply is exactly one
//    JSON line on stdout. A byte order mark, bytes that are not UTF-8, a
//    second line, a reply cut short, output over the size cap, or no reply
//    before the timeout all refuse with a named code, and the process is
//    ended. A reply is never repaired.
//
// The reply is outside data: the wrapper returns it as `unknown` and the
// caller checks it with its own schema. Stderr is counted, never returned,
// since a helper's error text can hold window titles. The wrapper reads
// nothing from the screen itself; the helper script, its probes and a live
// run are later slices. The environment and the pinned program come from the
// caller, so the allow-listed launch plan from the helper process rules
// (#3510) can supply them.

import { EventEmitter } from "node:events";
import { spawn as nodeSpawn } from "node:child_process";

// ---------------------------------------------------------------------------
// 1. Shapes
// ---------------------------------------------------------------------------

/** Spawn options every helper start uses. Fixed, not caller-chosen. */
export interface HelperSpawnOptions {
  readonly windowsHide: true;
  readonly shell: false;
  readonly stdio: readonly ["pipe", "pipe", "pipe"];
  readonly env: Readonly<Record<string, string>>;
  readonly cwd?: string;
}

/** The parts of a child process the wrapper uses, so tests can pass a fake. */
export interface HelperChild {
  readonly stdin: { write(chunk: Uint8Array): unknown; end(): unknown } | null;
  readonly stdout: EventEmitter | null;
  readonly stderr: EventEmitter | null;
  /** After the process ended and its pipes closed, so all of stdout has arrived. */
  on(event: "close", listener: (code: number | null, signal: string | null) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  kill(): boolean;
}

export type SpawnHelper = (command: string, args: readonly string[], options: HelperSpawnOptions) => HelperChild;

export const HELPER_REFUSAL_CODES = [
  "pool_closed",
  "bad_request",
  "start_failed",
  "timeout",
  "output_too_large",
  "bad_encoding",
  "byte_order_mark",
  "extra_output",
  "reply_cut_short",
  "bad_json",
  "helper_failed",
] as const;
export type HelperRefusalCode = (typeof HELPER_REFUSAL_CODES)[number];

export type HelperResult =
  | { readonly ok: true; readonly reply: unknown; readonly stderrBytes: number }
  | { readonly ok: false; readonly code: HelperRefusalCode; readonly detail: string; readonly stderrBytes: number };

export interface HelperPoolOptions {
  readonly command: string;
  readonly args?: readonly string[];
  /** The helper's whole environment. Nothing else is passed. */
  readonly env: Readonly<Record<string, string>>;
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly maxReplyBytes?: number;
  /** Start a spare process ahead of the first call. On by default. */
  readonly keepSpare?: boolean;
  readonly spawn?: SpawnHelper;
}

export const DEFAULT_HELPER_TIMEOUT_MS = 10_000;
export const MAX_HELPER_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_REPLY_BYTES = 8 * 1024 * 1024;
export const MAX_REQUEST_BYTES = 64 * 1024;

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;

/** The only spawn options a helper ever gets. */
export function helperSpawnOptions(env: Readonly<Record<string, string>>, cwd?: string): HelperSpawnOptions {
  return {
    windowsHide: true,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...env },
    ...(cwd !== undefined ? { cwd } : {}),
  };
}

const defaultSpawn: SpawnHelper = (command, args, options) =>
  nodeSpawn(command, [...args], {
    windowsHide: options.windowsHide,
    shell: options.shell,
    stdio: [...options.stdio],
    env: { ...options.env },
    ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
  }) as unknown as HelperChild;

// ---------------------------------------------------------------------------
// 2. Reading one reply
// ---------------------------------------------------------------------------

function concat(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/**
 * Decodes a helper's whole stdout as exactly one UTF-8 JSON line. Pure, so the
 * wire rules can be tested on bytes alone.
 */
export function decodeHelperReply(bytes: Uint8Array): { ok: true; reply: unknown } | { ok: false; code: HelperRefusalCode; detail: string } {
  if (bytes.length >= 3 && bytes[0] === UTF8_BOM[0] && bytes[1] === UTF8_BOM[1] && bytes[2] === UTF8_BOM[2]) {
    return { ok: false, code: "byte_order_mark", detail: "The reply starts with a byte order mark." };
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, code: "bad_encoding", detail: "The reply is not valid UTF-8." };
  }
  const newline = text.indexOf("\n");
  if (newline < 0) {
    return { ok: false, code: "reply_cut_short", detail: "The reply ended before its end of line." };
  }
  const rest = text.slice(newline + 1);
  if (rest.length > 0) {
    return { ok: false, code: "extra_output", detail: "The helper wrote more than one line." };
  }
  const line = text.slice(0, newline).replace(/\r$/, "");
  try {
    return { ok: true, reply: JSON.parse(line) as unknown };
  } catch {
    return { ok: false, code: "bad_json", detail: "The reply line is not JSON." };
  }
}

/** Encodes one request as a UTF-8 JSON line with no byte order mark. */
export function encodeHelperRequest(request: unknown): { ok: true; bytes: Uint8Array } | { ok: false; detail: string } {
  let json: string | undefined;
  try {
    json = JSON.stringify(request);
  } catch {
    return { ok: false, detail: "The request cannot be written as JSON." };
  }
  if (json === undefined) return { ok: false, detail: "The request cannot be written as JSON." };
  const bytes = new TextEncoder().encode(`${json}\n`);
  if (bytes.length > MAX_REQUEST_BYTES) return { ok: false, detail: `The request is over ${MAX_REQUEST_BYTES} bytes.` };
  return { ok: true, bytes };
}

// ---------------------------------------------------------------------------
// 3. The pool: one operation per process, one spare ahead
// ---------------------------------------------------------------------------

interface Started {
  readonly child: HelperChild;
  readonly chunks: Uint8Array[];
  bytes: number;
  stderrBytes: number;
  exited: boolean;
  exitCode: number | null;
  error?: Error;
  readonly events: EventEmitter;
}

function toBytes(chunk: unknown): Uint8Array {
  if (chunk instanceof Uint8Array) return chunk;
  return new TextEncoder().encode(String(chunk));
}

export class HelperPool {
  private readonly command: string;
  private readonly args: readonly string[];
  private readonly options: HelperSpawnOptions;
  private readonly timeoutMs: number;
  private readonly maxReplyBytes: number;
  private readonly keepSpare: boolean;
  private readonly spawnHelper: SpawnHelper;
  private spare: Started | undefined;
  private closed = false;
  /** How many helper processes this pool has started, for tests and reports. */
  started = 0;

  constructor(options: HelperPoolOptions) {
    this.command = options.command;
    this.args = [...(options.args ?? [])];
    this.options = helperSpawnOptions(options.env, options.cwd);
    this.timeoutMs = Math.min(MAX_HELPER_TIMEOUT_MS, Math.max(1, Math.floor(options.timeoutMs ?? DEFAULT_HELPER_TIMEOUT_MS)));
    this.maxReplyBytes = Math.max(1, Math.floor(options.maxReplyBytes ?? DEFAULT_MAX_REPLY_BYTES));
    this.keepSpare = options.keepSpare ?? true;
    this.spawnHelper = options.spawn ?? defaultSpawn;
    if (this.keepSpare) this.spare = this.start();
  }

  private start(): Started | undefined {
    let child: HelperChild;
    try {
      child = this.spawnHelper(this.command, this.args, this.options);
    } catch {
      return undefined;
    }
    this.started += 1;
    const started: Started = { child, chunks: [], bytes: 0, stderrBytes: 0, exited: false, exitCode: null, events: new EventEmitter() };
    child.stdout?.on("data", (chunk: unknown) => {
      const bytes = toBytes(chunk);
      started.chunks.push(bytes);
      started.bytes += bytes.length;
      started.events.emit("data");
    });
    child.stderr?.on("data", (chunk: unknown) => {
      started.stderrBytes += toBytes(chunk).length;
    });
    child.on("close", (code) => {
      started.exited = true;
      started.exitCode = code;
      started.events.emit("exit");
    });
    child.on("error", (error) => {
      started.error = error;
      started.exited = true;
      started.events.emit("exit");
    });
    return started;
  }

  /**
   * Runs one request on its own helper process and returns its one reply.
   * The process is ended afterwards whatever happened.
   */
  run(request: unknown): Promise<HelperResult> {
    if (this.closed) return Promise.resolve({ ok: false, code: "pool_closed", detail: "The helper pool is closed.", stderrBytes: 0 });
    const encoded = encodeHelperRequest(request);
    if (!encoded.ok) return Promise.resolve({ ok: false, code: "bad_request", detail: encoded.detail, stderrBytes: 0 });

    const current = this.spare ?? this.start();
    this.spare = this.keepSpare ? this.start() : undefined;
    if (current === undefined || current.child.stdin === null || current.child.stdout === null) {
      current?.child.kill();
      return Promise.resolve({ ok: false, code: "start_failed", detail: "The helper process could not be started.", stderrBytes: 0 });
    }
    if (current.exited) {
      return Promise.resolve({
        ok: false,
        code: "start_failed",
        detail: "The spare helper process had already exited.",
        stderrBytes: current.stderrBytes,
      });
    }

    return new Promise<HelperResult>((resolve) => {
      let settled = false;
      const finish = (result: HelperResult): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        current.events.removeAllListeners();
        if (!current.exited) current.child.kill();
        resolve(result);
      };
      const refuse = (code: HelperRefusalCode, detail: string): void =>
        finish({ ok: false, code, detail, stderrBytes: current.stderrBytes });

      const timer = setTimeout(() => refuse("timeout", `No reply within ${this.timeoutMs} ms.`), this.timeoutMs);

      const check = (): void => {
        if (current.bytes > this.maxReplyBytes) {
          refuse("output_too_large", `The reply is over ${this.maxReplyBytes} bytes.`);
          return;
        }
        if (!current.exited) return;
        if (current.error !== undefined) {
          refuse("helper_failed", "The helper process failed.");
          return;
        }
        const decoded = decodeHelperReply(concat(current.chunks, current.bytes));
        if (!decoded.ok) {
          refuse(decoded.code, decoded.detail);
          return;
        }
        if (current.exitCode !== 0) {
          refuse("helper_failed", `The helper exited with code ${String(current.exitCode)}.`);
          return;
        }
        finish({ ok: true, reply: decoded.reply, stderrBytes: current.stderrBytes });
      };
      current.events.on("data", check);
      current.events.on("exit", check);

      try {
        current.child.stdin?.write(encoded.bytes);
        current.child.stdin?.end();
      } catch {
        refuse("helper_failed", "The request could not be written to the helper.");
        return;
      }
      check();
    });
  }

  /** Ends the spare process. Later calls are refused. */
  close(): void {
    this.closed = true;
    if (this.spare !== undefined && !this.spare.exited) this.spare.child.kill();
    this.spare = undefined;
  }
}
