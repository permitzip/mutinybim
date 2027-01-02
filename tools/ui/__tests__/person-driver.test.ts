/**
 * @jest-environment node
 *
 * Tests for the read-only person driver (#3530): a person drives the screen loop through the same
 * policy and trace as an agent, and every line of a person's trace is marked as made by a person.
 */

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { sha384Digest } from "@permitzip/bim-authorship";
import { knownEvidence, unknownEvidence, type Evidence } from "../fail-closed-evidence";
import {
  MAX_LISTED_CONTROLS,
  PersonDriverError,
  PersonSession,
  numberedControls,
  parsePersonLine,
  runPersonPrompt,
  terminalSafe,
  type PersonLook,
  type PersonScreen,
} from "../person-driver";
import type { PolicyManifest } from "../policy-replay";
import { TRACE_JSONL_FILENAME, createTraceStoreWriter, readTraceSession, type TraceStoreWriter } from "../trace-store";

const HOST = "127.0.0.1:3361";
const NOW = 1_800_000_000_000;
const TOOLBAR_TREE: unknown = JSON.parse(
  readFileSync(path.resolve(__dirname, "../../../packages/bim-editor/__tests__/fixtures/showcase-main-toolbar.axtree.json"), "utf8"),
);
const SCREENSHOT = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

function manifest(overrides: Partial<PolicyManifest> = {}): PolicyManifest {
  return {
    sessionId: "person-3530",
    mode: "read-only",
    allowedTargets: [HOST],
    expiresAtMs: NOW + 60_000,
    idleTimeoutMs: 60_000,
    maxSteps: 50,
    maxActions: 0,
    ...overrides,
  };
}

function personTrace(options: { screenshotsOptIn?: boolean } = {}): TraceStoreWriter {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "mutiny-person-3530-")), "trace");
  return createTraceStoreWriter({ traceDir: dir, sessionId: "person-3530", actor: "person", ...options });
}

function fakeScreen(options: { host?: Evidence<string>; tree?: unknown; looks?: { count: number } } = {}): PersonScreen {
  let n = 0;
  return {
    pageHost: () => Promise.resolve(options.host ?? knownEvidence(HOST)),
    look: (): Promise<PersonLook> => {
      n += 1;
      if (options.looks) options.looks.count = n;
      return Promise.resolve({ viewToken: `view-${n}`, screenshot: SCREENSHOT, tree: options.tree ?? TOOLBAR_TREE });
    },
  };
}

const traceText = (trace: TraceStoreWriter): string => readFileSync(path.join(trace.traceDir, TRACE_JSONL_FILENAME), "utf8");

