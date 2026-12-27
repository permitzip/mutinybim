/**
 * @jest-environment node
 *
 * Every process a server starts shares one memory budget
 * (`src/child-memory.ts`): together they never hold more than the machine can
 * give, someone's request goes ahead of background work, and what can't run
 * is refused in words. The children here are made up.
 */
import { spawn, type ChildProcess } from "node:child_process";
import type { ModelState } from "@permitzip/bim-kernel";
import { CHILD_MEMORY, CHILD_SHARES, ChildMemory, childMemoryLimitMb, execNodeWithin, ShortOfMemoryError, VIEW_RENDER_LIMITS, ViewRenderers, type MemoryAsk, type MemoryShare } from "@permitzip/bim-mcp";
import { starterModel } from "@permitzip/bim-mcp/local";

const until = async (ready: () => boolean) => {
  while (!ready()) await new Promise((next) => setTimeout(next, 5));
};
const job = (startMb: number, more: Partial<MemoryAsk> = {}): MemoryAsk => ({ startMb, mostMb: startMb, ...more });

/** What the server logs, instead of printing it. */
const logged: unknown[][] = [];
const warn = console.warn;
beforeEach(() => {
  logged.length = 0;
  console.warn = (...said: unknown[]) => void logged.push(said);
});
afterEach(() => { console.warn = warn; });

describe("the budget", () => {
  /** Asks in order and notes who starts. */
  const line = (memory: ChildMemory) => {
    const started: string[] = [];
    const shares = new Map<string, MemoryShare>();
    const ask = (name: string, wants: MemoryAsk) => memory.take(wants).then((share) => {
      started.push(name);
      shares.set(name, share);
      return share;
    });
    const settle = () => new Promise((next) => setTimeout(next, 5));
    return { started, shares, ask, settle };
  };

  it("leaves the server its own heap and some to spare, and always fits the largest job", () => {
    expect(childMemoryLimitMb(8192, 4608)).toBe(8192 - 4608 - CHILD_MEMORY.spareMb);
    expect(childMemoryLimitMb(2048, 1024)).toBe(CHILD_MEMORY.leastMb);
    for (const share of Object.values(CHILD_SHARES)) expect(share.mostMb).toBeLessThanOrEqual(CHILD_MEMORY.leastMb);
    expect(VIEW_RENDER_LIMITS.memoryMb).toBeLessThanOrEqual(CHILD_MEMORY.leastMb);
  });

  it("makes work wait while together it would pass the budget, in the order it came", async () => {
    const memory = new ChildMemory(1000);
    const { started, shares, ask, settle } = line(memory);
    for (const [name, mb] of [["a", 600], ["b", 300], ["large", 500], ["small", 50]] as const) void ask(name, job(mb));
    await settle();
    // The small one would fit, but going first again and again would keep the large one waiting for good.
    expect(started).toEqual(["a", "b"]);
    expect(memory.stats()).toEqual({ limitMb: 1000, heldMb: 900, processes: 2, waiting: 2 });
    shares.get("a")!.release();
    await settle();
    expect(started).toEqual(["a", "b", "large", "small"]);
    expect(memory.heldMb).toBe(850);
  });

  it("puts someone's request ahead of background work", async () => {
    const memory = new ChildMemory(1000);
    const { started, shares, ask, settle } = line(memory);
    void ask("running", job(900));
    void ask("background", job(600, { background: true }));
    void ask("person", job(600));
    await settle();
    shares.get("running")!.release();
    await settle();
    expect(started).toEqual(["running", "person"]);
    shares.get("person")!.release();
    await settle();
    expect(started).toEqual(["running", "person", "background"]);
  });

  it("stops background work that someone's request has waited for, and says so without names", async () => {
    const memory = new ChildMemory(1000, 30);
    const { started, shares, ask, settle } = line(memory);
    void ask("background", job(900, { background: true }));
    void ask("person", job(600));
    await settle();
    expect(started).toEqual(["background"]);
    await until(() => shares.get("background")!.stop.aborted);
    await settle();
    expect(started).toEqual(["background", "person"]);
    expect(logged).toEqual([[expect.stringContaining("background work was stopped for someone's request"), expect.objectContaining({ itsMb: 900, childrenLimitMb: 1000 })]]);
    if (process.platform === "linux") expect(logged[0]![1]).toMatchObject({ freeMb: expect.any(Number) });
  });

  it("refuses in words what waited too long, and lets the next one in", async () => {
    const memory = new ChildMemory(1000);
    const { started, ask, settle } = line(memory);
    void ask("running", job(700));
    const refused = memory.take(job(600, { waitMs: 20 }));
    void ask("small", job(200));
    await expect(refused).rejects.toThrow(ShortOfMemoryError);
    await expect(refused).rejects.toThrow("The server is short of memory for this right now. Try again in a minute.");
    await settle();
    expect(started).toEqual(["running", "small"]);
    expect(logged[0]).toEqual([expect.stringContaining("wasn't started"), expect.objectContaining({ neededMb: 600 })]);
  });

  it("forgets a job nobody waits for any more", async () => {
    const memory = new ChildMemory(1000);
    const { ask, settle } = line(memory);
    void ask("running", job(700));
    await settle();
    const gone = new AbortController();
    const left = memory.take(job(600, { signal: gone.signal }));
    gone.abort();
    await expect(left).rejects.toThrow("Nobody is waiting");
    expect(memory.stats()).toMatchObject({ processes: 1, waiting: 0 });
  });

  it("runs a job larger than the budget alone", async () => {
    const memory = new ChildMemory(1000);
    const { started, shares, ask, settle } = line(memory);
    void ask("running", job(100));
    void ask("huge", job(1500));
    await settle();
    expect(started).toEqual(["running"]);
    shares.get("running")!.release();
    await settle();
    expect(started).toEqual(["running", "huge"]);
  });

  it("stops others when a process grows: idle, then background, then the last started, never a script", async () => {
    const memory = new ChildMemory(2000);
    const ended: string[] = [];
    const grows = await memory.take({ startMb: 300, mostMb: 2000 });
    const idle = await memory.take({ startMb: 300, mostMb: 300 });
    idle.idle(300, () => ended.push("idle"));
    const background = await memory.take(job(300, { background: true }));
    const last = await memory.take(job(300));
    const script = await memory.take(job(300, { steady: true }));
    grows.grown(700);
    expect([ended, background.stop.aborted, last.stop.aborted]).toEqual([[], false, false]);
    grows.grown(1000);
    expect([ended, background.stop.aborted, last.stop.aborted]).toEqual([["idle"], false, false]);
    grows.grown(1200);
    expect([background.stop.aborted, last.stop.aborted]).toEqual([true, false]);
    grows.grown(1500);
    expect([last.stop.aborted, script.stop.aborted, grows.stop.aborted]).toEqual([true, false, false]);
    // It asks for no more than it said, whatever it holds.
    grows.grown(9000);
    expect(grows.heldMb).toBe(2000);
  });
});

