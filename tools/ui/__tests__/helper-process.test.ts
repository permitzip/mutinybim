import { EventEmitter } from "node:events";
import { describe, expect, it } from "@jest/globals";
import {
  decodeHelperReply,
  encodeHelperRequest,
  helperSpawnOptions,
  HelperPool,
  type HelperChild,
  type HelperSpawnOptions,
  type SpawnHelper,
} from "../helper-process";

type Script = (request: string, child: FakeChild) => void;

/** A fake helper process: it reads the request from stdin and runs a script. */
class FakeChild extends EventEmitter implements HelperChild {
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  killed = false;
  private readonly input: Uint8Array[] = [];
  readonly stdin = {
    write: (chunk: Uint8Array): boolean => {
      this.input.push(chunk);
      return true;
    },
    end: (): void => {
      const request = Buffer.concat(this.input.map((c) => Buffer.from(c))).toString("utf8");
      this.requestBytes = Buffer.concat(this.input.map((c) => Buffer.from(c)));
      queueMicrotask(() => this.script(request, this));
    },
  };
  requestBytes: Buffer = Buffer.alloc(0);
  constructor(private readonly script: Script) {
    super();
  }
  reply(bytes: string | Uint8Array, code = 0): void {
    this.stdout.emit("data", typeof bytes === "string" ? Buffer.from(bytes, "utf8") : Buffer.from(bytes));
    this.emit("close", code, null);
  }
  kill(): boolean {
    this.killed = true;
    return true;
  }
}

function fakeSpawn(script: Script): { spawn: SpawnHelper; calls: { command: string; args: readonly string[]; options: HelperSpawnOptions }[]; children: FakeChild[] } {
  const calls: { command: string; args: readonly string[]; options: HelperSpawnOptions }[] = [];
  const children: FakeChild[] = [];
  const spawn: SpawnHelper = (command, args, options) => {
    calls.push({ command, args, options });
    const child = new FakeChild(script);
    children.push(child);
    return child;
  };
  return { spawn, calls, children };
}

const echo: Script = (request, child) => child.reply(`${JSON.stringify({ echoed: JSON.parse(request) })}\n`);
const env = { SystemRoot: "C:\\Windows" };

describe("one operation per helper process (#3525)", () => {
  it("runs each request on its own process, with one spare started ahead", async () => {
    const fake = fakeSpawn(echo);
    const pool = new HelperPool({ command: "helper.exe", env, spawn: fake.spawn });
    expect(fake.children).toHaveLength(1);
    await expect(pool.run({ op: "list_windows" })).resolves.toEqual({
      ok: true,
      reply: { echoed: { op: "list_windows" } },
      stderrBytes: 0,
    });
    expect(fake.children).toHaveLength(2);
    await pool.run({ op: "read_tree", window: 7 });
    expect(fake.children).toHaveLength(3);
    expect(fake.children[0]?.requestBytes.toString("utf8")).toBe('{"op":"list_windows"}\n');
    expect(fake.children[1]?.requestBytes.toString("utf8")).toBe('{"op":"read_tree","window":7}\n');
    pool.close();
    expect(fake.children[2]?.killed).toBe(true);
  });

  it("never reuses a process after a timeout", async () => {
    let calls = 0;
    const fake = fakeSpawn((request, child) => {
      calls += 1;
      if (calls === 1) return; // the first helper hangs
      echo(request, child);
    });
    const pool = new HelperPool({ command: "helper.exe", env, spawn: fake.spawn, timeoutMs: 20 });
    await expect(pool.run({ op: "read_tree" })).resolves.toMatchObject({ ok: false, code: "timeout" });
    expect(fake.children[0]?.killed).toBe(true);
    await expect(pool.run({ op: "read_tree" })).resolves.toMatchObject({ ok: true });
    // The hung process got only the first request; the retry went to the spare.
    expect(fake.children[0]?.requestBytes.toString("utf8")).toBe('{"op":"read_tree"}\n');
    expect(fake.children[1]?.requestBytes.toString("utf8")).toBe('{"op":"read_tree"}\n');
    expect(fake.children[1]?.killed).toBe(false);
    pool.close();
  });

  it("refuses a helper that answers but does not exit, at the timeout", async () => {
    const fake = fakeSpawn((_request, child) => child.stdout.emit("data", Buffer.from('{"ok":true}\n')));
    const pool = new HelperPool({ command: "helper.exe", env, spawn: fake.spawn, timeoutMs: 20, keepSpare: false });
    await expect(pool.run({ op: "x" })).resolves.toMatchObject({ ok: false, code: "timeout" });
    expect(fake.children[0]?.killed).toBe(true);
  });

  it("refuses after close, and reports a failed start", async () => {
    const pool = new HelperPool({ command: "helper.exe", env, spawn: fakeSpawn(echo).spawn });
    pool.close();
    await expect(pool.run({})).resolves.toMatchObject({ ok: false, code: "pool_closed" });
    const broken = new HelperPool({
      command: "helper.exe",
      env,
      keepSpare: false,
      spawn: () => {
        throw new Error("ENOENT");
      },
    });
    await expect(broken.run({})).resolves.toMatchObject({ ok: false, code: "start_failed" });
  });
});

