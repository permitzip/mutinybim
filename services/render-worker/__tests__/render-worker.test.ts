/**
 * @jest-environment node
 *
 * Render workers trace a prepared render over HTTP. The worker here is the
 * real one behind the Node entry, on this computer. The file is the one this
 * machine's threads make, a worker that stops or is busy is asked again for
 * what is missing, and nothing the two sides didn't sign is believed.
 */
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type RequestListener, type Server } from "node:http";
import { createServer as createTlsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Transform } from "node:stream";
import type * as Tls from "node:tls";
import { createSecureContext } from "node:tls";
import { createGzip } from "node:zlib";
import { PRESENTATION_RENDER_LIMITS, type ScriptExportRequest } from "@permitzip/bim-script";
import type { FrameRunner, RenderFramesJob } from "../../../packages/bim-mcp/src/render/frame-runner";
import { RenderJobError, renderPresentation } from "../../../packages/bim-mcp/src/render/job";
import { remoteUrlIssue } from "../../../packages/bim-mcp/src/render/remote-address";
import { remoteFrames, type RemoteFramesOptions } from "../../../packages/bim-mcp/src/render/remote-frames";
import { digestOf, joined, packFrames, partRow, partRows, REMOTE_HEADERS, REMOTE_LIMITS, refusalText, requestText, sceneMemory, secretKey, sign, base64url, unpackFrames, type RemoteHead, type RemotePart } from "../../../packages/bim-mcp/src/render/remote-protocol";
import type * as Encode from "../../../packages/bim-mcp/src/render/encode";
import { encodePngAside } from "../../../packages/bim-mcp/src/render/encode";
import { remoteWorker, type RemoteWorkerOptions } from "../../../packages/bim-mcp/src/render/remote-worker";
import { threadFrames } from "../../../packages/bim-mcp/src/render/thread-frames";
import { serve } from "../src/node";
import { modeledPartModel } from "../../../packages/bim-mcp/testing/modeled-part";

jest.mock("../../../packages/bim-mcp/src/render/encode", () => {
  const actual = jest.requireActual<typeof Encode>("../../../packages/bim-mcp/src/render/encode");
  return { ...actual, encodePngAside: jest.fn(actual.encodePngAside) };
});

jest.mock("node:tls", () => {
  const actual = jest.requireActual<typeof Tls>("node:tls");
  return { ...actual, createSecureContext: jest.fn(actual.createSecureContext) };
});

const SECRET = "a-shared-secret-for-tests-0123456789";
const model = modeledPartModel();
const still: ScriptExportRequest = { target: "still", scope: { kind: "model" }, label: "Tank", render: { kind: "still", width: 64, height: 45, samples: 2, bounces: 2 } };
const flythrough: ScriptExportRequest = {
  target: "flythrough", scope: { kind: "model" }, label: "Around the tank",
  render: {
    kind: "flythrough", width: 32, height: 24, samples: 2, bounces: 1, fps: 3,
    path: { id: "around", name: "Around", fps: 30, loop: false, keyframes: [
      { timeSec: 0, eyeMm: { x: -6000, y: -6000, z: 4000 }, targetMm: { x: 0, y: 0, z: 1000 }, fovDeg: 45 },
      { timeSec: 1, eyeMm: { x: 6000, y: -6000, z: 4000 }, targetMm: { x: 0, y: 0, z: 1000 }, fovDeg: 45 },
    ] },
  },
};

const servers: Server[] = [];
async function listen(server: Server): Promise<string> {
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}
const worker = (options: Partial<RemoteWorkerOptions> = {}) => listen(serve(remoteWorker({ secret: SECRET, ...options })));
/** Several one-at-a-time workers behind one address, each taking a turn, as a platform spreads requests. */
async function several(count: number): Promise<string> {
  const handlers = Array.from({ length: count }, () => remoteWorker({ secret: SECRET }));
  let turn = 0;
  return listen(serve((request) => (handlers[turn++ % count] as (typeof handlers)[number])(request)));
}
const runner = (url: string, options: Partial<RemoteFramesOptions> = {}) => remoteFrames({ url, secret: SECRET, wakeMs: 1_500, quietMs: 3_000, ...options });
const render = (request: ScriptExportRequest, frames: FrameRunner, options = {}) => renderPresentation(model, request, { frames, ...options });
const sameBytes = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  })));
});

/** What a prepared render looks like, taken from the job itself. */
async function prepared(request: ScriptExportRequest): Promise<RenderFramesJob> {
  let job: RenderFramesJob | undefined;
  const taker: FrameRunner = { sharedMemory: false, run: async (given) => { job = given; throw new RenderJobError("taken"); } };
  await render(request, taker).catch(() => {});
  if (!job) throw new Error("no job was prepared");
  return job;
}

