/**
 * @jest-environment node
 *
 * The render worker's entries, as they are deployed: what `build.mjs` makes,
 * the container's server with its processes, and the fetch entry with what
 * Cloudflare hands it. `render-worker.test.ts` covers what a worker does with a
 * render.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { resolve } from "node:path";
import type { ScriptExportRequest } from "@permitzip/bim-script";
import { renderPresentation } from "../../../packages/bim-mcp/src/render/job";
import { remoteFrames } from "../../../packages/bim-mcp/src/render/remote-frames";
import { threadFrames } from "../../../packages/bim-mcp/src/render/thread-frames";
import { modeledPartModel } from "../../../packages/bim-mcp/testing/modeled-part";
import { serve } from "../src/node";
import worker from "../src/worker";

const ROOT = resolve(__dirname, "..");
const DIST = mkdtempSync(resolve(tmpdir(), "render-worker-dist-"));
const SECRET = "a-shared-secret-for-tests-0123456789";
const model = modeledPartModel();
const still: ScriptExportRequest = { target: "still", scope: { kind: "model" }, label: "Tank", render: { kind: "still", width: 96, height: 54, samples: 4, bounces: 2 } };
const here = renderPresentation(model, still, { frames: threadFrames(2) });
const through = (url: string, build?: string) => renderPresentation(model, still, { frames: remoteFrames({ url, secret: SECRET, parallel: 2, wakeMs: build ? 100 : 8_000, ...(build ? { build } : {}) }) });
const sameFile = async (url: string) => Buffer.compare((await through(url)).bytes, (await here).bytes) === 0;

/** A server around a handler, for one render. */
async function renderedBy(handle: (request: Request) => Promise<Response>): Promise<boolean> {
  const server = serve(handle).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    return await sameFile(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

beforeAll(() => {
  execFileSync(process.execPath, ["build.mjs", DIST], { cwd: ROOT, stdio: "pipe", env: { ...process.env, MUTINYBIM_BUILD: " built-from-here " } });
});
afterAll(() => { rmSync(DIST, { recursive: true, force: true }); });

it("are each made into a folder with its platform's own file, and the fetch one imports nothing", () => {
  const files = readdirSync(DIST, { recursive: true, encoding: "utf8" }).filter((name) => statSync(resolve(DIST, name)).isFile()).sort();
  expect(files).toEqual([
    "cloudflare/worker.mjs", "cloudflare/wrangler.jsonc", "container/Dockerfile", "container/server.mjs", "vercel/api/render.mjs", "vercel/vercel.json", "worker.mjs",
  ]);
  const { scripts } = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as { scripts: { start: string } };
  expect(files.map((name) => `node dist/${name}`)).toContain(scripts.start);
  const fetchEntry = readFileSync(resolve(DIST, "worker.mjs"), "utf8");
  expect(fetchEntry).not.toMatch(/^import |\bimport\(|\brequire\(/m);
  const zod = readFileSync(require.resolve("zod/package.json").replace("package.json", "LICENSE"), "utf8").trim();
  for (const bundle of ["worker.mjs", "container/server.mjs"]) expect(readFileSync(resolve(DIST, bundle), "utf8")).toContain(zod);
  for (const copy of ["cloudflare/worker.mjs", "vercel/api/render.mjs"]) expect(readFileSync(resolve(DIST, copy), "utf8")).toBe(fetchEntry);
  for (const [, from] of readFileSync(resolve(DIST, "container/server.mjs"), "utf8").matchAll(/^import .* from "([^"]+)";$/gm)) expect(from).toMatch(/^node:/);
});

describe("the container's server", () => {
  let folder: string;
  const children: ChildProcess[] = [];
  beforeEach(() => { folder = mkdtempSync(resolve(tmpdir(), "render-worker-")); });
  afterEach(() => {
    for (const child of children.splice(0)) child.kill("SIGKILL");
    rmSync(folder, { recursive: true, force: true });
  });

  /** Nothing of the repository is beside it, as in its image. */
  async function start(env: NodeJS.ProcessEnv): Promise<{ readonly child: ChildProcess; readonly said: () => string }> {
    const bundle = resolve(folder, "server.mjs");
    execFileSync("cp", [resolve(DIST, "container/server.mjs"), bundle]);
    const started = spawn(process.execPath, [bundle], { cwd: folder, env: { PATH: process.env.PATH, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    children.push(started);
    let words = "";
    for (const stream of [started.stdout, started.stderr]) stream.on("data", (chunk: Buffer) => { words += chunk.toString(); });
    for (let waits = 0; waits < 1_000 && !/ on .*\d/.test(words) && started.exitCode === null; waits += 1) await new Promise((r) => setTimeout(r, 20));
    return { child: started, said: () => words };
  }
  async function freePort(): Promise<number> {
    const probe = createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const { port } = probe.address() as AddressInfo;
    probe.close();
    await once(probe, "close");
    return port;
  }

  it("renders on several processes, starts another for one that dies, and ends when it is told to", async () => {
    const port = await freePort();
    const { child: server, said } = await start({ PORT: String(port), HOST: "127.0.0.1", MUTINYBIM_RENDER_PROCESSES: "2", MUTINYBIM_RENDER_SECRET: SECRET });
    expect(said()).toContain(`2 processes on 127.0.0.1:${port}`);
    expect(await sameFile(`http://127.0.0.1:${port}/`)).toBe(true);
    await expect(through(`http://127.0.0.1:${port}/`, "another-build")).rejects.toThrow(/runs build built-from-h and this server runs another-bui/);
    const processes = () => execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }).split("\n").map((line) => line.trim().split(/\s+/)).flatMap(([pid, parent]) => (parent === String(server.pid) ? [Number(pid)] : []));
    const before = processes();
    expect(before).toHaveLength(2);
    const [one] = before as [number, number];
    process.kill(one, "SIGKILL");
    for (let waits = 0; waits < 1_000 && (!said().includes("starting another") || processes().length < 2); waits += 1) await new Promise((r) => setTimeout(r, 20));
    expect(processes()).not.toContain(one);
    expect(await sameFile(`http://127.0.0.1:${port}/`)).toBe(true);
    server.kill("SIGTERM");
    const [code] = (await once(server, "exit")) as [number];
    expect(code).toBe(0);
  }, 60_000);

  it("says what is wrong and stops, rather than start and refuse every render", async () => {
    const without = await start({ PORT: "0" });
    expect(without.said()).toContain("MUTINYBIM_RENDER_SECRET isn't set");
    const taken = createServer().listen(0, "127.0.0.1");
    await once(taken, "listening");
    const busy = await start({ PORT: String((taken.address() as AddressInfo).port), HOST: "127.0.0.1", MUTINYBIM_RENDER_PROCESSES: "2", MUTINYBIM_RENDER_SECRET: SECRET });
    if (busy.child.exitCode === null) await once(busy.child, "exit");
    taken.close();
    expect(busy.child.exitCode).toBe(1);
    expect(busy.said()).toContain("EADDRINUSE");
  }, 60_000);

  it("listens on IPv6 as well as IPv4 unless it is told where", async () => {
    const port = await freePort();
    const { said } = await start({ PORT: String(port), MUTINYBIM_RENDER_PROCESSES: "2", MUTINYBIM_RENDER_SECRET: SECRET });
    expect(said()).toContain(`2 processes on port ${port} on every address`);
    const sixth = Object.values(networkInterfaces()).flat().some((a) => a?.address === "::1");
    for (const host of ["127.0.0.1", ...(sixth ? ["[::1]"] : [])]) expect((await fetch(`http://${host}:${port}/`)).ok).toBe(true);
  }, 60_000);

  it("listens where Lambda Web Functions say", async () => {
    const port = await freePort();
    const { said } = await start({ AWS_LAMBDA_HTTP_ENDPOINT: `127.0.0.1:${port}`, MUTINYBIM_RENDER_PROCESSES: "1", MUTINYBIM_RENDER_SECRET: SECRET });
    expect(said()).toContain(`on 127.0.0.1:${port}`);
    expect(await (await fetch(`http://127.0.0.1:${port}/`)).json()).toMatchObject({ ok: true });
    for (const wrong of ["8080", "127.0.0.1:", "127.0.0.1:0", "127.0.0.1:80x", "127.0.0.1:99999", "bad host:8080", "127.0.0.1/path:8888"]) {
      expect([wrong, (await start({ AWS_LAMBDA_HTTP_ENDPOINT: wrong, MUTINYBIM_RENDER_PROCESSES: "1", MUTINYBIM_RENDER_SECRET: SECRET })).said()]).toEqual([wrong, expect.stringContaining(`AWS_LAMBDA_HTTP_ENDPOINT="${wrong}" is not`)]);
    }
  }, 60_000);
});

it("the fetch entry takes its settings as Cloudflare passes them", async () => {
  expect(await renderedBy((request) => worker.fetch(request, { MUTINYBIM_RENDER_SECRET: SECRET, MUTINYBIM_RENDER_MEMORY_MB: "96" }))).toBe(true);
});

it("the fetch entry takes only an amount of memory as its limit", () => {
  for (const memory of ["lots", "0", "-1", "Infinity", "1e308"]) expect(() => worker.fetch(new Request("http://worker/"), { MUTINYBIM_RENDER_SECRET: SECRET, MUTINYBIM_RENDER_MEMORY_MB: memory })).toThrow(`is a number of megabytes, not "${memory}"`);
});

it("the fetch entry goes by a new secret though its memory was kept", async () => {
  expect(await renderedBy((request) => worker.fetch(request, { MUTINYBIM_RENDER_SECRET: "the-secret-before-it-0123456789abcdef" })).catch((err: Error) => err.message)).toMatch(/don't share the same secret/);
  expect(await renderedBy((request) => worker.fetch(request, { MUTINYBIM_RENDER_SECRET: SECRET }))).toBe(true);
  // A render it is making still counts when a setting changes: the next waits for its turn.
  const busy: number[] = [];
  let held: Promise<Response> | undefined;
  expect(await renderedBy(async (request) => {
    // Kept before it is awaited, as both parts ask at once.
    held ??= worker.fetch(request.clone(), { MUTINYBIM_RENDER_SECRET: SECRET, MUTINYBIM_RENDER_MEMORY_MB: "96" });
    const first = await held;
    const answer = await worker.fetch(request, { MUTINYBIM_RENDER_SECRET: SECRET, MUTINYBIM_RENDER_MEMORY_MB: "94" });
    busy.push(answer.status);
    if (busy.length === 2) await first.body?.cancel();
    return answer;
  })).toBe(true);
  expect(busy.slice(0, 2)).toEqual([503, 503]);
});
