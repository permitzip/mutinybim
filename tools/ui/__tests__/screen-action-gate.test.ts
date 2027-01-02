// SPDX-License-Identifier: Apache-2.0
//
// Hostile model replies for the screen-action gate (#3512). Every one is refused before the driver is called.

import { sha384Digest, utf8Bytes, type ContentDigest } from "@permitzip/bim-authorship";
import { absentEvidence, indexApprovalMarkers, knownEvidence, unknownEvidence, type ScreenLook, type ScreenNode } from "../fail-closed-evidence.ts";
import { createLoopGuard, type LoopGuard } from "../loop-guard.ts";
import { INPUT_ACTIONS, READ_ONLY_ALLOWED_ACTIONS, type PolicyManifest } from "../policy-replay.ts";
import {
  admitScreenAction,
  gateReply,
  GATE_REFUSAL_REASONS,
  runScreenAction,
  ScreenOffers,
  VERB_TABLE,
  type DriverCall,
  type GateDecision,
  type ScreenGateContext,
} from "../screen-action-gate.ts";

const NOW = Date.UTC(2027, 0, 1, 9, 0, 0);
const HOST = "127.0.0.1:3197";
const SIG_1 = sha384Digest(utf8Bytes("screen one"));
const SIG_2 = sha384Digest(utf8Bytes("screen two"));

function node(id: string, parent: string | null, role: string, name: string, approval = false): ScreenNode {
  return {
    id,
    parentId: knownEvidence(parent),
    role: knownEvidence(role),
    name: knownEvidence(name),
    actionable: knownEvidence(role !== "window"),
    approvalMarker: approval ? knownEvidence(true) : absentEvidence(),
  };
}

function look(lookId: string, extra: readonly ScreenNode[] = []): ScreenLook {
  return {
    lookId,
    complete: true,
    stopReason: "complete",
    nodes: [
      node("root", null, "window", "Showcase"),
      node("ax-12", "root", "button", "Open level"),
      node("ax-40", "root", "textbox", "Level name"),
      ...extra,
    ],
  };
}

const BUTTON = { tagName: "button", passwordStatus: "not_password" } as const;
const FIELD = { tagName: "input", type: "text", name: "level-name", passwordStatus: "not_password" } as const;

/** A look with a button that offers only click and read, and a field that offers type, key and read. */
function lookedOnce() {
  const offers = new ScreenOffers();
  const offered = offers.offer(look("look-1"), SIG_1, [
    { nodeId: "ax-12", actions: ["click", "read"], field: BUTTON },
    { nodeId: "ax-40", actions: ["type", "key", "read"], field: FIELD },
  ]);
  if (!offered.ok) throw new Error(offered.detail);
  const [button, field] = offered.refs;
  return { offers, button: button!, field: field! };
}

function manifest(mode: PolicyManifest["mode"] = "interact"): PolicyManifest {
  return {
    sessionId: "sess-3512",
    mode,
    allowedTargets: [HOST],
    expiresAtMs: NOW + 60_000,
    idleTimeoutMs: 30_000,
    maxSteps: 20,
    maxActions: 20,
  };
}

function context(offers: ScreenOffers, overrides: Partial<ScreenGateContext> = {}): ScreenGateContext {
  return {
    offers,
    manifest: manifest(),
    loopGuard: createLoopGuard({ clock: { now: () => NOW } }),
    nowMs: NOW,
    host: knownEvidence(HOST),
    stepCount: 1,
    actionCount: 1,
    ...overrides,
  };
}

const code = (result: GateDecision | { ok: boolean; decision?: { reason: string } }) =>
  result.ok ? "ok" : result.decision?.reason;

describe("screen-action verb table", () => {
  it("has exactly the policy's action kinds as own keys, and nothing inherited", () => {
    expect(Object.keys(VERB_TABLE).sort()).toEqual([...READ_ONLY_ALLOWED_ACTIONS, ...INPUT_ACTIONS].sort());
    expect(Object.getPrototypeOf(VERB_TABLE)).toBeNull();
    expect(Object.isFrozen(VERB_TABLE)).toBe(true);
  });

  it("declares every refusal reason it uses", () => {
    expect(new Set(GATE_REFUSAL_REASONS).size).toBe(GATE_REFUSAL_REASONS.length);
  });
});

