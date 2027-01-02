/**
 * @jest-environment node
 *
 * Tests for the person driver's command line (#3530): the live screen over the hardened browser driver, and the
 * command line that checks its arguments and manifest file before the browser starts.
 */

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { TrustedOriginVerificationResult } from "../browser-driver-guard";
import type { LaunchHardenedCdpDriverOptions, LaunchedCdpBrowserDriver, ViewSnapshot } from "../cdp-browser-driver";
import {
  parsePersonDriverArgs,
  personScreenFromDriver,
  readPersonManifest,
  runPersonDriverCli,
  type PersonDriverSurface,
} from "../person-driver-cli";
import type { PolicyManifest } from "../policy-replay";
import { TRACE_JSONL_FILENAME } from "../trace-store";

const PAGE = "http://127.0.0.1:3361/m/showcase-demo";
const HOST = "127.0.0.1:3361";
const NOW = 1_800_000_000_000;
const TOOLBAR_TREE: unknown = JSON.parse(
  readFileSync(path.resolve(__dirname, "../../../packages/bim-editor/__tests__/fixtures/showcase-main-toolbar.axtree.json"), "utf8"),
);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 8, 7]);

function manifest(overrides: Partial<PolicyManifest> = {}): PolicyManifest {
  return {
    sessionId: "person-cli-3530",
    mode: "read-only",
    allowedTargets: [HOST],
    expiresAtMs: NOW + 60_000,
    idleTimeoutMs: 60_000,
    maxSteps: 50,
    maxActions: 0,
    ...overrides,
  };
}

const verified = (host = "127.0.0.1", port = 3361): TrustedOriginVerificationResult =>
  ({ ok: true, trusted: true, allowed: true, origin: `http://${host}:${port}`, standardOrigin: `http://${host}:${port}`, host, port, scheme: "http", derivedFrom: "isolated_world_native_getter", spoofDetected: false }) as TrustedOriginVerificationResult;

const spoofed = (): TrustedOriginVerificationResult =>
  ({ ok: false, trusted: false, allowed: false, code: "origin_spoof_detected", spoofDetected: true, endsStep: true, message: "spoof" }) as unknown as TrustedOriginVerificationResult;

interface FakeDriver extends PersonDriverSurface {
  readonly calls: string[];
  origin: () => TrustedOriginVerificationResult;
  staleAfterTree: boolean;
  tree: unknown;
}

function fakeDriver(): FakeDriver {
  let generation = 0;
  let fresh = "";
  const calls: string[] = [];
  const driver: FakeDriver = {
    calls,
    origin: () => verified(),
    staleAfterTree: false,
    tree: TOOLBAR_TREE,
    readTrustedOrigin: () => {
      calls.push("origin");
      return Promise.resolve(driver.origin());
    },
    captureViewSnapshot: (): Promise<ViewSnapshot> => {
      calls.push("snapshot");
      generation += 1;
      fresh = `view-${generation}`;
      return Promise.resolve({ viewToken: fresh, viewGeneration: generation, targetId: "t", url: PAGE, sanitizedUrl: PAGE, origin: `http://${HOST}`, screenshotBase64: PNG.toString("base64"), capturedAt: "2027-01-02T00:00:00.000Z" });
    },
    readAccessibilityTree: () => {
      calls.push("tree");
      if (driver.staleAfterTree) fresh = "";
      return Promise.resolve(driver.tree);
    },
    isViewTokenFresh: (token: string) => token === fresh,
  };
  return driver;
}

function launched(driver: FakeDriver, navigation: { decision: "allow" } | { decision: "refuse"; code: string; message: string } = { decision: "allow" }) {
  const state = { closed: 0, navigated: [] as string[], launchOptions: [] as LaunchHardenedCdpDriverOptions[] };
  const launchDriver = (options: LaunchHardenedCdpDriverOptions): Promise<LaunchedCdpBrowserDriver> => {
    state.launchOptions.push(options);
    const live = {
      ...driver,
      navigate: (url: string) => {
        state.navigated.push(url);
        return Promise.resolve(navigation);
      },
      close: () => {
        state.closed += 1;
        return Promise.resolve();
      },
    };
    return Promise.resolve(live as unknown as LaunchedCdpBrowserDriver);
  };
  return { state, launchDriver };
}

const traceDir = () => path.join(mkdtempSync(path.join(tmpdir(), "mutiny-person-cli-3530-")), "trace");

function collect(): { readonly stream: PassThrough; readonly text: () => string } {
  const stream = new PassThrough();
  let text = "";
  stream.on("data", (chunk: Buffer) => {
    text += chunk.toString("utf8");
  });
  return { stream, text: () => text };
}