describe("a render made by render workers", () => {
  it.each([["still", 1, still], ["still", 5, still], ["flythrough", 1, flythrough], ["flythrough", 3, flythrough], ["flythrough", 9, flythrough]] as const)("is this machine's file, byte for byte: a %s asked for in up to %i parts", async (_kind, parallel, request) => {
    const here = await render(request, threadFrames(2));
    const progress: number[] = [];
    const there = await render(request, runner(await several(4), { parallel }), { onProgress: (f: number) => progress.push(f) });
    expect(sameBytes(there.bytes, here.bytes)).toBe(true);
    expect({ ...there.counts }).toEqual({ ...here.counts });
    expect(there.warnings).toEqual(here.warnings);
    expect(progress.at(-1)).toBe(1);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
  });

  it("is made by one worker that takes the parts in turn, as it is asked again while busy", async () => {
    const here = await render(still, threadFrames(1));
    const there = await render(still, runner(await worker(), { parallel: 3 }));
    expect(sameBytes(there.bytes, here.bytes)).toBe(true);
  });

  it("carries on from the last row that arrived when a worker is cut off part way", async () => {
    const handle = remoteWorker({ secret: SECRET });
    const asked: number[] = [];
    const url = await listen(serve(async (request) => {
      asked.push(Number(new URL(request.url).searchParams.get("from")));
      const answer = await handle(request);
      if (asked.length > 3 || !answer.body) return answer;
      // The first three answers stop after a few records, as when a platform ends the worker.
      let records = 0;
      return new Response(answer.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          records += 1;
          if (records > 2) controller.terminate();
          else controller.enqueue(chunk);
        },
      })), answer);
    }));
    const big: ScriptExportRequest = { ...still, render: { kind: "still", width: 160, height: 90, samples: 64, bounces: 1 } };
    const there = await render(big, runner(url, { parallel: 1 }));
    expect(sameBytes(there.bytes, (await render(big, threadFrames(4))).bytes)).toBe(true);
    expect(asked.length).toBe(4);
    expect(asked).toEqual([...asked].sort((a, b) => a - b));
    expect(asked[1]).toBeGreaterThan(0);
  });

  it("is as bright, to the last digit, whichever frame comes in first", async () => {
    const job = await prepared(flythrough);
    const handlers = Array.from({ length: 4 }, () => remoteWorker({ secret: SECRET }));
    // An order in which adding these four up rounds differently.
    const url = await listen(serve(async (request) => {
      const part = Number(new URL(request.url).searchParams.get("part"));
      await new Promise((resolve) => setTimeout(resolve, [1, 2, 0, 3].indexOf(part) * 100));
      return (handlers[part] as (typeof handlers)[number])(request);
    }));
    const limit = { timeoutMs: 30_000 };
    expect((await runner(url).run(job, limit)).meanLuma).toBe((await threadFrames(1).run(job, limit)).meanLuma);
  });

  it("reads no further ahead than the frames it has compressed, and ends on time while one is", async () => {
    const compress = jest.mocked(encodePngAside);
    compress.mockClear();
    compress.mockImplementation(() => new Promise(() => {}));
    try {
      const heard: number[] = [];
      await expect(render(flythrough, runner(await worker(), { parallel: 1 }), { timeoutMs: 1_500, onProgress: (f: number) => heard.push(f) })).rejects.toThrow(/ran past 1\.5 s/);
      expect([compress.mock.calls.length, Math.max(...heard)]).toEqual([1, 1 / 4]);
      // A frame that can't be written ends the render there too.
      compress.mockClear();
      compress.mockImplementation(() => Promise.reject(new Error("no memory")));
      await expect(render(flythrough, runner(await worker(), { parallel: 1 }))).rejects.toThrow("The render failed: no memory Nothing was saved.");
      expect(compress).toHaveBeenCalledTimes(1);
    } finally {
      compress.mockImplementation(jest.requireActual<typeof Encode>("../../../packages/bim-mcp/src/render/encode").encodePngAside);
    }
  });

  it("ends on time while its scene is compressed", async () => {
    const job = await prepared(still);
    const gzip = jest.spyOn(Object.getPrototypeOf(createGzip()) as Transform, "_transform").mockImplementation(() => {});
    try {
      await expect(runner(await worker()).run(job, { timeoutMs: 300 })).rejects.toThrow(/Nothing of this render had come back from the render worker \(.*\) when its 0\.3 s ran out/);
    } finally {
      gzip.mockRestore();
    }
  });

  it("gives what was sent: every array, shared finishes once, and a zero that is negative", async () => {
    const job = await prepared(still);
    const tile = { side: 2, rgb: Float32Array.from({ length: 12 }, (_, i) => i / 12) };
    const scan = { tile, matrix: [1, 0, 0.5, 0, 1, -0] as const, average: [0.1, 0.2, 0.3] as const };
    const [frame] = job.frames;
    if (!frame) throw new Error("no frame");
    const sent: RenderFramesJob = {
      ...job,
      frames: [{ camera: { ...frame.camera, cropBox: { center: [1, 2, 3], halfSize: [4, 5, 6], rotationDeg: -0 } }, lighting: { ...frame.lighting, sunDirection: [-0, 0, 1], emitterDimmer: 0.25 } }],
      mesh: {
        ...job.mesh,
        // An odd count of 16-bit numbers, which needs filling out to 4 bytes.
        indices: job.mesh.indices.slice(0, 9), triMaterials: Uint16Array.of(0, 0, 0),
        optics: new Float32Array(3 * 2).fill(1.5), emission: new Float32Array(3 * 3).fill(0.5),
        materials: new Float32Array(3 * 6).fill(0.25), scans: [scan, null, { ...scan }], wholeDiagonalMm: 1234.5,
      },
    };
    const bytes = joined(packFrames(sent));
    // In small, uneven pieces, as a network delivers them.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < bytes.length; at += 777) controller.enqueue(bytes.slice(at, at + 777));
        controller.close();
      },
    });
    const heads: RemoteHead[] = [];
    const got = await unpackFrames(stream, (head) => heads.push(head));
    expect(got).toEqual({ mesh: sent.mesh, frames: sent.frames, width: sent.width, height: sent.height, samples: sent.samples, bounces: sent.bounces });
    expect(Object.is(got.frames[0]?.lighting.sunDirection[0], -0)).toBe(true);
    expect(got.mesh.scans?.[0]?.tile).toBe(got.mesh.scans?.[2]?.tile);
    // A finish takes memory. A material without one takes none for it.
    const [head] = heads as [RemoteHead];
    const memory = (scans: RemoteHead["scans"]) => sceneMemory({ ...head, scans });
    expect(memory([null, null, null])).toBe(memory(undefined));
    expect(memory(head.scans)).toBeGreaterThan(memory([null, null, null]));
    // So does each triangle that glows, and only those.
    expect([head.glowing, sceneMemory(head) > sceneMemory({ ...head, glowing: 0 })]).toEqual([3, true]);
  });

  it("gives a view with nothing in it, which shared memory keeps one empty slot for", async () => {
    const job = await prepared(still);
    const mesh = { ...job.mesh, positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0), triMaterials: new Uint16Array(new SharedArrayBuffer(2)) };
    const got = await unpackFrames(new Blob([joined(packFrames({ ...job, mesh }))]).stream(), () => {});
    expect([got.mesh.indices.length, got.mesh.triMaterials.length]).toEqual([0, 0]);
  });

  it("gives every row to one part and leaves none out", () => {
    for (const [frames, height] of [[1, 45], [1, 3], [7, 24], [2, 1]] as const) for (const parts of [1, 2, 3]) {
      const seen = new Set<string>();
      for (let part = 0; part < parts; part += 1) for (let n = 0; n < partRows(frames, height, { part, parts }); n += 1) {
        const { frame, row } = partRow(frames, height, { part, parts }, n);
        expect(frame < frames && row < height).toBe(true);
        expect(seen.has(`${frame}/${row}`)).toBe(false);
        seen.add(`${frame}/${row}`);
      }
      expect(seen.size).toBe(frames * height);
    }
  });

  it("reads as much as a render may ask", () => {
    const { still: s, flythrough: f, maxTriangles, maxBounces } = PRESENTATION_RENDER_LIMITS;
    expect(REMOTE_LIMITS).toMatchObject({ triangles: maxTriangles, bounces: maxBounces, side: Math.max(s.maxSide, f.maxSide), samples: Math.max(s.maxSamples, f.maxSamples), frames: f.maxFrames });
  });
});

