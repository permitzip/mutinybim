/**
 * @jest-environment node
 *
 * One machine for each script, without a provider: what every machine is
 * asked to run, that each is ended however its run went, the check that
 * refuses a machine that isn't sealed, and what the Vercel adapter asks for.
 * container-sealed.test.ts runs the same code on real containers.
 */
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { DISCOVERY_CAPS, RUNNER_CONTRACT, SLICE_FORMAT, type ModelSlice } from "@permitzip/bim-script";
import { FreshMachineScriptRunner, machineProblem, type ScriptMachine, type ScriptMachineReport, type StartScriptMachine } from "@permitzip/bim-script-runner/fresh-machine";
import { vercelSandboxes, type VercelSandboxes, type VercelSession } from "@permitzip/bim-script-runner/vercel-sandbox";

const EMPTY: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [] };
const REQUEST = { source: "the script", scriptHash: "sha256:fresh", values: {}, slice: EMPTY };
const SEALED: ScriptMachineReport = { reached: [], env: [], uid: 65534, capEff: "0000000000000000", noNewPrivs: true, memoryMb: 1990, runner: true, request: true };
const STOPPED = { ok: false, code: "script_error", message: "stopped", ms: 5 };

type Run = ScriptMachine["run"];
const prints = (line: unknown, code = 0): Run => async (_command, { onOutput }) => {
  const text = `${JSON.stringify(line)}\n`;
  // Providers pass output on in pieces.
  onOutput(text.slice(0, 7));
  onOutput(text.slice(7));
  return code;
};

/** A provider whose first machine answers the check and whose later ones do `run`. */
function provider(run: Run, check: Run = prints(SEALED)) {
  const machines: { files: [string, string][]; commands: (readonly string[])[]; ended: number }[] = [];
  const start = jest.fn<ReturnType<StartScriptMachine>, Parameters<StartScriptMachine>>(async () => {
    const machine = { files: [] as [string, string][], commands: [] as (readonly string[])[], ended: 0 };
    const act = machines.push(machine) === 1 ? check : run;
    return {
      write: async (path, content) => void machine.files.push([path, content]),
      run: (command, options) => {
        machine.commands.push(command);
        return act(command, options);
      },
      end: async () => void machine.ended++,
    };
  });
  return { machines, start, runner: new FreshMachineScriptRunner({ id: "test", start }) };
}

beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it("gives each run a new machine, runs it as nobody with an empty environment, and ends it", async () => {
  const { machines, start, runner } = provider(prints(STOPPED));
  expect(await runner.run(REQUEST)).toEqual(STOPPED);
  expect(await runner.discover({ discover: "kit => 1", offset: 0, addOns: [] })).toEqual(STOPPED);
  // The check, the run and the lookup.
  expect(machines.map((m) => [m.files.length, m.commands.length, m.ended])).toEqual([[1, 1, 1], [1, 1, 1], [1, 1, 1]]);
  expect(JSON.parse(machines[1]?.files[0]?.[1] ?? "")).toMatchObject({ v: 1, limits: RUNNER_CONTRACT, run: { source: "the script" } });
  expect(JSON.parse(machines[2]?.files[0]?.[1] ?? "")).toMatchObject({ limits: DISCOVERY_CAPS });
  const command = machines[1]?.commands[0] ?? [];
  expect(command.slice(0, 2)).toEqual(["/bin/sh", "-c"]);
  for (const part of ["mkdir /tmp/mutinybim-script-ran || exit 97", "--reuid=65534 --regid=65534 --clear-groups --bounding-set=-all", "--no-new-privs --inh-caps=-all", "ulimit -n 256"]) expect(command[2]).toContain(part);
  expect(command.slice(4)).toEqual(["45", "/usr/bin/env", "-i", "/usr/local/bin/node", "/runner/script-runner.cjs", "/tmp/request.json"]);
  // Nothing of the person's goes in a command: providers keep those.
  expect(command.join(" ")).not.toContain("the script");
  expect(start.mock.calls.every(([{ memoryMb, lifetimeMs }]) => memoryMb === 1536 && lifetimeMs < 180_000)).toBe(true);
});

it("ends the machine and says what happened when a run gives no result", async () => {
  // Also when the whole answer comes at once, with its line ended.
  const largeLine: Run = async (_command, { onOutput }) => { onOutput(`${"x".repeat(3 * 1024 * 1024)}\n`); return 0; };
  const large: Run = async (_command, { onOutput }) => {
    for (let i = 0; i < 40; i++) onOutput("x".repeat(64 * 1024));
    return new Promise(() => {});
  };
  const cases: [Run, string, string][] = [
    [async () => 97, "runner_error", "already run something"],
    [async () => 137, "cap_memory", "more memory than its machine has"],
    [async () => 1, "runner_error", "exited 1 without an answer"],
    [async () => Promise.reject(new Error("the sandbox is gone")), "runner_error", "the sandbox is gone"],
    [async () => Promise.reject(Object.create(null)), "runner_error", "something that isn't an error"],
    [prints({ ok: "yes" }), "runner_error", "isn't a run result"],
    [prints({ ok: false, code: "runner_error", message: "the script's process exited SIGKILL", ms: 9 }), "cap_memory", "more memory than this machine allows"],
    [large, "runner_error", "too large"],
    [largeLine, "runner_error", "too large"],
  ];
  for (const [run, code, message] of cases) {
    const { machines, runner } = provider(run);
    expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code, message: expect.stringContaining(message) });
    expect(machines.map((m) => m.ended)).toEqual([1, 1]);
  }
});

