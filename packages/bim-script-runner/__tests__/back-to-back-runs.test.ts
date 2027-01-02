/**
 * @jest-environment node
 *
 * Scripts sent back to back (#488). The time limit is wall-clock time. On a
 * person's own computer every overlapping script used to start at once, so
 * ten scripts that each fit the limit alone could all run out of it. Now a
 * few run at once and the rest wait their turn, in order, and each caller
 * reads its own answer.
 */
import { resolve } from "node:path";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { SLICE_FORMAT, type ModelSlice, type ScriptRunRequest, type ScriptRunResult } from "@permitzip/bim-script";
import { ScriptRunQueue } from "@permitzip/bim-script-runner";
import { LocalScriptRunner, localRunsAtOnce } from "@permitzip/bim-script-runner/local";
import * as build from "../src/build";
import * as supervisor from "../src/supervisor";

const REPO_ROOT = resolve(__dirname, "../../..");
const EMPTY: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [] };
/** A script whose answer names it: its own error, with its number. */
const asks = (n: number, body = ""): ScriptRunRequest => ({
  source: `import { defineScript } from "@permitzip/bim-script";\nexport default defineScript({ kind: "part", reads: {}, parameters: {}, run() { ${body} throw new Error("answer ${n}"); } });\n`,
  scriptHash: `sha256:back-to-back-${n}`, values: {}, slice: EMPTY,
});
const wordsOf = (result: ScriptRunResult) => (result.ok ? "ok" : result.message);
const tick = () => new Promise((done) => setImmediate(done));