describe("processes that together would pass it", () => {
  const children: ChildProcess[] = [];
  const pools: ViewRenderers[] = [];
  afterEach(() => {
    for (const p of pools.splice(0)) p.close();
    for (const c of children.splice(0)) c.kill("SIGKILL");
  });

  it("run a few at a time and all finish", async () => {
    const memory = new ChildMemory(1000);
    let most = 0;
    const watch = setInterval(() => { most = Math.max(most, memory.stats().processes); }, 2);
    try {
      const answers = await Promise.all(Array.from({ length: 5 }, (_, i) =>
        execNodeWithin(job(400), ["-e", `setTimeout(() => console.log(${i}), 60)`], { timeout: 20_000 }, memory)));
      expect(answers.map(({ stdout }) => stdout.trim())).toEqual(["0", "1", "2", "3", "4"]);
      expect(most).toBe(2);
      expect(memory.stats()).toMatchObject({ heldMb: 0, processes: 0, waiting: 0 });
    } finally {
      clearInterval(watch);
    }
  });

  it("end for others with the same words, and give their share back when they fail", async () => {
    const memory = new ChildMemory(1000, 20);
    const background = execNodeWithin(job(800, { background: true }), ["-e", "setInterval(() => {}, 1000)"], {}, memory);
    const person = execNodeWithin(job(800), ["-e", "console.log('drawn')"], {}, memory);
    await expect(background).rejects.toThrow(ShortOfMemoryError);
    expect((await person).stdout.trim()).toBe("drawn");
    await expect(execNodeWithin(job(800), ["-e", "process.exit(3)"], {}, memory)).rejects.toMatchObject({ code: 3 });
    expect(memory.stats()).toMatchObject({ heldMb: 0, processes: 0 });
  });

  it("end with the caller, waiting or running", async () => {
    const memory = new ChildMemory(1000);
    const gone = new AbortController();
    const running = execNodeWithin(job(800, { signal: gone.signal }), ["-e", "setInterval(() => {}, 1000)"], {}, memory);
    const waiting = execNodeWithin(job(800, { signal: gone.signal }), ["-e", ""], {}, memory);
    const ended = Promise.all([expect(running).rejects.toThrow("aborted"), expect(waiting).rejects.toThrow("Nobody is waiting")]);
    await until(() => memory.stats().processes === 1);
    gone.abort();
    await ended;
    expect(memory.stats()).toMatchObject({ heldMb: 0, processes: 0, waiting: 0 });
  });

  const small: ModelState = starterModel("child-memory");
  /** Renderers that answer each picture after `ms`. */
  const pool = (memory: ChildMemory, ms: number, limits: ConstructorParameters<typeof ViewRenderers>[0] = {}) => {
    const made = new ViewRenderers({ timeoutMs: 15_000, ...limits }, () => {
      const child = spawn(process.execPath, ["-e", `
        const image = { kind: "view", targetId: "a", label: "a", width: 1, height: 1, png: Buffer.from("png") };
        process.on("message", (m) => { if (m.draw) setTimeout(() => process.send({ image, index: 0 }, () => process.send({ done: true })), ${ms}); });
        process.on("disconnect", () => process.exit(0));
      `], { stdio: ["ignore", "ignore", "pipe", "ipc"], serialization: "advanced" });
      children.push(child);
      return child;
    }, () => null, memory);
    pools.push(made);
    return made;
  };
  const picture = [{ kind: "view" as const, targetId: "a", label: "a", maxPx: 100 }];

  it("draw pictures in turn when only one fits, and keep a warm renderer only until the memory is needed", async () => {
    const memory = new ChildMemory(VIEW_RENDER_LIMITS.pictureMb + 100);
    const renderers = pool(memory, 50);
    const both = Promise.all([renderers.render(small, picture), renderers.render(small, picture)]);
    // Both have a turn to draw, and the second still waits for its memory.
    await until(() => children.length === 1);
    expect(renderers.stats().running).toBe(2);
    expect(memory.stats()).toMatchObject({ processes: 1, waiting: 1 });
    expect((await both).map((images) => images.length)).toEqual([1, 1]);
    expect(renderers.stats()).toMatchObject({ running: 0, waiting: 0 });
    expect(renderers.stats().idle).toBeGreaterThan(0);
    await expect(renderers.render(small, picture)).resolves.toHaveLength(1);

    const other = await memory.take(job(1100));
    expect(renderers.stats().idle).toBe(0);
    await until(() => children.every((child) => child.signalCode === "SIGKILL"));
    other.release();
    expect(memory.stats()).toMatchObject({ heldMb: 0, processes: 0 });
  });

  it("refuse a picture that found no room in its time, in words", async () => {
    const memory = new ChildMemory(1000);
    const held = await memory.take(job(900));
    const notes: string[] = [];
    await pool(memory, 0, { timeoutMs: 200 }).render(small, picture, { onNote: (words) => notes.push(words) }).then(
      (images) => expect(images).toEqual([]), (err: Error) => notes.push(err.message));
    expect(notes.join(" ")).toContain("The server is short of memory for this right now. Try again in a minute.");
    expect(children).toHaveLength(0);
    held.release();
    expect(memory.stats()).toMatchObject({ processes: 0, waiting: 0 });
  });

  it("log which way a branch's checks ran short of memory", async () => {
    const run = async (then: string, free: () => number | null) => {
      const checks = new ViewRenderers({ checkTimeoutMs: 15_000 }, () => {
        const child = spawn(process.execPath, ["-e", `process.on("message", (m) => { if (m.draw) { ${then} } }); process.on("disconnect", () => process.exit(0));`],
          { stdio: ["ignore", "ignore", "pipe", "ipc"], serialization: "advanced" });
        children.push(child);
        return child;
      }, free, new ChildMemory(4000));
      pools.push(checks);
      await expect(checks.proposalChecks(small, { changedIds: ["level-1"] })).rejects.toThrow(ShortOfMemoryError);
    };
    await run("", () => 100);
    let asked = 0;
    await run("", () => (asked++ ? 100 : 9000));
    await run('process.kill(process.pid, "SIGKILL")', () => null);
    expect(logged.map(([line]) => line)).toEqual([
      "[mutinybim] short of memory: a branch's checks weren't started",
      "[mutinybim] short of memory: a branch's checks were stopped while they ran",
      "[mutinybim] short of memory: the system ended a branch's checks",
    ]);
    expect(JSON.stringify(logged)).not.toContain("child-memory");
  });
});