describe("no console window, no shell, no inherited environment (#3525)", () => {
  it("starts every helper hidden, without a shell, with exactly the given environment", async () => {
    const before = process.env["MUTINY_TEST_SECRET"];
    process.env["MUTINY_TEST_SECRET"] = "must-not-leak";
    try {
      const fake = fakeSpawn(echo);
      const pool = new HelperPool({ command: "helper.exe", args: ["-NoProfile"], env, spawn: fake.spawn });
      await pool.run({ op: "list_windows" });
      pool.close();
      for (const call of fake.calls) {
        expect(call.options).toEqual({ windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"], env });
        expect(call.args).toEqual(["-NoProfile"]);
      }
      expect(JSON.stringify(fake.calls)).not.toContain("must-not-leak");
    } finally {
      if (before === undefined) delete process.env["MUTINY_TEST_SECRET"];
      else process.env["MUTINY_TEST_SECRET"] = before;
    }
  });

  it("copies the environment so a later change by the caller cannot reach a helper", () => {
    const mutable: Record<string, string> = { A: "1" };
    const options = helperSpawnOptions(mutable);
    mutable["B"] = "2";
    expect(options.env).toEqual({ A: "1" });
  });
});

describe("UTF-8 JSON lines (#3525)", () => {
  it("keeps non-ASCII names intact both ways", async () => {
    const fake = fakeSpawn(echo);
    const pool = new HelperPool({ command: "helper.exe", env, spawn: fake.spawn, keepSpare: false });
    const result = await pool.run({ title: "Détail – Façade 東" });
    expect(result).toMatchObject({ ok: true, reply: { echoed: { title: "Détail – Façade 東" } } });
    expect(fake.children[0]?.requestBytes[0]).not.toBe(0xef);
  });

  it("accepts a CRLF line end", () => {
    expect(decodeHelperReply(Buffer.from('{"a":1}\r\n'))).toEqual({ ok: true, reply: { a: 1 } });
  });

  it.each([
    ["byte_order_mark", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"a":1}\n')])],
    ["bad_encoding", Buffer.concat([Buffer.from('{"a":"'), Buffer.from([0xff, 0xfe]), Buffer.from('"}\n')])],
    ["extra_output", Buffer.from('{"a":1}\n{"b":2}\n')],
    ["reply_cut_short", Buffer.from('{"a":1')],
    ["bad_json", Buffer.from("Windows PowerShell\n")],
  ])("refuses %s and never repairs the reply", (code, bytes) => {
    expect(decodeHelperReply(bytes)).toMatchObject({ ok: false, code });
  });

  it("refuses a reply over the size cap and ends the process", async () => {
    const fake = fakeSpawn((_r, child) => child.stdout.emit("data", Buffer.alloc(2048, 0x61)));
    const pool = new HelperPool({ command: "helper.exe", env, spawn: fake.spawn, maxReplyBytes: 1024, keepSpare: false });
    await expect(pool.run({})).resolves.toMatchObject({ ok: false, code: "output_too_large" });
    expect(fake.children[0]?.killed).toBe(true);
  });

  it("refuses a non-zero exit even with a valid line, and counts stderr without returning it", async () => {
    const fake = fakeSpawn((_r, child) => {
      child.stderr.emit("data", Buffer.from("Access denied reading window 'Payroll 2027'"));
      child.reply('{"ok":true}\n', 1);
    });
    const pool = new HelperPool({ command: "helper.exe", env, spawn: fake.spawn, keepSpare: false });
    const result = await pool.run({});
    expect(result).toMatchObject({ ok: false, code: "helper_failed", stderrBytes: 43 });
    expect(JSON.stringify(result)).not.toContain("Payroll");
  });

  it("refuses a request that cannot be written as one JSON line", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    expect(encodeHelperRequest(cyclic)).toMatchObject({ ok: false });
    expect(encodeHelperRequest(undefined)).toMatchObject({ ok: false });
    expect(encodeHelperRequest({ big: "x".repeat(70_000) })).toMatchObject({ ok: false });
  });
});
