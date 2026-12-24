/**
 * @jest-environment node
 *
 * A server runs a merge proposal's checks in a process apart
 * (`proposalChecksApart`): it keeps answering people while a building's
 * sheets are laid out, the findings are the ones its own process would give,
 * and checks that crash, run late or answer nonsense reject in words. They
 * never read as passed.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import type { ModelState } from "@permitzip/bim-kernel";
import { mergeProposalChecks, type ProposalCheckInput } from "@permitzip/bim-lint";
import { PROPOSAL_CHECK_LIMITS, VIEW_RENDER_LIMITS, ViewRenderers } from "@permitzip/bim-mcp";
import { starterModel } from "@permitzip/bim-mcp/local";
import { loadSolidEngine } from "../src/render/solid-engine";

const until = async (ready: () => boolean) => {
  while (!ready()) await new Promise((next) => setTimeout(next, 10));
};

describe("with a stand-in for the process", () => {
  const small = starterModel("checks-apart");
  const input: ProposalCheckInput = { changedIds: ["level-1"] };
  const pools: ViewRenderers[] = [];
  const children: ChildProcess[] = [];

  /** A process that does `then` once it holds the whole model. */
  const pool = (then: string, limits: ConstructorParameters<typeof ViewRenderers>[0] = {}) => {
    const made = new ViewRenderers({ ...PROPOSAL_CHECK_LIMITS, timeoutMs: 15_000, ...limits }, () => {
      const child = spawn(process.execPath, ["-e", `
        process.on("message", (m) => { if (m.draw) { ${then} } });
        process.on("disconnect", () => process.exit(0));
      `], { stdio: ["ignore", "ignore", "pipe", "ipc"], serialization: "advanced" });
      children.push(child);
      return child;
    }, true);
    pools.push(made);
    return made;
  };
  const done = (revision: number) => `
    const none = { error: 0, warning: 0, info: 0 }, ran = { ...none, ran: true };
    process.send({ index: 0, checks: { version: 1, revision: ${revision}, checked: 1, removed: 0, sheets: [], counts: none, total: 0, complete: true, checks: { clash: ran, validation: ran, sheet: ran }, top: [], blocking: false, words: "Checked." } }, () => process.send({ done: true }));`;

  afterEach(() => {
    for (const p of pools.splice(0)) p.close();
    for (const c of children.splice(0)) c.kill("SIGKILL");
  });

  it("rejects in words when the process crashes, is killed or runs late", async () => {
    await expect(pool("process.exit(3)").proposalChecks(small, input)).rejects.toThrow("stopped early (exit 3)");
    await expect(pool('process.kill(process.pid, "SIGKILL")').proposalChecks(small, input)).rejects.toThrow("SIGKILL");
    await expect(pool("", { timeoutMs: 700 }).proposalChecks(small, input)).rejects.toThrow("Checking the branch ran past 0.7 s and was stopped");
  });

  it("refuses an answer that isn't checks, or is about another revision", async () => {
    await expect(pool("process.send({ index: 0, checks: { complete: true } }, () => process.send({ done: true }))").proposalChecks(small, input)).rejects.toThrow("can't read");
    await expect(pool(done(small.revision + 1)).proposalChecks(small, input)).rejects.toThrow("can't read");
    await expect(pool("process.send({ done: true })").proposalChecks(small, input)).rejects.toThrow();
    expect(await pool(done(small.revision)).proposalChecks(small, input)).toMatchObject({ complete: true, words: "Checked." });
  });

  it("runs one at a time, however long the next one waits, and ends the process of a stopped run", async () => {
    const checks = pool(`setTimeout(() => { ${done(small.revision)} }, 900)`, { timeoutMs: 1500 });
    const all = [checks.proposalChecks(small, input), checks.proposalChecks(small, input), checks.proposalChecks(small, input)];
    await until(() => checks.stats().waiting === 2);
    expect(checks.stats().running).toBe(1);
    // The third waits longer than a run may take. Only its own time counts.
    expect((await Promise.all(all)).map((c) => c.complete)).toEqual([true, true, true]);

    const stop = new AbortController();
    const stopped = pool("").proposalChecks(small, input, { signal: stop.signal });
    await until(() => children.length === 2);
    stop.abort();
    await expect(stopped).rejects.toThrow("The checks were stopped.");
    await until(() => children[1]!.signalCode === "SIGKILL");
  });

  it("keeps what the process prints out of the server's log", async () => {
    const written = jest.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      await pool(`process.stderr.write("Room 12 of a made-up clinic\\n", () => { ${done(small.revision)} })`).proposalChecks(small, input);
      children[0]!.kill("SIGKILL");
      await new Promise((closed) => children[0]!.once("close", closed));
      expect(written.mock.calls.map(([text]) => String(text)).join("")).not.toContain("clinic");
    } finally {
      written.mockRestore();
    }
  });

  it("takes at most the memory of one renderer, beside the pictures' own", () => {
    expect(PROPOSAL_CHECK_LIMITS.maxRunning).toBe(1);
    expect(PROPOSAL_CHECK_LIMITS.memoryMb).toBeLessThanOrEqual(VIEW_RENDER_LIMITS.memoryMb);
  });
});