describe("PersonSession (#3530)", () => {
  it("looks through the policy, numbers the Showcase toolbar's controls and marks every trace line as a person's", async () => {
    const trace = personTrace();
    const session = new PersonSession(manifest(), trace, fakeScreen(), () => NOW);

    const look = await session.step("look");
    expect(look.ok).toBe(true);
    if (!look.ok || !look.view) throw new Error("expected a view");
    expect(look.view.viewToken).toBe("view-1");
    expect(look.view.screenshotDigest).toBe(sha384Digest(SCREENSHOT));
    expect(look.view.screenshotFile).toBeNull();
    expect(look.view.controls[0]).toEqual({ n: 1, role: "button", name: "Find a tool" });
    expect(look.view.controls.some((c) => c.role === "radio" && c.name === "Box select")).toBe(true);
    expect(look.view.controlsCut).toBeNull();

    const read = await session.step("read");
    expect(read).toMatchObject({ ok: true, action: "read", view: { viewToken: "view-1" } });

    const envelope = readTraceSession(trace.traceDir);
    expect(envelope.header.actor).toBe("person");
    expect(envelope.steps).toHaveLength(2);
    for (const line of envelope.steps) expect(line).toMatchObject({ actor: "person", result: "allowed" });
    expect(envelope.steps[0]).toMatchObject({ action: "look", viewId: "view-1", afterScreenshotDigest: sha384Digest(SCREENSHOT) });
    // Control names are page text: shown to the person, never written to the trace.
    expect(traceText(trace)).not.toContain("Find a tool");
  });

  it("refuses read before any look", async () => {
    const trace = personTrace();
    const session = new PersonSession(manifest(), trace, fakeScreen(), () => NOW);
    expect(await session.step("read")).toMatchObject({ ok: false, action: "read", reason: "evidence_unknown", ruleId: "person.look_first" });
    expect(readTraceSession(trace.traceDir).steps[0]).toMatchObject({ action: "read", result: "refused", refusalCode: "evidence_unknown", actor: "person" });
  });

  it("refuses every input action with the policy's own reason, exactly as for an agent, and traces each refusal", async () => {
    const looks = { count: 0 };
    const trace = personTrace();
    const session = new PersonSession(manifest(), trace, fakeScreen({ looks }), () => NOW);
    await session.step("look");
    for (const action of ["click", "type", "key", "scroll"]) {
      const step = await session.step(action);
      expect(step).toMatchObject({ ok: false, action, reason: "evidence_unknown", ruleId: "safety.approval_marker_evidence" });
    }
    expect(looks.count).toBe(1);
    const refused = readTraceSession(trace.traceDir).steps.slice(1);
    expect(refused.map((line) => ("action" in line ? line.action : null))).toEqual(["click", "type", "key", "scroll"]);
    for (const line of refused) expect(line).toMatchObject({ result: "refused", actor: "person" });
  });

  it("sends a word that is not an action to the policy and never writes what the person typed", async () => {
    const trace = personTrace();
    const session = new PersonSession(manifest(), trace, fakeScreen(), () => NOW);
    expect(await session.step("approve-everything")).toMatchObject({ ok: false, action: "unrecognised", reason: "unknown_action" });
    expect(traceText(trace)).not.toContain("approve-everything");
    expect(readTraceSession(trace.traceDir).steps[0]).toMatchObject({ action: "unrecognised", refusalCode: "unknown_action" });
  });

  it("refuses when the page host is unknown or not on the allowed list, before taking a look", async () => {
    const looks = { count: 0 };
    const unknownHost = new PersonSession(manifest(), personTrace(), fakeScreen({ host: unknownEvidence("origin_unverified"), looks }), () => NOW);
    expect(await unknownHost.step("look")).toMatchObject({ ok: false, reason: "target_unknown" });
    const otherHost = new PersonSession(manifest(), personTrace(), fakeScreen({ host: knownEvidence("evil.example.com"), looks }), () => NOW);
    expect(await otherHost.step("look")).toMatchObject({ ok: false, reason: "target_not_allowed" });
    expect(looks.count).toBe(0);
  });

  it("stops at the manifest's step limit and on expiry, counting refused steps too", async () => {
    const limited = new PersonSession(manifest({ maxSteps: 2 }), personTrace(), fakeScreen(), () => NOW);
    await limited.step("nonsense");
    expect((await limited.step("look")).ok).toBe(true);
    expect(await limited.step("look")).toMatchObject({ ok: false, reason: "step_limit_exceeded" });
    const expired = new PersonSession(manifest(), personTrace(), fakeScreen(), () => NOW + 120_000);
    expect(await expired.step("look")).toMatchObject({ ok: false, reason: "manifest_expired" });
  });

  it("reads the clock after the host check, so a session that expires or goes idle during it is refused", async () => {
    // A host check that takes `delay` ms on the session's clock.
    const slowScreen = (clock: { now: number; delay: number }, looks: { count: number }): PersonScreen => ({
      ...fakeScreen({ looks }),
      pageHost: () => {
        clock.now += clock.delay;
        return Promise.resolve(knownEvidence(HOST));
      },
    });

    const expiring = { now: NOW, delay: 120_000 };
    const expiringLooks = { count: 0 };
    const expired = new PersonSession(manifest(), personTrace(), slowScreen(expiring, expiringLooks), () => expiring.now);
    expect(await expired.step("look")).toMatchObject({ ok: false, reason: "manifest_expired" });
    expect(expiringLooks.count).toBe(0);

    const idling = { now: NOW, delay: 0 };
    const idleLooks = { count: 0 };
    const idle = new PersonSession(manifest({ idleTimeoutMs: 1_000 }), personTrace(), slowScreen(idling, idleLooks), () => idling.now);
    expect((await idle.step("wait")).ok).toBe(true);
    idling.delay = 5_000;
    expect(await idle.step("look")).toMatchObject({ ok: false, reason: "idle_timeout" });
    expect(idleLooks.count).toBe(0);
  });

  it("refuses a look whose tree or token is not what a driver returns", async () => {
    const session = new PersonSession(manifest(), personTrace(), fakeScreen({ tree: { nodes: "not a list" } }), () => NOW);
    expect(await session.step("look")).toMatchObject({ ok: false, reason: "evidence_unknown", ruleId: "person.look_invalid" });
  });

  it("keeps the screenshot only when the trace opted in, and names where", async () => {
    const trace = personTrace({ screenshotsOptIn: true });
    const session = new PersonSession(manifest(), trace, fakeScreen(), () => NOW);
    const look = await session.step("look");
    if (!look.ok || !look.view?.screenshotFile) throw new Error("expected a kept screenshot");
    expect(new Uint8Array(readFileSync(look.view.screenshotFile))).toEqual(SCREENSHOT);
  });

  it("gives a person no more than read-only: an interact or desktop manifest is refused", () => {
    for (const mode of ["interact", "desktop"] as const) {
      expect(() => new PersonSession(manifest({ mode }), personTrace(), fakeScreen())).toThrow(PersonDriverError);
    }
    expect(() => new PersonSession({ mode: "read-only" }, personTrace(), fakeScreen())).toThrow(/valid screen policy manifest/);
  });

  it("writes only to a trace opened for a person", () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "mutiny-person-3530-")), "trace");
    const agentTrace = createTraceStoreWriter({ traceDir: dir, sessionId: "agent" });
    expect(() => new PersonSession(manifest(), agentTrace, fakeScreen())).toThrow(/actor "person"/);
  });
});