describe("personScreenFromDriver (#3530)", () => {
  it("reads the page host as host:port through the trusted-origin check", async () => {
    const driver = fakeDriver();
    await expect(personScreenFromDriver(driver).pageHost()).resolves.toEqual({ state: "known", value: HOST });
    driver.origin = () => verified("[::1]", 3361);
    await expect(personScreenFromDriver(driver).pageHost()).resolves.toEqual({ state: "known", value: "[::1]:3361" });
  });

  it("gives an unknown host when the origin check refuses or fails, so the policy refuses", async () => {
    const driver = fakeDriver();
    driver.origin = spoofed;
    await expect(personScreenFromDriver(driver).pageHost()).resolves.toEqual({ state: "unknown", reason: "origin_spoof_detected" });
    driver.origin = () => {
      throw new Error("transport closed");
    };
    await expect(personScreenFromDriver(driver).pageHost()).resolves.toEqual({ state: "unknown", reason: "origin_read_failed" });
  });

  it("takes a look as the view snapshot's token and bytes plus the tree read after it", async () => {
    const driver = fakeDriver();
    const look = await personScreenFromDriver(driver).look();
    expect(look.viewToken).toBe("view-1");
    expect(Buffer.from(look.screenshot).equals(PNG)).toBe(true);
    expect(look.tree).toBe(TOOLBAR_TREE);
    expect(driver.calls).toEqual(["snapshot", "tree"]);
  });

  it("refuses a look when the page moved on while the tree was read", async () => {
    const driver = fakeDriver();
    driver.staleAfterTree = true;
    await expect(personScreenFromDriver(driver).look()).rejects.toThrow("the page changed");
  });
});