it("stops waiting for a provider that hangs, and ends a machine that arrives late", async () => {
  jest.useFakeTimers();
  const end = jest.fn(async () => {});
  let arrive: (machine: ScriptMachine) => void = () => {};
  const runner = new FreshMachineScriptRunner({ id: "test", start: () => new Promise((resolve) => (arrive = resolve)) });
  const answer = runner.run(REQUEST);
  await jest.advanceTimersByTimeAsync(75_000);
  expect(await answer).toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining("no answer within 75 s") });
  arrive({ write: async () => {}, run: async () => 0, end });
  await jest.advanceTimersByTimeAsync(0);
  expect(end).toHaveBeenCalledTimes(1);
});

it("says so when a request can't be written as JSON, and starts no machine for it", async () => {
  const { machines, runner } = provider(prints(STOPPED));
  const settings = Object.assign({}, DEFAULT_SETTINGS, { toJSON: () => { throw new Error("not this one"); } });
  expect(await runner.run({ ...REQUEST, slice: { ...EMPTY, settings } })).toMatchObject({ ok: false, code: "runner_error", message: "the script's request can't be written as JSON (not this one)" });
  expect(machines).toHaveLength(1);
});

it.each(["write", "run"] as const)("answers once and ends the machine once when a run's %s hangs, and then fails", async (step) => {
  jest.useFakeTimers();
  const { runner, start } = provider(prints(STOPPED));
  await runner.availability();
  let fail: (err: Error) => void = () => {};
  const end = jest.fn(async () => {});
  start.mockResolvedValueOnce({ write: async () => {}, run: async () => 0, end, [step]: () => new Promise<never>((_, reject) => (fail = reject)) });
  const answer = runner.run(REQUEST);
  await jest.advanceTimersByTimeAsync(105_000);
  expect(await answer).toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining("no answer within 105 s") });
  fail(new Error("too late"));
  await jest.advanceTimersByTimeAsync(0);
  expect(end).toHaveBeenCalledTimes(1);
});

it.each([[137, "took over 45 s"], [1, "exited 1 without an answer"]])("says time, not memory, for a run killed at its time limit, and keeps any other exit (%i)", async (code, message) => {
  jest.useFakeTimers();
  const { runner } = provider((_command, { timeoutMs }) => new Promise((resolve) => setTimeout(() => resolve(code), timeoutMs)));
  await runner.availability();
  const answer = runner.run(REQUEST);
  await jest.advanceTimersByTimeAsync(45_000);
  expect(await answer).toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining(message) });
});

it("answers once the machine has ended, or after 5 seconds", async () => {
  jest.useFakeTimers();
  let end: () => void = () => {};
  const { runner, start } = provider(prints(STOPPED));
  await runner.availability();
  const waiting = { write: async () => {}, run: prints(STOPPED), end: () => new Promise<void>((resolve) => (end = resolve)) };
  for (const ends of [true, false]) {
    start.mockResolvedValueOnce(waiting);
    const answered = jest.fn();
    const answer = runner.run(REQUEST).then(answered);
    await jest.advanceTimersByTimeAsync(4_900);
    expect(answered).not.toHaveBeenCalled();
    if (ends) end();
    else await jest.advanceTimersByTimeAsync(100);
    await answer;
    expect(answered).toHaveBeenCalledWith(STOPPED);
  }
});