describe("the person marker in the trace store (#3530)", () => {
  it("drops an actor field an agent passes, so an agent's steps never carry the marker", () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "mutiny-person-3530-")), "trace");
    const agentTrace = createTraceStoreWriter({ traceDir: dir, sessionId: "agent" });
    expect(agentTrace.actor).toBeUndefined();
    agentTrace.recordStep({ step: 1, action: "look", extra: { actor: "person" } });
    const envelope = readTraceSession(dir);
    expect(envelope.header.actor).toBeUndefined();
    expect(envelope.steps[0]).not.toHaveProperty("actor");
  });

  it("marks suppressed steps and the budget line of a person's trace too", () => {
    const trace = personTrace();
    trace.recordStep({ step: 1, action: "look", privateWindow: true });
    const text = traceText(trace).trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(text[1]).toEqual(expect.objectContaining({ channel: "suppressed", actor: "person" }));
    const small = createTraceStoreWriter({
      traceDir: path.join(mkdtempSync(path.join(tmpdir(), "mutiny-person-3530-")), "trace"),
      sessionId: "p",
      actor: "person",
      budget: { maxEvents: 1 },
    });
    small.recordStep({ step: 1, action: "look" });
    expect(small.recordStep({ step: 2, action: "look" }).budgetExceeded).toMatchObject({ actor: "person" });
  });
});

describe("terminal text and numbered controls (#3530)", () => {
  it("removes escape sequences and other control characters from page text", () => {
    expect(terminalSafe("Save\u001b[2J\u001b]0;pwned\u0007 now\r\nplease")).toBe("Save [2J ]0;pwned now please");
    expect(terminalSafe("x".repeat(200))).toHaveLength(80);
  });

  it("says when a list may be missing controls", () => {
    const many = { nodes: Array.from({ length: MAX_LISTED_CONTROLS + 5 }, (_, i) => ({ nodeId: String(i), role: { value: "button" } })) };
    expect(numberedControls(many).controls).toHaveLength(MAX_LISTED_CONTROLS);
    expect(numberedControls(many).cut).toMatch(/only the first/);
    expect(numberedControls({ nodes: [], truncated: true }).cut).toMatch(/cut short/);
    expect(numberedControls({ nodes: [{ nodeId: "1", ignored: true, role: { value: "button" } }] }).controls).toEqual([]);
  });

  it("reads the first word as the action and keeps help and quit apart", () => {
    expect(parsePersonLine("  look now ")).toEqual({ kind: "action", action: "look", extra: true });
    expect(parsePersonLine("")).toEqual({ kind: "empty" });
    expect(parsePersonLine("?")).toEqual({ kind: "help" });
    expect(parsePersonLine("exit")).toEqual({ kind: "quit" });
  });
});

describe("runPersonPrompt (#3530)", () => {
  it("runs look, read and a refused click over the given streams and ends on quit", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let shown = "";
    output.on("data", (chunk: Buffer) => {
      shown += chunk.toString("utf8");
    });
    const trace = personTrace();
    const session = new PersonSession(manifest(), trace, fakeScreen(), () => NOW);
    input.end("look\nread\nclick 3\nquit\nlook\n");
    await expect(runPersonPrompt(session, { input, output })).resolves.toBe("quit");
    expect(shown).toContain("look: view-1");
    expect(shown).toMatch(/1 button\s+Find a tool/);
    expect(shown).toContain("refused: evidence_unknown");
    expect(shown).toContain("actions take no arguments");
    expect(readTraceSession(trace.traceDir).steps).toHaveLength(3);
  });

  it("runs none of the lines typed ahead once the prompt is aborted", async () => {
    const looks = { count: 0 };
    const controller = new AbortController();
    const screen = fakeScreen({ looks });
    const trace = personTrace();
    // The first look aborts the prompt while it is still running, with more lines already buffered.
    const aborting: PersonScreen = {
      ...screen,
      look: () => {
        controller.abort();
        return screen.look();
      },
    };
    const session = new PersonSession(manifest(), trace, aborting, () => NOW);
    const input = new PassThrough();
    input.end("look\nread\nlook\n");
    await expect(runPersonPrompt(session, { input, output: new PassThrough(), signal: controller.signal })).resolves.toBe("ended");
    expect(looks.count).toBe(1);
    expect(readTraceSession(trace.traceDir).steps).toHaveLength(1);
  });

  it("ends the session when the trace stops recording", async () => {
    const trace = createTraceStoreWriter({
      traceDir: path.join(mkdtempSync(path.join(tmpdir(), "mutiny-person-3530-")), "trace"),
      sessionId: "p",
      actor: "person",
      budget: { maxEvents: 1 },
    });
    const session = new PersonSession(manifest(), trace, fakeScreen(), () => NOW);
    const input = new PassThrough();
    input.end("look\nlook\nlook\n");
    await expect(runPersonPrompt(session, { input, output: new PassThrough() })).resolves.toBe("trace_stopped");
    expect(session.traceStopped).toBe(true);
  });
});