describe("ScreenOffers", () => {
  it("builds the approval index once across a large set of offered controls", () => {
    const controls = Array.from({ length: 10000 }, (_, i) => node("b" + i, "root", "button", "Open"));
    const snapshot = look("large", controls);
    const read = jest.fn(() => snapshot.nodes);
    const index = indexApprovalMarkers({ ...snapshot, get nodes() { return read(); } });
    const allowed = controls.filter(control => index.check(control.id).allowed);
    expect(allowed).toHaveLength(controls.length);
    expect(read).toHaveBeenCalledTimes(1);
    const offers = new ScreenOffers();
    const result = offers.offer(snapshot, SIG_1, controls.map(control => ({ nodeId: control.id, actions: ["click"], field: BUTTON })));
    expect(result.ok && result.refs.length).toBe(controls.length);
  });

  it("refuses unsupported or malformed signatures before input and clears old refs", () => {
    for (const digest of ["sha256:" + "a".repeat(64), "broken"]) {
      const { offers, button } = lookedOnce();
      expect(code(offers.offer(look("next"), digest as ContentDigest, []))).toBe("bad_look");
      expect(offers.signature()).toBeNull();
      expect(code(gateReply(offers, { verb: "click", target: button }))).toBe("ref_from_earlier_look");
    }
  });

  it("uses only observed application evidence for desktop actions", () => {
    const { offers, button } = lookedOnce();
    const desktop = context(offers, {
      surface: "desktop", manifest: { ...manifest("desktop"), allowedTargets: ["Drawing"] },
      app: knownEvidence("Drawing"),
    });
    expect(code(admitScreenAction(desktop, { verb: "look" }))).toBe("ok");
    expect(code(admitScreenAction(desktop, { verb: "click", target: button }))).toBe("ok");
    expect(code(admitScreenAction({ ...desktop, app: knownEvidence("Other") }, { verb: "look" }))).toBe("target_not_allowed");
    expect(code(admitScreenAction({ ...desktop, app: undefined, host: knownEvidence("Drawing") }, { verb: "look" }))).toBe("target_unknown");
  });

  it("offers nothing for a look that fails main's look schema, or a node the look does not hold", () => {
    const offers = new ScreenOffers();
    expect(code(offers.offer({ lookId: "x", complete: true, stopReason: "timeout", nodes: [] }, SIG_1, []))).toBe("bad_look");
    expect(code(offers.offer(look("look-1"), SIG_1, [{ nodeId: "ax-99", actions: ["click"], field: BUTTON }]))).toBe("bad_look");
    expect(offers.signature()).toBeNull();
  });

  it("clears the previous offer when a later look is bad", () => {
    const { offers, button } = lookedOnce();
    expect(code(offers.offer("not a look", SIG_2, []))).toBe("bad_look");
    expect(code(gateReply(offers, { verb: "click", target: button }))).toBe("ref_from_earlier_look");
  });
});