describe("parsePersonDriverArgs and readPersonManifest (#3530)", () => {
  it("reads the URL, manifest, trace folder and options in both forms", () => {
    expect(parsePersonDriverArgs([PAGE, "--manifest", "m.json", "--trace-dir=out", "--keep-screenshots", "--timeout-ms", "5000"])).toEqual({
      ok: true,
      options: { url: PAGE, manifestPath: "m.json", traceDir: "out", keepScreenshots: true, timeoutMs: 5000 },
    });
  });

  it("refuses missing, repeated, unknown and out-of-range arguments", () => {
    const message = (args: string[]) => {
      const parsed = parsePersonDriverArgs(args);
      return !parsed.ok && !parsed.help ? parsed.message : "ok";
    };
    expect(message(["--manifest", "m.json", "--trace-dir", "out"])).toMatch(/missing the loopback page URL/);
    expect(message([PAGE, "--trace-dir", "out"])).toMatch(/missing --manifest/);
    expect(message([PAGE, "--manifest", "m.json"])).toMatch(/missing --trace-dir/);
    expect(message([PAGE, "--manifest", "a", "--manifest", "b", "--trace-dir", "out"])).toMatch(/given twice/);
    expect(message([PAGE, "--manifest", "--trace-dir", "out"])).toMatch(/--manifest needs a value/);
    expect(message([PAGE, "--manifest", "m", "--trace-dir", "out", "--interact"])).toMatch(/unknown option/);
    expect(message([PAGE, "--manifest", "m", "--trace-dir", "out", "--timeout-ms", "5"])).toMatch(/--timeout-ms/);
    expect(parsePersonDriverArgs(["--help"])).toEqual({ ok: false, help: true });
  });

  it("checks the manifest file once and names it in every message", () => {
    const from = (text: string) => readPersonManifest("session.json", () => text);
    expect(from(JSON.stringify(manifest()))).toEqual({ ok: true, manifest: manifest() });
    expect(from("{ not json")).toEqual({ ok: false, message: "the manifest file session.json is not JSON." });
    const bad = from(JSON.stringify({ ...manifest(), maxSteps: -1, allowedTargets: "all" }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.message).toMatch(/session\.json is not a valid screen policy manifest \(check: .*allowedTargets.*\)/);
    const interact = from(JSON.stringify(manifest({ mode: "interact" })));
    expect(interact).toEqual({ ok: false, message: 'the manifest file session.json is in "interact" mode; the person driver runs only in read-only mode.' });
    expect(
      readPersonManifest("gone.json", () => {
        throw new Error("ENOENT");
      }),
    ).toEqual({ ok: false, message: "cannot read the manifest file gone.json." });
  });
});

describe("runPersonDriverCli (#3530)", () => {
  it("runs a read-only person session on the live page, writes a person's trace and closes the browser", async () => {
    const driver = fakeDriver();
    const { state, launchDriver } = launched(driver);
    const dir = traceDir();
    const input = new PassThrough();
    const out = collect();
    const errors: string[] = [];
    input.end("look\nread\nclick\nquit\n");

    const code = await runPersonDriverCli(
      [PAGE, "--manifest", "session.json", "--trace-dir", dir],
      { input, output: out.stream, stderr: (line) => errors.push(line) },
      { launchDriver, readFile: () => JSON.stringify(manifest()), now: () => NOW },
    );

    expect({ code, errors }).toEqual({ code: 0, errors: [] });
    expect(state.navigated).toEqual([PAGE]);
    expect(state.closed).toBe(1);
    expect(state.launchOptions[0]?.loopbackOnly).toBe(true);
    const text = out.text();
    expect(text).toContain("look: view-1");
    expect(text).toContain("refused: evidence_unknown");
    expect(text).toContain("session ended (quit)");

    const lines = readFileSync(path.join(dir, TRACE_JSONL_FILENAME), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines[0]).toMatchObject({ type: "session_start", sessionId: "person-cli-3530", actor: "person", screenshotsOptIn: false });
    expect(lines.slice(1).map((line) => [line["action"], line["result"], line["actor"]])).toEqual([
      ["look", "allowed", "person"],
      ["read", "allowed", "person"],
      ["click", "refused", "person"],
    ]);
  });

  it("refuses a look, and traces the refusal, when the page's origin is spoofed", async () => {
    const driver = fakeDriver();
    driver.origin = spoofed;
    const { launchDriver } = launched(driver);
    const dir = traceDir();
    const input = new PassThrough();
    const out = collect();
    input.end("look\n");

    const code = await runPersonDriverCli([PAGE, "--manifest", "m.json", "--trace-dir", dir], { input, output: out.stream, stderr: () => {} }, { launchDriver, readFile: () => JSON.stringify(manifest()), now: () => NOW });

    expect(code).toBe(0);
    expect(out.text()).toContain("refused: target_unknown");
    expect(driver.calls).not.toContain("snapshot");
    expect(readFileSync(path.join(dir, TRACE_JSONL_FILENAME), "utf8")).toContain('"refusalCode":"target_unknown"');
  });

  it("checks the URL and the manifest before the browser starts", async () => {
    const { state, launchDriver } = launched(fakeDriver());
    const errors: string[] = [];
    const run = (args: string[], file = JSON.stringify(manifest())) =>
      runPersonDriverCli(args, { input: new PassThrough(), output: collect().stream, stderr: (line) => errors.push(line) }, { launchDriver, readFile: () => file });

    await expect(run(["http://example.com/", "--manifest", "m.json", "--trace-dir", traceDir()])).resolves.toBe(2);
    await expect(run([PAGE, "--manifest", "m.json", "--trace-dir", traceDir()], JSON.stringify(manifest({ mode: "interact" })))).resolves.toBe(2);
    await expect(run([PAGE, "--manifest", "m.json", "--trace-dir", traceDir()], "[]")).resolves.toBe(2);
    await expect(run([PAGE, "--trace-dir", traceDir()])).resolves.toBe(2);
    expect(state.launchOptions).toHaveLength(0);
    expect(errors.join("\n")).toMatch(/not a strict loopback host[\s\S]*"interact" mode[\s\S]*not a valid screen policy manifest[\s\S]*missing --manifest/);
  });

  it("refuses a trace folder inside the repository before the browser starts", async () => {
    const { state, launchDriver } = launched(fakeDriver());
    const errors: string[] = [];
    const code = await runPersonDriverCli(
      [PAGE, "--manifest", "m.json", "--trace-dir", path.resolve(__dirname, "person-trace-must-not-exist")],
      { input: new PassThrough(), output: collect().stream, stderr: (line) => errors.push(line) },
      { launchDriver, readFile: () => JSON.stringify(manifest()) },
    );
    expect(code).toBe(2);
    expect(errors[0]).toMatch(/cannot open the trace folder/);
    expect(state.launchOptions).toHaveLength(0);
  });

  it("closes the browser when the page is refused", async () => {
    const { state, launchDriver } = launched(fakeDriver(), { decision: "refuse", code: "disallowed_origin", message: "no" });
    const errors: string[] = [];
    const code = await runPersonDriverCli(
      [PAGE, "--manifest", "m.json", "--trace-dir", traceDir()],
      { input: new PassThrough(), output: collect().stream, stderr: (line) => errors.push(line) },
      { launchDriver, readFile: () => JSON.stringify(manifest()) },
    );
    expect(code).toBe(1);
    expect(errors[0]).toMatch(/refused the page \(disallowed_origin\)/);
    expect(state.closed).toBe(1);
  });
});