it("refuses every script when a machine isn't sealed, and checks another later", async () => {
  const problem = (change: Partial<ScriptMachineReport>) => machineProblem({ ...SEALED, ...change }, 1536);
  expect(machineProblem(SEALED, 1536)).toBeNull();
  expect(problem({ reached: ["1.1.1.1", "example.com"] })).toBe("the script machine has a network (it reached 1.1.1.1, example.com)");
  expect(problem({ env: ["VERCEL_OIDC_TOKEN"] })).toContain("sees settings (VERCEL_OIDC_TOKEN)");
  expect(problem({ uid: 0 })).toContain("a real user (uid 0)");
  expect(problem({ uid: 1000 })).toContain("a real user (uid 1000)");
  expect(problem({ capEff: "000001ffffffffff" })).toContain("keeps Linux capabilities");
  expect(problem({ capEff: "" })).toContain("keeps Linux capabilities (unknown)");
  expect(problem({ noNewPrivs: false })).toContain("gain privileges");
  expect(problem({ memoryMb: 990 })).toBe("the script machine has 990 MB of memory; a script needs one with 1536 MB");
  expect(problem({ runner: false })).toContain("can't see the runner");
  expect(problem({ request: false })).toContain("can't read its request file");

  const now = jest.spyOn(Date, "now").mockReturnValue(1_000_000);
  const { machines, runner } = provider(prints(SEALED), prints({ ...SEALED, reached: ["1.1.1.1"] }));
  expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining("has a network") });
  await runner.run(REQUEST);
  expect(machines).toHaveLength(1);
  now.mockReturnValue(1_060_000);
  expect(await runner.availability()).toEqual({ ok: true });
  expect(await new FreshMachineScriptRunner({ id: "test", start: jest.fn(), limits: { ...RUNNER_CONTRACT, memoryMb: 4096 } }).availability()).toMatchObject({ ok: false, reason: expect.stringContaining("memoryMb 4096, at most 1024") });
  expect(await provider(prints(STOPPED), prints({ ...SEALED, reached: undefined })).runner.availability()).toMatchObject({ ok: false, reason: expect.stringContaining("something unexpected") });
});

describe("the Vercel adapter", () => {
  const sandboxWith = (networkPolicy: unknown) => {
    const session = {
      networkPolicy,
      writeFiles: jest.fn(async () => {}),
      runCommand: jest.fn<ReturnType<VercelSession["runCommand"]>, Parameters<VercelSession["runCommand"]>>(async ({ stdout }) => {
        // One character split over two pieces, as bytes and as text.
        for (const text of [Buffer.from("″"), "🌍\n"]) {
          stdout.write(text.slice(0, 1));
          stdout.write(text.slice(1));
        }
        return { exitCode: 3 };
      }),
      stop: jest.fn(async () => {}),
    };
    // The session checked is the one used: another would have another machine.
    const sandbox = { currentSession: jest.fn<VercelSession, []>(() => { throw new Error("asked for a second session"); }).mockReturnValueOnce(session), stop: jest.fn(async () => {}) };
    return { session, sandbox, create: jest.fn<ReturnType<VercelSandboxes["create"]>, Parameters<VercelSandboxes["create"]>>(async () => sandbox) };
  };
  const signal = new AbortController().signal;
  const asked = { memoryMb: 1536, lifetimeMs: 150_000, signal };

  it("asks for a sandbox with no network, no kept disk and an end of its own", async () => {
    const { session, create } = sandboxWith("deny-all");
    const machine = await vercelSandboxes({ create }, { image: "runner:1" })(asked);
    expect(create.mock.calls).toEqual([[{ image: "runner:1", networkPolicy: "deny-all", persistent: false, resources: { vcpus: 1 }, timeout: 150_000 }]]);
    await machine.write("/tmp/request.json", "{}", signal);
    expect(session.writeFiles).toHaveBeenCalledWith([{ path: "/tmp/request.json", content: "{}", mode: 0o644 }], { signal });
    let out = "";
    expect(await machine.run(["/bin/sh", "-c", "true"], { signal, timeoutMs: 9, onOutput: (text) => (out += text) })).toBe(3);
    expect(out).toBe("″🌍\n");
    expect(session.runCommand.mock.calls[0]?.[0]).toMatchObject({ cmd: "/bin/sh", args: ["-c", "true"], timeoutMs: 9, signal });
    await machine.end();
    expect(session.stop).toHaveBeenCalledTimes(1);
    const larger = sandboxWith("deny-all");
    await vercelSandboxes(larger, { image: "runner:1" })({ ...asked, memoryMb: 2049 });
    expect(larger.create.mock.calls[0]?.[0].resources).toEqual({ vcpus: 2 });
  });

  it("stops a sandbox that came with any other network policy", async () => {
    for (const policy of ["allow-all", undefined, { allow: ["example.com"] }]) {
      const { sandbox, create } = sandboxWith(policy);
      await expect(vercelSandboxes({ create }, { image: "runner:1" })(asked)).rejects.toThrow('not "deny-all"');
      expect(sandbox.stop).toHaveBeenCalledTimes(1);
    }
    const { sandbox, create } = sandboxWith("deny-all");
    sandbox.currentSession.mockReset().mockImplementation(() => { throw new Error("no session"); });
    // The reason is given even when the sandbox can't be stopped, or never answers.
    for (const stop of [async () => {}, async () => Promise.reject(new Error("no answer")), () => new Promise<void>(() => {})]) {
      sandbox.stop = jest.fn(stop);
      await expect(vercelSandboxes({ create }, { image: "runner:1" })(asked)).rejects.toThrow("no session");
      expect(sandbox.stop).toHaveBeenCalledTimes(1);
    }
  });
});