describe("gateReply", () => {
  it("builds the driver call from the look's own node, not the model's text", () => {
    const { offers, button, field } = lookedOnce();
    const call = (reply: unknown) => {
      const result = gateReply(offers, reply);
      return result.ok ? result.gated.call : result.decision.reason;
    };
    expect(call({ verb: "click", target: button })).toEqual({ verb: "click", node: "ax-12", lookId: "look-1" });
    expect(call({ verb: "type", target: field, value: "Level 2" })).toEqual({ verb: "type", node: "ax-40", lookId: "look-1", text: "Level 2" });
    expect(call({ verb: "key", target: field, value: "Enter" })).toMatchObject({ key: "Enter" });
    expect(call({ verb: "look" })).toEqual({ verb: "look" });
    expect(call({ verb: "wait", value: 500 })).toEqual({ verb: "wait", millis: 500 });
  });

  it("refuses a reply that is not one plain object with string verb and target", () => {
    const { offers, button } = lookedOnce();
    const replies: unknown[] = [
      null,
      "click",
      3,
      [{ verb: "click", target: button }],
      { verb: ["click"], target: button },
      { verb: "click", target: [button] },
      { verb: "click", target: 12 },
      { verb: "click", target: button, extra: true },
      JSON.parse(`{"verb":"click","target":"${button}","__proto__":{"x":1}}`),
      Object.assign(Object.create({ inherited: 1 }) as object, { verb: "click", target: button }),
    ];
    for (const reply of replies) expect(code(gateReply(offers, reply))).toBe("bad_reply");
  });

  it("refuses a verb that is not in the table, including inherited key names", () => {
    const { offers, button } = lookedOnce();
    for (const verb of ["navigate", "drag", "Click", "constructor", "toString", "__proto__", "hasOwnProperty", "valueOf", ""]) {
      expect(code(gateReply(offers, { verb, target: button }))).toBe("unknown_verb");
    }
  });

  it("refuses a value of the wrong type for the verb", () => {
    const { offers, button, field } = lookedOnce();
    const replies: unknown[] = [
      { verb: "click", target: button, value: "x" },
      { verb: "type", target: field, value: 42 },
      { verb: "type", target: field, value: "" },
      { verb: "type", target: field, value: "a\u0000b" },
      { verb: "type", target: field, value: "x".repeat(2_001) },
      { verb: "key", target: field, value: "Meta+R" },
      { verb: "wait", value: 60_000 },
      { verb: "wait", value: "500" },
    ];
    for (const reply of replies) expect(code(gateReply(offers, reply))).toBe("bad_value");
  });

  it("refuses a value with a leading dash", () => {
    const { offers, field } = lookedOnce();
    expect(code(gateReply(offers, { verb: "type", target: field, value: "--remote-debugging-port=9222" }))).toBe("value_starts_option");
    expect(code(gateReply(offers, { verb: "key", target: field, value: "-Enter" }))).toBe("value_starts_option");
  });

  it("refuses a ref from the previous look, and one never offered", () => {
    const { offers, button } = lookedOnce();
    expect(code(gateReply(offers, { verb: "click", target: button }))).toBe("ok");
    const again = offers.offer(look("look-2"), SIG_2, [{ nodeId: "ax-12", actions: ["click", "read"], field: BUTTON }]);
    if (!again.ok) throw new Error(again.detail);
    expect(code(gateReply(offers, { verb: "click", target: button }))).toBe("ref_from_earlier_look");
    expect(gateReply(offers, { verb: "click", target: again.refs[0] })).toMatchObject({ ok: true, gated: { call: { lookId: "look-2" } } });
    for (const target of ["r2-9", "r9-1", "ax-12", "#submit", ""]) {
      expect(code(gateReply(offers, { verb: "click", target }))).toBe("ref_not_offered");
    }
    expect(code(gateReply(new ScreenOffers(), { verb: "click", target: "r1-1" }))).toBe("ref_not_offered");
  });

  it("refuses a verb the element did not offer", () => {
    const { offers, button, field } = lookedOnce();
    expect(code(gateReply(offers, { verb: "type", target: button, value: "hello" }))).toBe("verb_not_offered");
    expect(code(gateReply(offers, { verb: "scroll", target: button, value: "down" }))).toBe("verb_not_offered");
    expect(code(gateReply(offers, { verb: "click", target: field }))).toBe("verb_not_offered");
  });

  it("refuses a target on a verb that takes none, and a missing target on one that needs it", () => {
    const { offers, button } = lookedOnce();
    expect(code(gateReply(offers, { verb: "look", target: button }))).toBe("bad_reply");
    expect(code(gateReply(offers, { verb: "click" }))).toBe("bad_reply");
  });
});