describe("the process itself", () => {
  let model: ModelState;
  let input: ProposalCheckInput;
  const checks = new ViewRenderers({ ...PROPOSAL_CHECK_LIMITS, timeoutMs: 200_000 });

  beforeAll(async () => {
    await loadSolidEngine();
    model = createShowcaseDemoModel("checks-apart");
    // Modeled parts, walls, a removed opening's host and add-on records, with the first sheets of the set.
    const ids = Object.keys(model.elements);
    input = { changedIds: [...ids.filter((_, i) => i % 9 === 0), ...ids.filter((id) => model.elements[id]?.kind === "sheet"), "gone-1"], removedOpeningHostIds: [ids.find((id) => model.elements[id]?.kind === "wall")!], maxSheets: 5, top: 50 };
  }, 120_000);
  afterAll(() => checks.close());

  it("gives every finding the server's own process would, and leaves the server free to answer meanwhile", async () => {
    // As a page read does: a request comes in, waits for the disk and a turn or two, then answers.
    const server = createServer((_req, res) => void (async () => {
      await readFile(__filename);
      await new Promise((next) => setImmediate(next));
      await readFile(__filename);
      res.end("ok");
    })());
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    try {
      let running = true;
      const run = checks.proposalChecks(model, input).finally(() => { running = false; });
      const waits: number[] = [];
      while (running) {
        const asked = performance.now();
        expect(await (await fetch(url)).text()).toBe("ok");
        waits.push(performance.now() - asked);
        await new Promise((next) => setTimeout(next, 20));
      }
      const apart = await run;
      const { changedIds, ...options } = input;
      const here = mergeProposalChecks(model, changedIds, options);
      expect(here.sheets).toHaveLength(5);
      expect(here.total).toBeGreaterThan(0);
      expect(apart).toEqual(here);
      expect(waits.length).toBeGreaterThan(20);
      waits.sort((a, b) => a - b);
      expect(waits[Math.floor(waits.length * 0.9)]).toBeLessThan(250);
    } finally {
      server.close();
    }
  }, 300_000);

  it("is started with nothing of the model in its arguments", async () => {
    let args: readonly string[] = [];
    const { startRenderProcess } = await import("../src/render/thread");
    const seen = new ViewRenderers({ ...PROPOSAL_CHECK_LIMITS, timeoutMs: 200_000 }, (heapMb) => {
      const child = startRenderProcess(heapMb);
      args = child.spawnargs;
      return child;
    });
    try {
      await seen.proposalChecks(model, { changedIds: ["level-1"], maxSheets: 0 });
      expect(args.join(" ")).toContain(`--max-old-space-size=${PROPOSAL_CHECK_LIMITS.heapMb}`);
      expect(args.join(" ")).not.toMatch(/checks-apart|level-1/);
    } finally {
      seen.close();
    }
  }, 120_000);
});