describe("a render worker that can't make it", () => {
  const refusal = async (request: ScriptExportRequest, frames: FrameRunner, options = {}) => {
    const err = await render(request, frames, options).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(RenderJobError);
    return (err as Error).message;
  };

  const signedRefusal = async (request: Request, status: number, code: string, message: string) => {
    const words = JSON.stringify({ code, message });
    return new Response(words, { status, headers: { [REMOTE_HEADERS.signature]: base64url(await sign(await secretKey(SECRET), refusalText(request.headers.get(REMOTE_HEADERS.signature) ?? "", status, words))) } });
  };

  it("says what a view too large for it needs, and that it has less", async () => {
    expect(await refusal(still, runner(await worker({ maxSceneBytes: 1000 })))).toMatch(/^The view, with [\d,]+ triangles and its finishes, takes about \d+ MB of memory to trace, and this server's render worker has 0 MB for it\. Nothing was rendered\./);
  });

  it("says the secrets differ, and takes the one before it while it is replaced", async () => {
    const other = "another-shared-secret-for-tests-98765";
    expect(await refusal(still, runner(await worker({ secret: other })))).toMatch(/don't share the same secret/);
    await expect(render(still, runner(await worker({ secret: other, previousSecret: SECRET })))).resolves.toBeTruthy();
    expect(await refusal(still, runner(await worker({ secret: undefined })))).toMatch(/has no usable shared secret set/);
    expect(await refusal(still, runner(await worker({ previousSecret: "abc" })))).toMatch(/^The render worker's previous secret is shorter than 32 characters\. Nothing was rendered\./);
  });

  it("is waited for while it runs another build, then names both", async () => {
    // Its own list: another part's answer may still come in, and be told of, after the render is refused.
    const differ: string[] = [];
    expect(await refusal(still, runner(await worker({ build: "aaaaaaaaaaaaaaaa" }), { build: "bbbbbbbbbbbbbbbb", wakeMs: 300, log: (l) => differ.push(l) }))).toMatch(/runs build aaaaaaaaaaaa and this server runs bbbbbbbbbbbb/);
    expect(differ.join()).toMatch(/builds differ/);
    // Without one on each side nothing can be compared, which the operator is told once.
    const lines: string[] = [];
    const unnamed = runner(await worker({ build: "aaaaaaaaaaaaaaaa" }), { parallel: 2, log: (l) => lines.push(l) });
    for (let i = 0; i < 2; i += 1) await render(still, unnamed);
    expect(lines).toEqual([expect.stringMatching(/its build isn't compared with this server's, because MUTINYBIM_BUILD isn't set here\./)]);
    lines.splice(0);
    await render(still, runner(await worker(), { log: (l) => lines.push(l) }));
    expect(lines).toEqual([expect.stringMatching(/isn't set here or there\./)]);
    // One without a build that takes over from another build proves nothing about the two.
    lines.splice(0);
    let asked = 0;
    const [other, none] = [remoteWorker({ secret: SECRET, build: "aaaaaaaaaaaaaaaa" }), remoteWorker({ secret: SECRET })];
    await render(still, runner(await listen(serve((request) => (asked++ === 0 ? other : none)(request))), { build: "bbbbbbbbbbbbbbbb", parallel: 1, log: (l) => lines.push(l) }));
    expect(lines).toEqual([expect.stringMatching(/builds differ/), expect.stringMatching(/takes work again/), expect.stringMatching(/isn't set there\./)]);
    // It is told again when one that could be compared has been there since, whether it matched or not.
    lines.splice(0);
    const same = remoteWorker({ secret: SECRET, build: "bbbbbbbbbbbbbbbb" });
    let turn = 0;
    let refusals = 1;
    const changing = runner(await listen(serve((request) => (turn === 1 ? same : turn === 3 && refusals-- > 0 ? other : none)(request))), { build: "bbbbbbbbbbbbbbbb", parallel: 1, log: (l) => lines.push(l) });
    for (; turn < 4; turn += 1) await render(still, changing);
    expect(lines).toEqual([expect.stringMatching(/isn't set there\./), expect.stringMatching(/isn't set there\./), expect.stringMatching(/builds differ/), expect.stringMatching(/takes work again/), expect.stringMatching(/isn't set there\./)]);
  });

  it("is refused in words when it can't be reached, or made here if the operator chose that", async () => {
    const lines: string[] = [];
    expect(await refusal(still, runner("http://127.0.0.1:9/", { wakeMs: 200 }))).toBe("The render worker (127.0.0.1:9) can't be reached: ECONNREFUSED. Nothing was saved. Render again in a minute; if it keeps failing, ask the server's operator to check the render worker.");
    const made = await render(still, runner("http://127.0.0.1:9/", { wakeMs: 200, fallback: "local", log: (l) => lines.push(l) }), { threads: 1 });
    expect(made.metadata).toMatchObject({ render: { threads: 1 } });
    expect(sameBytes(made.bytes, (await render(still, threadFrames(1))).bytes)).toBe(true);
    expect(lines.join("\n")).toMatch(/unreachable \(ECONNREFUSED\)\nrendering on this machine instead/);
  });

  it.each([[413, /too large for the platform/], [403, /its platform turns this server away \(HTTP 403\)/], [502, /can't be reached: it answered HTTP 502 without the render worker's signature/]])("repeats none of a platform's own HTTP %i", async (status, words) => {
    const url = await listen(createServer((req, res) => { req.resume().on("end", () => res.writeHead(status).end(JSON.stringify({ code: "busy", message: "<b>buy now</b>" }))); }));
    const said = await refusal(still, runner(url, { wakeMs: 200 }));
    expect(said).toMatch(words);
    expect(said).not.toContain("buy now");
  });

  it("is not believed when its rows were changed, dropped or repeated on the way", async () => {
    for (const change of ["changed", "dropped", "repeated"] as const) {
      const handle = remoteWorker({ secret: SECRET });
      const url = await listen(serve(async (request) => {
        const answer = await handle(request);
        let records = 0;
        return new Response(answer.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            records += 1;
            if (records !== 2) return controller.enqueue(chunk);
            if (change === "dropped") return;
            const altered = chunk.slice();
            if (change === "changed") altered[20] = (altered[20] ?? 0) ^ 1;
            controller.enqueue(altered);
            if (change === "repeated") controller.enqueue(chunk);
          },
        })), answer);
      }));
      const wide: ScriptExportRequest = { ...still, render: { kind: "still", width: 160, height: 24, samples: 64, bounces: 1 } };
      // A repeated record is caught on its second copy, after the first was rightly kept, so that render may still be finished.
      const said = await render(wide, runner(url, { wakeMs: 200, parallel: 1 })).then((made) => made.bytes, (e: Error) => e.message);
      if (change === "repeated" && typeof said !== "string") expect(sameBytes(said, (await render(wide, threadFrames(1))).bytes)).toBe(true);
      else expect(said).toMatch(/isn't signed with the shared secret/);
    }
  });

  it("stops tracing when the render is stopped, and is free for the next", async () => {
    const url = await worker();
    const long: ScriptExportRequest = { ...still, render: { kind: "still", width: 640, height: 360, samples: 64, bounces: 4 } };
    const stop = new AbortController();
    const begun = render(long, runner(url, { parallel: 1 }), { signal: stop.signal, onProgress: (f: number) => { if (f > 0) stop.abort(new RenderJobError("Nobody waits for it.")); } });
    await expect(begun).rejects.toThrow("Nobody waits for it.");
    const started = Date.now();
    await render(still, runner(url, { parallel: 1 }));
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("is free again when the server hung up after it sent the scene and before it was answered", async () => {
    const handle = remoteWorker({ secret: SECRET });
    let hungUp = false;
    const stop = new AbortController();
    const url = await listen(serve(async (request) => {
      const answer = await handle(request);
      if (!hungUp && answer.ok) {
        hungUp = true;
        stop.abort(new RenderJobError("Nobody waits for it."));
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      return answer;
    }));
    await expect(render(still, runner(url, { parallel: 1 }), { signal: stop.signal })).rejects.toThrow("Nobody waits for it.");
    await expect(render(still, runner(url, { parallel: 1 }), { timeoutMs: 5_000 })).resolves.toBeTruthy();
  });

  it("makes no file of a render that was stopped, or ran out of time, as its last rows came in", async () => {
    const handle = remoteWorker({ secret: SECRET });
    // Everything at once, as when a platform holds the answer back until it is whole.
    const url = await listen(serve(async (request) => { const answer = await handle(request); return new Response(await answer.arrayBuffer(), answer); }));
    const stop = new AbortController();
    await expect(render(still, runner(url, { parallel: 1 }), { signal: stop.signal, onProgress: (f: number) => { if (f === 1) stop.abort(new RenderJobError("Nobody waits for it.")); } })).rejects.toThrow("Nobody waits for it.");
    const now = Date.now;
    const late = (f: number) => { if (f === 1) jest.spyOn(Date, "now").mockImplementation(() => now() + 15_000); };
    try {
      await expect(render(still, runner(url, { parallel: 1 }), { timeoutMs: 15_000, onProgress: late })).rejects.toThrow(/ran past 15 s/);
    } finally {
      jest.restoreAllMocks();
    }
  });

  it("is not asked for a picture by two builds, which may trace it differently", async () => {
    const builds = ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"].map((build) => remoteWorker({ secret: SECRET, build }));
    const url = await listen(serve((request) => (builds[Number(new URL(request.url).searchParams.get("part"))] as (typeof builds)[number])(request)));
    expect(await refusal(still, runner(url, { parallel: 2 }))).toMatch(/was replaced by another build while it rendered\. Nothing was saved\./);
    // One that doesn't say which it is can't be told from another.
    const lines: string[] = [];
    const some = [builds[0], remoteWorker({ secret: SECRET })] as typeof builds;
    const mixed = await listen(serve((request) => (some[Number(new URL(request.url).searchParams.get("part"))] as (typeof builds)[number])(request)));
    expect(await refusal(still, runner(mixed, { parallel: 2, build: "aaaaaaaaaaaaaaaa", log: (l) => lines.push(l) }))).toMatch(/only one says which build it is\. Nothing was saved\./);
    expect(lines).toEqual([expect.stringMatching(/isn't set there\./)]);
  });

  it("is there as long as it answers any part, though its platform turns another away", async () => {
    const handle = remoteWorker({ secret: SECRET });
    let first = 0;
    let records = 0;
    const url = await listen(serve(async (request) => {
      if (new URL(request.url).searchParams.get("part") === "1" && Date.now() < (first ||= Date.now()) + 2_000) return new Response(await request.arrayBuffer().then(() => "slow down"), { status: 429 });
      const answer = await handle(request);
      if (!answer.body) return answer;
      // That it started, then its rows, each after most of the wait for one that says nothing.
      return new Response(answer.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        async transform(chunk, controller) { records += 1; if (records <= 2) await new Promise((resolve) => setTimeout(resolve, 800)); controller.enqueue(chunk); },
      })), answer);
    }));
    await expect(render(still, runner(url, { parallel: 2, wakeMs: 1_200 }))).resolves.toBeTruthy();
  }, 30_000);

  it("is told of as slow, not busy, once it took the render", async () => {
    const handle = remoteWorker({ secret: SECRET });
    const url = await listen(serve(async (request) => {
      if (new URL(request.url).searchParams.get("part") === "0") {
        const answer = await handle(request);
        const reader = answer.body?.getReader();
        // It says it started, and then nothing.
        return new Response(new ReadableStream<Uint8Array>({ async start(controller) { const next = await reader?.read(); if (next?.value) controller.enqueue(next.value); } }), answer);
      }
      return handle(request);
    }));
    expect(await refusal(still, runner(url, { parallel: 2 }), { timeoutMs: 1_500 })).toMatch(/ran past 1\.5 s/);
  });

  it("is told of as busy when another render had it, whatever its platform answered last", async () => {
    const handle = remoteWorker({ secret: SECRET });
    let asked = 0;
    const url = await listen(serve(async (request) => {
      asked += 1;
      if (asked > 2) return new Response(await request.arrayBuffer().then(() => "bad gateway"), { status: 502 });
      const answer = await handle(request);
      // The first is taken and never read, so the worker stays busy.
      return asked === 1 ? new Promise<Response>(() => {}) : answer;
    }));
    const stop = new AbortController();
    const first = refusal(still, runner(url, { parallel: 1 }), { signal: stop.signal });
    for (let waits = 0; asked < 1 && waits < 500; waits += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await refusal(still, runner(url, { parallel: 1, wakeMs: 9_000 }), { timeoutMs: 1_200 })).toMatch(/Nothing of this render had come back .* when its 1\.2 s ran out\. Nothing was saved\. It was busy with other renders: render again in a few minutes\./);
    expect(asked).toBeGreaterThan(2);
    stop.abort();
    await first;
  });

  it("is not asked again for rows it gave because the caller's own progress report failed", async () => {
    const wide: ScriptExportRequest = { ...still, render: { kind: "still", width: 100, height: 24, samples: 100, bounces: 1 } };
    let broke = false;
    let after = 0;
    const broken = (f: number) => { if (broke) after += 1; if (f > 0 && !broke) { broke = true; throw new Error("the caller's own"); } };
    // All its rows at once, so more are in hand when the first report fails.
    const handle = remoteWorker({ secret: SECRET });
    const url = await listen(serve(async (request) => { const answer = await handle(request); return new Response(await answer.arrayBuffer(), answer); }));
    await expect(render(wide, runner(url, { parallel: 1 }), { onProgress: broken })).rejects.toThrow("the caller's own");
    expect(after).toBe(0);
    // Nor is it the end of this process when the render has come back to its own threads.
    broke = false;
    await expect(render(wide, runner("http://127.0.0.1:9/", { wakeMs: 100, fallback: "local" }), { onProgress: broken })).rejects.toThrow("the caller's own");
  });

  it("is given up on, in true words or for this machine, when it dies each time it has taken a part", async () => {
    const handle = remoteWorker({ secret: SECRET });
    // Its first record and no more. A part that finds it taken hears that it is busy.
    const url = await listen(serve(async (request) => {
      const answer = await handle(request);
      if (!answer.ok || !answer.body) return answer;
      const reader = answer.body.getReader();
      const first = await reader.read();
      return new Response(new ReadableStream<Uint8Array>({
        start: (controller) => { if (first.value) controller.enqueue(first.value); },
        pull: async (controller) => { await new Promise((resolve) => setTimeout(resolve, 50)); await reader.cancel(); controller.error(new Error("died")); },
      }, { highWaterMark: 0 }), answer);
    }));
    const lines: string[] = [];
    const options = { parallel: 2, wakeMs: 800, log: (l: string) => lines.push(l) };
    expect(await refusal(still, runner(url, options), { timeoutMs: 15_000 })).toMatch(/stopped answering while it rendered: .*Nothing was saved\./);
    await expect(render(still, runner(url, { ...options, fallback: "local" }), { timeoutMs: 15_000 })).resolves.toBeTruthy();
    expect(lines.join("\n")).toMatch(/unreachable \([^]*unreachable \(.*\)\nrendering on this machine instead/);
  }, 40_000);

  it("is given up on when it dies of the scene each time, though it tells the render's other parts that it is busy", async () => {
    let handle = remoteWorker({ secret: SECRET });
    const busy: number[] = [];
    const url = await listen(serve(async (request) => {
      const answer = await handle(request);
      if (!answer.ok) { busy.push(answer.status); return answer; }
      // Out of memory before it says that it started, then back with nothing in hand.
      await new Promise((resolve) => setTimeout(resolve, 300));
      handle = remoteWorker({ secret: SECRET });
      return new Response("killed", { status: 502 });
    }));
    const began = Date.now();
    expect(await refusal(still, runner(url, { parallel: 4, wakeMs: 1_000 }), { timeoutMs: 15_000 })).toMatch(/can't be reached: it answered HTTP 502/);
    expect(Date.now() - began).toBeLessThan(5_000);
    expect(busy).toContain(503);
  }, 20_000);

  it("is given up on when it only makes a part whose answer was cut off, and not while another part waits for it", async () => {
    let handle = remoteWorker({ secret: SECRET });
    let cut: string | null = null;
    const url = await listen(serve(async (request) => {
      const part = new URL(request.url).searchParams.get("part");
      const answer = await handle(request);
      // Its platform cut the answer off, and nobody told the worker.
      if (answer.ok) { cut = part; return new Response("bad gateway", { status: 502 }); }
      if (part !== cut) await new Promise((resolve) => setTimeout(resolve, 5_000).unref());
      return answer;
    }));
    // The others wait for an answer all the while.
    const options = { parallel: 4, wakeMs: 500 };
    expect(await refusal(still, runner(url, options), { timeoutMs: 4_000 })).toMatch(/can't be reached: it is still making a part whose answer was cut off\. Nothing was saved\./);
    handle = remoteWorker({ secret: SECRET });
    await expect(render(still, runner(url, { ...options, fallback: "local" }), { timeoutMs: 4_000 })).resolves.toBeTruthy();
    // Slow to read the scene, for longer than one that says nothing is waited for.
    const slow = remoteWorker({ secret: SECRET });
    let taken = false;
    const late = await listen(serve(async (request) => {
      const answer = await slow(request);
      if (!answer.ok || taken) return answer;
      taken = true;
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      return answer;
    }));
    await expect(render(still, runner(late, options), { timeoutMs: 9_000 })).resolves.toBeTruthy();
  }, 30_000);

  it.each(["is cut off each time", "dies each time", "dies and stays away", "dies after some rows and stays away", "dies before another part is done and stays away"] as const)("is given up on when it %s, though another at its address is busy with someone else's render", async (how) => {
    const [first, other] = [remoteWorker({ secret: SECRET }), remoteWorker({ secret: SECRET })];
    let held = false;
    let gone = false;
    const url = await listen(serve(async (request) => {
      const part = held ? new URL(request.url).searchParams.get("part") : null;
      if (part === "1" && how === "dies before another part is done and stays away") {
        const whole = await remoteWorker({ secret: SECRET })(request);
        const rows = await whole.arrayBuffer();
        for (let waits = 0; !gone && waits < 300; waits += 1) await new Promise((resolve) => setTimeout(resolve, 10));
        await new Promise((resolve) => setTimeout(resolve, 100));
        return new Response(rows, whole);
      }
      const firsts = part === "0";
      if (firsts && gone) return new Response(await request.arrayBuffer().then(() => "bad gateway"), { status: 502 });
      const answer = await (firsts ? first : other)(request);
      if (!answer.ok) return answer;
      // Someone else's answer, which nobody reads.
      if (!held) { held = true; return new Promise<Response>(() => {}); }
      if (how === "is cut off each time") return new Response("bad gateway", { status: 502 });
      gone = how !== "dies each time";
      const reader = answer.body?.getReader();
      const sent = [(await reader?.read())?.value];
      if (how === "dies after some rows and stays away") sent.push((await reader?.read())?.value);
      await reader?.cancel();
      return new Response(new Blob(sent.map((piece) => Uint8Array.from(piece ?? []))), answer);
    }));
    const stop = new AbortController();
    const someone = refusal(still, runner(url, { parallel: 1 }), { signal: stop.signal });
    try {
      for (let waits = 0; !held && waits < 500; waits += 1) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(held).toBe(true);
      // A row in each record, so the part isn't made by its first rows.
      const slow: ScriptExportRequest = { ...still, render: { kind: "still", width: 320, height: 45, samples: 250, bounces: 1 } };
      // Enough parts that one of them is always hearing from the busy one.
      expect(await refusal(slow, runner(url, { parallel: 12, wakeMs: 1_000 }), { timeoutMs: 4_000 })).toMatch(how === "is cut off each time" ? /can't be reached: it is still making a part/ : /stopped answering while it rendered: .*Nothing was saved\./);
    } finally {
      stop.abort();
      await someone;
    }
  }, 20_000);

  it("is not given up on for one lost answer, however long ago it took another part", async () => {
    const [first, other] = [remoteWorker({ secret: SECRET }), remoteWorker({ secret: SECRET })];
    let asked = 0;
    const url = await listen(serve(async (request) => {
      if (new URL(request.url).searchParams.get("part") === "1") {
        asked += 1;
        if (asked > 2) return other(request);
        await request.arrayBuffer();
        if (asked === 2) return new Response("bad gateway", { status: 502 });
        // Someone else's render has the other worker, and it says so late.
        await new Promise((resolve) => setTimeout(resolve, 700));
        return signedRefusal(request, 503, "busy", "It makes another render.");
      }
      const answer = await first(request);
      // That it started, then no rows for a while.
      return new Response(answer.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        async transform(chunk, controller) { controller.enqueue(chunk); await new Promise((resolve) => setTimeout(resolve, 2_000)); },
      })), answer);
    }));
    await expect(render(still, runner(url, { parallel: 2, wakeMs: 700 }), { timeoutMs: 15_000 })).resolves.toBeTruthy();
    expect(asked).toBe(3);
    // Nor when that answer took longer than one that is gone is waited for.
    let late = 0;
    const slow = await listen(serve(async (request) => {
      late += 1;
      if (late > 1) return first(request);
      await request.arrayBuffer();
      await new Promise((resolve) => setTimeout(resolve, 900));
      return new Response("bad gateway", { status: 502 });
    }));
    await expect(render(still, runner(slow, { parallel: 1, wakeMs: 700 }), { timeoutMs: 15_000 })).resolves.toBeTruthy();
    expect(late).toBe(2);
  }, 20_000);

  it("is asked again when an older build answers late in a render, and not once every row is in", async () => {
    const [same, other] = ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"].map((build) => remoteWorker({ secret: SECRET, build })) as [ReturnType<typeof remoteWorker>, ReturnType<typeof remoteWorker>];
    let asked = 0;
    const url = await listen(serve(async (request) => {
      asked += 1;
      const answer = await (asked === 2 ? other : same)(request);
      if (!answer.body || asked === 2) return answer;
      let records = 0;
      return new Response(answer.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        async transform(chunk, controller) {
          records += 1;
          // The first is slow, and cut off after it has rendered for longer than a worker is waited for. The last never ends, though every row came.
          if (asked === 1) await new Promise((resolve) => setTimeout(resolve, 350));
          if (asked === 1 && records > 3) return controller.terminate();
          controller.enqueue(chunk);
        },
        flush: () => (asked === 3 ? new Promise(() => {}) : undefined),
      })), answer);
    }));
    const big: ScriptExportRequest = { ...still, render: { kind: "still", width: 160, height: 90, samples: 64, bounces: 1 } };
    const there = await render(big, runner(url, { parallel: 1, quietMs: 30_000, wakeMs: 700, build: "aaaaaaaaaaaaaaaa" }));
    expect(sameBytes(there.bytes, (await render(big, threadFrames(4))).bytes)).toBe(true);
    expect(asked).toBe(3);
  }, 20_000);

  it("is told of in true words when it goes silent, or answers in another protocol", async () => {
    // It heard no more of the scene, which isn't being busy.
    const stalled = await listen(serve(async (request) => {
      await request.arrayBuffer();
      return signedRefusal(request, 408, "stalled", "It went quiet.");
    }));
    expect(await refusal(still, runner(stalled, { wakeMs: 300 }))).toMatch(/can't be reached: it stopped receiving the scene\. Nothing was saved\./);
    const handle = remoteWorker({ secret: SECRET });
    const silent = await listen(serve(async (request) => {
      const answer = await handle(request);
      const first = await answer.body?.getReader().read();
      return new Response(new ReadableStream<Uint8Array>({ start: (controller) => { if (first?.value) controller.enqueue(first.value); } }), answer);
    }));
    expect(await refusal(still, runner(silent, { parallel: 1, wakeMs: 500, quietMs: 1_000 }))).toMatch(/stopped answering while it rendered: no word from it for 1 s\./);
    const other = createServer();
    other.on("connection", (socket) => socket.once("data", () => socket.end("HTTP/1.1 101 Switching Protocols\r\nconnection: upgrade\r\nupgrade: x\r\n\r\n")));
    expect(await refusal(still, runner(await listen(other), { wakeMs: 200 }))).toMatch(/can't be reached: it closed the connection without an answer\./);
  });

  it("takes as many finishes placed on their own as 16-bit numbers can name, and is sent no more than it reads", async () => {
    const job = await prepared(still);
    const placed = (count: number): RenderFramesJob => {
      const tile = { side: 1, rgb: new Float32Array(3).fill(0.5) };
      const scans = Array.from({ length: count }, (_, i) => ({ tile, matrix: [Math.cos(i), -Math.sin(i), i / 7, Math.sin(i), Math.cos(i), -i / 3] as const, average: [1 / 3, 1 / 3, 1 / 3] as const }));
      return { ...job, mesh: { ...job.mesh, materials: new Float32Array(count * 6).fill(0.5), optics: undefined, emission: undefined, scans } };
    };
    const url = await worker();
    await expect(runner(url, { parallel: 1 }).run(placed(65_536), { timeoutMs: 20_000 })).resolves.toBeTruthy();
    await expect(runner(url).run(placed(120_000), { timeoutMs: 20_000 })).rejects.toThrow(/^The view has more finishes with a position of their own than a render worker reads\. Nothing was rendered\./);
  }, 40_000);

  it("is asked for a whole number of parts", () => {
    for (const parallel of [NaN, 0, 1.5, 65]) expect(() => runner("http://127.0.0.1:9/", { parallel })).toThrow(/1 to 64 parts at once/);
  });

  it("is sent nothing without a post-quantum key exchange", async () => {
    const tooOld = () => { throw new Error("Failed to set ECDH curve"); };
    jest.mocked(createSecureContext).mockImplementationOnce(tooOld).mockImplementationOnce(tooOld);
    expect(await refusal(still, runner("https://127.0.0.1:9/"))).toMatch(/Ask the server's operator to run Node 22\.20 or later in version 22, or Node 24\.5 or later\./);
    const lines: string[] = [];
    await expect(render(still, runner("https://127.0.0.1:9/", { fallback: "local", log: (l) => lines.push(l) }))).resolves.toBeTruthy();
    expect(lines).toEqual([expect.stringMatching(/this server's Node .* can't make/), expect.stringMatching(/rendering on this machine instead/)]);
    try {
      createSecureContext({ ecdhCurve: "X25519MLKEM768" });
    } catch {
      // This Node really is too old for the rest.
      return;
    }
    const folder = mkdtempSync(join(tmpdir(), "render-tls-"));
    try {
      const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
      execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:3072", "-nodes", "-subj", "/CN=localhost", "-days", "1", "-keyout", key, "-out", cert], { stdio: "pipe" });
      let requests = 0;
      const leaf = join(folder, "leaf.pem");
      execFileSync("openssl", ["req", "-x509", "-CA", cert, "-CAkey", key, "-key", key, "-subj", "/CN=render", "-days", "1", "-out", leaf], { stdio: "pipe" });
      const reason = async (ecdhCurve: string, shown = cert) => {
        const url = await listen(createTlsServer({ key: readFileSync(key), cert: readFileSync(shown), ecdhCurve }, (_req, res) => { requests += 1; res.end(); }));
        return refusal(still, runner(url.replace("http:", "https:")));
      };
      expect(await reason("P-384:X25519")).toMatch(/no trusted TLS 1\.3 connection with AES-256 and a post-quantum key exchange could be made \(EPROTO\)/);
      // Past the key exchange, it is the certificate nobody vouches for that stops it.
      expect(await reason("X25519MLKEM768")).toMatch(/could be made \(DEPTH_ZERO_SELF_SIGNED_CERT\)/);
      expect(await reason("X25519MLKEM768", leaf)).toMatch(/could be made \(UNABLE_TO_VERIFY_LEAF_SIGNATURE\)/);
      expect(requests).toBe(0);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("is given no longer than the render may take", async () => {
    const url = await listen(createServer(((req: IncomingMessage) => { req.resume(); }) satisfies RequestListener));
    expect(await refusal(still, runner(url), { timeoutMs: 400 })).toBe(`Nothing of this render had come back from the render worker (${new URL(url).host}) when its 0.4 s ran out. Nothing was saved. Hide what the picture doesn't need in the view, so there is less to send, or ask the server's operator to check the render worker and the connection to it.`);
  });
});

describe("a request to a render worker", () => {
  /** Ask the handler itself, so what reaches it can be wrong in any way. */
  async function ask(change: { readonly body?: Uint8Array<ArrayBuffer>; readonly time?: number; readonly query?: string; readonly part?: RemotePart; readonly signed?: string; readonly to?: ReturnType<typeof remoteWorker>; readonly signal?: AbortSignal; readonly unread?: boolean; readonly endless?: boolean | (() => void) } = {}): Promise<{ status: number; code: string; signed?: true }> {
    const packed = joined(packFrames(await prepared(still)));
    const body = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
    const time = String(change.time ?? Date.now());
    const part = change.part ?? { part: 0, parts: 1, from: 0 };
    const digest = await digestOf(change.body ?? body);
    const name = crypto.randomUUID();
    const signature = base64url(await sign(await secretKey(change.signed ?? SECRET), requestText(part, time, digest, "", name)));
    // The platform says the server is gone, and never ends what it was sending.
    const endless = new ReadableStream<Uint8Array>({ start: (controller) => { controller.enqueue(body.slice(0, 100)); }, pull: () => { if (typeof change.endless === "function") setTimeout(change.endless, 0); } });
    const answer = await (change.to ?? remoteWorker({ secret: SECRET }))(new Request(`http://worker/${change.query ?? `?${new URLSearchParams(Object.entries(part).map(([name, n]) => [name, String(n)])).toString()}`}`, {
      method: "POST", ...(change.endless ? { body: endless, duplex: "half" } : { body: change.body ?? body }), ...(change.signal ? { signal: change.signal } : {}),
      headers: { [REMOTE_HEADERS.time]: time, [REMOTE_HEADERS.body]: digest, [REMOTE_HEADERS.signature]: signature, [REMOTE_HEADERS.render]: name },
    } as RequestInit));
    if (answer.ok && !change.unread) await answer.body?.cancel();
    if (answer.ok) return { status: answer.status, code: "" };
    const words = await answer.text();
    const signed = answer.headers.get(REMOTE_HEADERS.signature) === base64url(await sign(await secretKey(SECRET), refusalText(signature, answer.status, words)));
    return { status: answer.status, code: (JSON.parse(words) as { code: string }).code, ...(signed ? { signed: true as const } : {}) };
  }

  it("waits for the one before it only until that one's server is gone, however the platform says so", async () => {
    const to = remoteWorker({ secret: SECRET });
    const gone = new AbortController();
    expect((await ask({ to, unread: true, signal: gone.signal })).status).toBe(200);
    expect(await ask({ to })).toEqual({ status: 503, code: "busy", signed: true });
    // One that is refused, and gives up before it has sent all, keeps nothing waiting either.
    const refused = new AbortController();
    setTimeout(() => refused.abort(), 100);
    expect(await ask({ to, endless: true, signal: refused.signal })).toEqual({ status: 503, code: "busy", signed: true });
    gone.abort();
    expect((await ask({ to, unread: true })).status).toBe(200);
    // This time it says nothing at all.
    expect(await ask({ to })).toEqual({ status: 503, code: "busy", signed: true });
    const half = new AbortController();
    const upload = ask({ to: remoteWorker({ secret: SECRET }), endless: true, signal: half.signal });
    setTimeout(() => half.abort(), 50);
    expect(await upload).toEqual({ status: 408, code: "stalled", signed: true });
    // It may be gone before its request is looked at, which no later word of it says.
    expect(await ask({ to: remoteWorker({ secret: SECRET }), endless: true, signal: AbortSignal.abort() })).toEqual({ status: 408, code: "stalled", signed: true });
    const now = Date.now() + 31_000;
    const clock = jest.spyOn(Date, "now").mockImplementation(() => now);
    try {
      expect((await ask({ to })).status).toBe(200);
    } finally {
      clock.mockRestore();
    }
  });

  it("is told that it went quiet, not that it is damaged, when its stalled scene lost its turn", async () => {
    const to = remoteWorker({ secret: SECRET });
    let stalled: ReturnType<typeof ask> | undefined;
    await new Promise<void>((reading) => { stalled = ask({ to, endless: reading }); });
    const now = Date.now() + 31_000;
    const clock = jest.spyOn(Date, "now").mockImplementation(() => now);
    try {
      expect((await ask({ to })).status).toBe(200);
      expect(await stalled).toEqual({ status: 408, code: "stalled", signed: true });
    } finally {
      clock.mockRestore();
    }
  });

  it("is turned away when it is old, unsigned, changed or not a scene", async () => {
    expect(await ask({ time: Date.now() - 300_000 })).toEqual({ status: 401, code: "stale", signed: true });
    expect(await ask({ signed: "a-different-secret-for-tests-98765432" })).toEqual({ status: 401, code: "unauthorized" });
    expect(await ask({ query: "?part=1&parts=2&from=0" })).toEqual({ status: 401, code: "unauthorized" });
    expect(await ask({ query: "" })).toEqual({ status: 401, code: "unauthorized" });
    for (const part of [{ part: 4, parts: 4, from: 0 }, { part: 0, parts: 65, from: 0 }, { part: 0, parts: 64, from: 0 }, { part: -1, parts: 1, from: 0 }, { part: 0.5, parts: 1, from: 0 }, { part: 0, parts: 0, from: 0 }, { part: 0, parts: 1, from: 1e21 }, { part: 0, parts: 1, from: NaN }, { part: 0, parts: 1, from: 45 }]) expect([part, await ask({ part })]).toEqual([part, { status: 400, code: "part", signed: true }]);
    expect(await ask({ body: new TextEncoder().encode("not a scene") as Uint8Array<ArrayBuffer> })).toEqual({ status: 400, code: "damaged", signed: true });
  });

  it("counts against its memory as it was sent, which is held while it is unpacked", async () => {
    const job = await prepared(still);
    const side = 128;
    const noise = Float32Array.from({ length: side * side * 3 }, (_, i) => Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1);
    const scans = Array.from({ length: job.mesh.materials.length / 6 }, () => ({ tile: { side, rgb: noise }, matrix: [1, 0, 0, 0, 1, 0] as const, average: [0.5, 0.5, 0.5] as const }));
    const packed = joined(packFrames({ ...job, mesh: { ...job.mesh, scans } }));
    const body = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
    // Room for all it unpacks to, and not for what it came as beside that.
    const to = remoteWorker({ secret: SECRET, maxSceneBytes: packed.length + body.length });
    expect(await ask({ to, body })).toEqual({ status: 413, code: "too_large", signed: true });
    expect((await ask({ to: remoteWorker({ secret: SECRET, maxSceneBytes: packed.length + body.length * 3 }), body })).status).toBe(200);
  });

  it("is not listened to for ever when it goes quiet, or when nobody known sent it", async () => {
    const real = setTimeout;
    const waits: (number | undefined)[] = [];
    const timers = jest.spyOn(globalThis, "setTimeout").mockImplementation(((done: () => void, ms?: number) => { waits.push(ms); return real(done, (ms ?? 0) > 29_000 ? 50 : ms); }) as typeof setTimeout);
    try {
      expect(await ask({ endless: true, signed: "a-different-secret-for-tests-98765432" })).toEqual({ status: 401, code: "unauthorized" });
      expect(Math.max(...waits.map((ms) => ms ?? 0))).toBeGreaterThan(29_000);
      // Signed: one that is refused anyway, and one whose scene never ends.
      expect(await ask({ endless: true, part: { part: 4, parts: 4, from: 0 } })).toEqual({ status: 400, code: "part", signed: true });
      expect(await ask({ endless: true })).toEqual({ status: 408, code: "stalled", signed: true });
    } finally {
      timers.mockRestore();
    }
  });

  it("only crosses the public internet encrypted", () => {
    for (const url of ["https://render.example.com", "http://localhost:8080", "http://127.0.0.1:1", "http://[::1]:1", "http://10.1.2.3", "http://172.20.0.2", "http://192.168.1.9", "http://render-worker:8080", "http://worker.render.svc:8080", "http://render.flycast", "http://render.railway.internal", "http://localhost./"]) expect([url, remoteUrlIssue(new URL(url))]).toEqual([url, null]);
    for (const url of ["http://render.example.com", "http://8.8.8.8", "http://172.32.0.1", "http://10.example.com", "http://render.example.com./", "ftp://localhost", "http://[2606:4700::1]"]) expect([url, remoteUrlIssue(new URL(url))]).toEqual([url, expect.stringContaining("https://")]);
  });
});