describe("whose turn it is", () => {
  const request = asks(0);
  /** A queue whose runs end when the test says so. */
  function held(options: { maxRunning?: number; maxRunningPerPerson?: number; maxWaitingPerPerson?: number }) {
    const started: string[] = [];
    const ends = new Map<string, () => void>();
    const queue = new ScriptRunQueue({
      ...options,
      runNow: (next) => new Promise((done) => {
        const name = "source" in next ? next.scriptHash : "";
        started.push(name);
        ends.set(name, () => done({ ok: false, code: "script_error", message: name, ms: 1 }));
      }),
    });
    return { started, end: async (name: string) => { ends.get(name)?.(); await tick(); }, send: (name: string, turn = {}, who = "me") => queue.enqueue(who, { ...request, scriptHash: name }, turn) };
  }

  it("starts no build for an abandoned call and hands no work to a child after cancellation during a build", async () => {
    let ready!: (files: build.BuiltScriptRunner) => void;
    const pending = new Promise<build.BuiltScriptRunner>((resolve) => { ready = resolve; });
    const builds = jest.spyOn(build, "buildScriptRunner").mockReturnValue(pending);
    const starts = jest.spyOn(supervisor, "prepareRun").mockImplementation(() => { throw new Error("unexpected child"); });
    const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT });
    try {
      const gone = new AbortController();
      gone.abort();
      const refusal = { ok: false, code: "runner_error", message: expect.stringMatching(/never started/) };
      expect(await runner.run(asks(1), { signal: gone.signal })).toMatchObject(refusal);
      expect(builds).not.toHaveBeenCalled();
      const during = new AbortController();
      const answer = runner.run(asks(2), { signal: during.signal });
      expect(builds).toHaveBeenCalledTimes(1);
      during.abort();
      ready({ runner: "unused", child: "unused", inventory: "unused", optInAddOns: [] });
      expect(await answer).toMatchObject(refusal);
      expect(starts).not.toHaveBeenCalled();
    } finally {
      runner.dispose();
      starts.mockRestore();
      builds.mockRestore();
    }
  });

  it("gives the next caller a turn when the progress listener cancels on dequeue", async () => {
    const q = held({ maxRunning: 1 });
    const gone = new AbortController();
    const first = q.send("a");
    const second = q.send("b", { signal: gone.signal, waiting(waits: boolean) { if (!waits) gone.abort(); } });
    const third = q.send("c");
    await q.end("a");
    expect(await second).toMatchObject({ ok: false, message: expect.stringMatching(/never started/) });
    expect(q.started).toEqual(["a", "c"]);
    await q.end("c");
    expect((await Promise.all([first, third])).map(wordsOf)).toEqual(["a", "c"]);
  });

  it("keeps a failed progress listener from losing an answer or stranding the next call", async () => {
    const q = held({ maxRunning: 1 });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const first = q.send("a");
      const second = q.send("b", { waiting() { throw new Error("listener closed"); } });
      const third = q.send("c");
      for (const name of ["a", "b", "c"]) await q.end(name);
      expect(q.started).toEqual(["a", "b", "c"]);
      expect((await Promise.all([first, second, third])).map(wordsOf)).toEqual(["a", "b", "c"]);
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it("starts runs in the order they came, no more at once than allowed, and gives each its own answer", async () => {
    const q = held({ maxRunning: 2, maxRunningPerPerson: 2, maxWaitingPerPerson: Number.POSITIVE_INFINITY });
    const answers = ["a", "b", "c", "d", "e"].map((name) => q.send(name));
    expect(q.started).toEqual(["a", "b"]);
    await q.end("b");
    expect(q.started).toEqual(["a", "b", "c"]);
    await q.end("a");
    for (const name of ["c", "d", "e"]) await q.end(name);
    expect(q.started).toEqual(["a", "b", "c", "d", "e"]);
    expect((await Promise.all(answers)).map(wordsOf)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("says when a run waits and when it starts, and nothing for one that starts at once", async () => {
    const q = held({ maxRunning: 1 });
    const said: string[] = [];
    const hear = (name: string) => ({ waiting: (waits: boolean) => said.push(`${name} ${waits ? "waits" : "starts"}`) });
    void q.send("a", hear("a"));
    void q.send("b", hear("b"));
    expect(said).toEqual(["b waits"]);
    await q.end("a");
    expect(said).toEqual(["b waits", "b starts"]);
  });

  it("takes a waiting run out when its caller leaves, and leaves a started one alone", async () => {
    const q = held({ maxRunning: 1 });
    const [first, second] = [new AbortController(), new AbortController()];
    const a = q.send("a", { signal: first.signal });
    const b = q.send("b", { signal: second.signal });
    const c = q.send("c");
    first.abort();
    second.abort();
    expect(await b).toMatchObject({ ok: false, code: "runner_error", message: expect.stringMatching(/never started/) });
    await q.end("a");
    expect(q.started).toEqual(["a", "c"]);
    await q.end("c");
    expect([wordsOf(await a), wordsOf(await c)]).toEqual(["a", "c"]);
    expect(await q.send("d", { signal: second.signal })).toMatchObject({ ok: false, message: expect.stringMatching(/never started/) });
    expect(q.started).toEqual(["a", "c"]);
  });

  it("keeps the hosted rule: one at a time per person, two waiting, and the next refused in words", async () => {
    const q = held({ maxRunning: 2 });
    const mine = ["a", "b", "c"].map((name) => q.send(name));
    expect(await q.send("d")).toMatchObject({ ok: false, code: "runner_error", message: expect.stringMatching(/already have scripts running and waiting/) });
    void q.send("theirs", {}, "you");
    expect(q.started).toEqual(["a", "theirs"]);
    for (const name of ["a", "b", "c"]) await q.end(name);
    expect((await Promise.all(mine)).map(wordsOf)).toEqual(["a", "b", "c"]);
  });

  it("a caller who left gives the place back", async () => {
    const q = held({ maxRunning: 1 });
    const gone = new AbortController();
    void q.send("a");
    void q.send("b", { signal: gone.signal });
    void q.send("c");
    gone.abort();
    void q.send("d");
    await q.end("a");
    await q.end("c");
    expect(q.started).toEqual(["a", "c", "d"]);
  });
});

describe("back-to-back scripts on this computer", () => {
  it("runs at most half the processors' worth at once, one to four", () => {
    expect([1, 2, 4, 8, 64].map(localRunsAtOnce)).toEqual([1, 1, 2, 4, 4]);
  });

  /** Counts scripts going at the same time, as the runner hands them to their processes. */
  function watch() {
    const seen = { now: 0, most: 0, handed: 0 };
    const prepare = supervisor.prepareRun;
    const spy = jest.spyOn(supervisor, "prepareRun").mockImplementation((...args) => {
      const made = prepare(...args);
      return { ...made, run: (job) => {
        seen.handed += 1;
        seen.now += 1;
        seen.most = Math.max(seen.most, seen.now);
        return made.run(job).finally(() => { seen.now -= 1; });
      } };
    });
    return { seen, restore: () => spy.mockRestore() };
  }

  // Build the real runner before timing the overlapping jobs, as the local host does.
  const overlappingRunner = new LocalScriptRunner({ repoRoot: REPO_ROOT, maxRunning: 2 });
  beforeAll(async () => { expect(await overlappingRunner.availability()).toEqual({ ok: true }); }, 120_000);
  afterAll(() => overlappingRunner.dispose());

  it("answers every overlapping script and every one after another with its own result, two at a time", async () => {
    const runner = overlappingRunner;
    const { seen, restore } = watch();
    try {
      const overlapping = await Promise.all([1, 2, 3, 4, 5].map((n) => runner.run(asks(n))));
      expect(overlapping.map(wordsOf)).toEqual([1, 2, 3, 4, 5].map((n) => expect.stringContaining(`answer ${n}`)));
      expect(seen).toEqual({ now: 0, most: 2, handed: 5 });
      for (const n of [6, 7]) expect(wordsOf(await runner.run(asks(n)))).toContain(`answer ${n}`);
    } finally {
      restore();
      runner.dispose();
    }
  }, 120_000);

  it("stops a script nobody waits for any more, so the next starts", async () => {
    const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, maxRunning: 1 });
    try {
      await runner.availability();
      const gone = new AbortController();
      const forever = runner.run(asks(1, "for (;;) {}"), { signal: gone.signal });
      const next = runner.run(asks(2));
      setTimeout(() => gone.abort(), 500);
      expect(await forever).toMatchObject({ ok: false, code: "runner_error" });
      expect(wordsOf(await next)).toContain("answer 2");
    } finally {
      runner.dispose();
    }
  }, 120_000);

  it("closing the runner ends the waiting scripts in words and builds nothing again", async () => {
    const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, maxRunning: 1 });
    await runner.availability();
    const builds = jest.spyOn(build, "buildScriptRunner");
    try {
      const all = [1, 2, 3].map((n) => runner.run(asks(n)));
      runner.dispose();
      for (const answer of await Promise.all(all)) expect(answer).toMatchObject({ ok: false, code: "runner_error" });
      expect(builds).not.toHaveBeenCalled();
    } finally {
      builds.mockRestore();
      runner.dispose();
    }
  }, 120_000);
});