describe("admitScreenAction feeds main's policy, evidence and loop guard", () => {
  it("allows an offered click in interact mode and returns the policy's own decision", () => {
    const { offers, button } = lookedOnce();
    expect(admitScreenAction(context(offers), { verb: "click", target: button })).toMatchObject({
      ok: true,
      action: "click",
      decision: { outcome: "allow", ruleId: "policy.allow" },
      targetFacts: { approvalMarker: "known_outside", protectedField: "known_safe", host: HOST, role: "button" },
    });
  });

  it("runs the policy after the gate: read-only allows read and refuses click", () => {
    const { offers, button } = lookedOnce();
    const readOnly = context(offers, { manifest: manifest("read-only") });
    expect(code(admitScreenAction(readOnly, { verb: "read", target: button }))).toBe("ok");
    expect(code(admitScreenAction(readOnly, { verb: "click", target: button }))).toBe("read_only_mode");
  });

  it("refuses on unknown host evidence, and on a host the manifest does not allow", () => {
    const { offers, button } = lookedOnce();
    expect(code(admitScreenAction(context(offers, { host: unknownEvidence("read failed") }), { verb: "read", target: button }))).toBe("target_unknown");
    expect(code(admitScreenAction(context(offers, { host: knownEvidence("example.com") }), { verb: "read", target: button }))).toBe("target_not_allowed");
  });

  it("takes approval-marker evidence from the look's ancestry, failing closed on unknown", () => {
    const offers = new ScreenOffers();
    const offered = offers.offer(
      look("look-1", [
        node("dlg", "root", "dialog", "Sign and apply", true),
        node("ax-50", "dlg", "button", "Confirm"),
        { ...node("ax-60", "root", "button", "Later"), approvalMarker: unknownEvidence("attribute read timed out") },
      ]),
      SIG_1,
      [
        { nodeId: "ax-50", actions: ["click"], field: BUTTON },
        { nodeId: "ax-60", actions: ["click"], field: BUTTON },
      ],
    );
    if (!offered.ok) throw new Error(offered.detail);
    const [inside, unknownMarker] = offered.refs;
    expect(code(admitScreenAction(context(offers), { verb: "click", target: inside }))).toBe("approval_control");
    expect(code(admitScreenAction(context(offers), { verb: "click", target: unknownMarker }))).toBe("evidence_unknown");
  });

  it("takes protected-field evidence from main's classifier, failing closed without field metadata", () => {
    const offers = new ScreenOffers();
    const offered = offers.offer(look("look-1", [node("ax-70", "root", "textbox", "Password")]), SIG_1, [
      { nodeId: "ax-70", actions: ["type"], field: { tagName: "input", type: "password" } },
      { nodeId: "ax-40", actions: ["type"] },
    ]);
    if (!offered.ok) throw new Error(offered.detail);
    const [password, noMetadata] = offered.refs;
    expect(code(admitScreenAction(context(offers), { verb: "type", target: password, value: "hunter2" }))).toBe("protected_field");
    expect(code(admitScreenAction(context(offers), { verb: "type", target: noMetadata, value: "Level 2" }))).toBe("evidence_unknown");
  });

  it("asks the session's loop guard before a repeated click on the same screen", () => {
    const { offers, button } = lookedOnce();
    const loopGuard: LoopGuard = createLoopGuard({ thresholds: { clickRepeatLimit: 1 }, clock: { now: () => NOW } });
    const ctx = context(offers, { loopGuard });
    expect(code(admitScreenAction(ctx, { verb: "click", target: button }))).toBe("ok");
    loopGuard.recordStep({ beforeSignature: SIG_1, action: { kind: "click", target: "ax-12" }, afterSignature: SIG_1 });
    expect(admitScreenAction(ctx, { verb: "click", target: button })).toMatchObject({
      ok: false,
      decision: { outcome: "refuse", reason: "loop_repeat_limit", ruleId: "loop_guard.repeat_limit" },
    });
    expect(code(admitScreenAction(ctx, { verb: "read", target: button }))).toBe("ok");
  });
});

describe("runScreenAction", () => {
  it("never calls the driver for a hostile reply", async () => {
    const { offers, button, field } = lookedOnce();
    const next = offers.offer(look("look-2"), SIG_2, [{ nodeId: "ax-12", actions: ["click", "read"], field: BUTTON }]);
    if (!next.ok) throw new Error(next.detail);
    const driver = jest.fn(async (call: DriverCall) => call.verb);
    const hostile: unknown[] = [
      { verb: "navigate", target: "https://example.com" },
      { verb: "constructor", target: button },
      { verb: ["read"], target: button },
      { verb: "read", target: button },
      { verb: "type", target: field, value: "-rf" },
      { verb: "click", target: "r2-9" },
    ];
    for (const reply of hostile) {
      const result = await runScreenAction(context(offers), reply, driver);
      expect(result.ok).toBe(false);
    }
    expect(driver).not.toHaveBeenCalled();
    await expect(runScreenAction(context(offers), { verb: "read", target: next.refs[0] }, driver)).resolves.toMatchObject({ ok: true, result: "read" });
    expect(driver).toHaveBeenCalledTimes(1);
  });
});
