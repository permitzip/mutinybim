/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
import { makeDisposition, verdictFor } from "../action-retry-safety";
import { evaluateScreenPolicy, type PolicyDecision, type PolicyManifest, type TargetFacts } from "../policy-replay";
import {
  createViewLedger,
  parseTargetRef,
  viewOfRequest,
  type ViewCheckResult,
  type ViewId,
  type ViewLedger,
} from "../view-ledger";

const code = (result: { decision: string; code?: string }) => (result.decision === "allow" ? "allow" : result.code);
const accept = (): ViewCheckResult<string, never> => ({ pass: true, value: "click" });

function look(ledger: ViewLedger, target = "page:A"): ViewId {
  const made = ledger.look(target);
  if (made.decision !== "allow") throw new Error(made.code);
  return made.view;
}

const BASE_TIME = 1_700_000_000_000;
const manifest: PolicyManifest = {
  sessionId: "sess-3505",
  mode: "interact",
  allowedTargets: ["127.0.0.1:3361"],
  expiresAtMs: BASE_TIME + 60_000,
  idleTimeoutMs: 15_000,
  maxSteps: 10,
  maxActions: 10,
};
const button: TargetFacts = { approvalMarker: "known_outside", protectedField: "known_safe", host: "127.0.0.1:3361", role: "button" };

describe("a view is spent only on send (#3505)", () => {
  it("a refused request leaves the view usable and sends nothing", () => {
    const ledger = createViewLedger();
    const view = look(ledger);
    const checked: string[] = [];
    const typo = ledger.begin(view, (target) => {
      checked.push(target);
      return { pass: false, refusal: "no such verb" };
    });
    expect(typo).toEqual({ decision: "refuse", code: "request_refused", refusal: "no such verb", delivery: "not_delivered" });
    expect(checked).toEqual(["page:A"]);
    expect(ledger.isBusy("page:A")).toBe(false);
    const retry = ledger.begin(view, accept);
    expect(retry.decision === "allow" && retry.ticket).toEqual({ target: "page:A", counter: 1, value: "click" });
  });

  it("passes the screen policy's own refusal through unchanged, and the view stays usable", () => {
    const ledger = createViewLedger();
    const view = look(ledger);
    const policy = (facts: TargetFacts): ViewCheckResult<PolicyDecision, PolicyDecision> => {
      const decision = evaluateScreenPolicy(manifest, { kind: "click" }, facts, BASE_TIME + 1_000);
      return decision.outcome === "allow" ? { pass: true, value: decision } : { pass: false, refusal: decision };
    };
    const onApproval = ledger.begin(view, () => policy({ ...button, approvalMarker: "known_inside" }));
    expect(onApproval).toEqual({
      decision: "refuse",
      code: "request_refused",
      refusal: { outcome: "refuse", reason: "approval_control", ruleId: "safety.approval_marker" },
      delivery: "not_delivered",
    });
    expect(ledger.begin(view, () => policy(button)).decision).toBe("allow");
  });

  it("two requests on one view: the first wins, the second is busy and then stale", () => {
    const ledger = createViewLedger();
    const view = look(ledger);
    const first = ledger.begin(view, accept);
    if (first.decision !== "allow") throw new Error(code(first));
    expect(code(ledger.begin(view, accept))).toBe("target_busy");
    expect(ledger.finish(first.ticket).decision).toBe("allow");
    expect(code(ledger.begin(view, accept))).toBe("view_stale");
  });

  it("does not run the check on a stale, busy or unknown view", () => {
    const ledger = createViewLedger();
    const view = look(ledger);
    let calls = 0;
    const counted = (): ViewCheckResult<string, never> => {
      calls += 1;
      return { pass: true, value: "x" };
    };
    const first = ledger.begin(view, counted);
    expect(calls).toBe(1);
    expect(code(ledger.begin(view, counted))).toBe("target_busy");
    if (first.decision === "allow") ledger.finish(first.ticket);
    expect(code(ledger.begin(view, counted))).toBe("view_stale");
    expect(code(ledger.begin("view_0000000000000000_00000001", counted))).toBe("view_unknown");
    expect(calls).toBe(1);
  });

  it("refuses a send that the check itself started on the same target", () => {
    const ledger = createViewLedger();
    const view = look(ledger);
    let inner: ReturnType<ViewLedger["begin"]> | undefined;
    const outer = ledger.begin(view, () => {
      inner = ledger.begin(view, accept);
      return { pass: true, value: "outer" };
    });
    expect(inner?.decision).toBe("allow");
    expect(code(outer)).toBe("target_busy");
  });

  it("raises the counter before input, so a send that never finished leaves the target busy", () => {
    const ledger = createViewLedger();
    const view = look(ledger);
    const admitted = ledger.begin(view, accept);
    expect(admitted.decision === "allow" && admitted.ticket.counter).toBe(1);
    // The driver crashed mid-send and never called finish: nothing on the target can run or look.
    expect(ledger.isBusy("page:A")).toBe(true);
    expect(code(ledger.begin(view, accept))).toBe("target_busy");
    expect(code(ledger.look("page:A"))).toBe("target_busy");
  });

  it("finish returns the next view, which is current, and can be called once", () => {
    const ledger = createViewLedger();
    const first = ledger.begin(look(ledger), accept);
    if (first.decision !== "allow") throw new Error(code(first));
    const next = ledger.finish(first.ticket);
    if (next.decision !== "allow") throw new Error(next.code);
    expect(code(ledger.finish(first.ticket))).toBe("view_stale");
    const second = ledger.begin(next.view, accept);
    expect(second.decision === "allow" && second.ticket.counter).toBe(2);
  });

  it("keeps targets apart: a send on one page leaves another target's view current", () => {
    const ledger = createViewLedger();
    const a = look(ledger, "page:A");
    const b = look(ledger, "process:41:1700000000");
    expect(ledger.begin(a, accept).decision).toBe("allow");
    expect(ledger.begin(b, accept).decision).toBe("allow");
  });

  it("two looks between sends are both current until one is spent", () => {
    const ledger = createViewLedger();
    const older = look(ledger);
    const newer = look(ledger);
    expect(older).not.toBe(newer);
    const sent = ledger.begin(newer, accept);
    if (sent.decision !== "allow") throw new Error(code(sent));
    ledger.finish(sent.ticket);
    expect(code(ledger.begin(older, accept))).toBe("view_stale");
  });

  it("an old view is expired, not current", () => {
    let now = 0;
    const ledger = createViewLedger({ ttlMs: 1_000, now: () => now });
    const view = look(ledger);
    now = 1_000;
    expect(code(ledger.begin(view, accept))).toBe("view_expired");
  });

  it("refuses a missing or malformed view id, and a look without a target", () => {
    const ledger = createViewLedger();
    for (const bad of [undefined, null, 3, "", "cap_0000000000000000_00000001", "view_x_1", { view: "view" }]) {
      expect(code(ledger.begin(bad, accept))).toBe("view_required");
    }
    expect(code(ledger.look(""))).toBe("bad_target_ref");
    expect(code(ledger.look("x".repeat(257)))).toBe("bad_target_ref");
  });

  it("a finished ticket from another ledger does not end this ledger's send on the same target", () => {
    const a = createViewLedger();
    const b = createViewLedger();
    const fromA = a.begin(look(a), accept);
    if (fromA.decision !== "allow") throw new Error(code(fromA));
    expect(a.finish(fromA.ticket).decision).toBe("allow");
    const running = b.begin(look(b), accept);
    if (running.decision !== "allow") throw new Error(code(running));
    // Same target and counter as B's running send, but B never issued it.
    expect(fromA.ticket).toEqual(running.ticket);
    expect(code(b.finish(fromA.ticket))).toBe("view_stale");
    expect(code(b.finish({ ...running.ticket }))).toBe("view_stale");
    expect(b.isBusy("page:A")).toBe(true);
    expect(code(b.look("page:A"))).toBe("target_busy");
    expect(b.finish(running.ticket).decision).toBe("allow");
  });

  it("does not know ids from another ledger", () => {
    const view = look(createViewLedger());
    expect(code(createViewLedger().begin(view, accept))).toBe("view_unknown");
  });

  it("marks every refusal not delivered, so the host asks for a fresh look on a view problem", () => {
    const ledger = createViewLedger();
    const view = look(ledger);
    const first = ledger.begin(view, accept);
    if (first.decision !== "allow") throw new Error(code(first));
    ledger.finish(first.ticket);
    const stale = ledger.begin(view, accept);
    if (stale.decision !== "refuse" || stale.code === "request_refused") throw new Error("expected a view refusal");
    expect(stale.delivery).toBe("not_delivered");
    const verdict = verdictFor({
      action: { verb: "click", target: { label: "Save" } },
      disposition: makeDisposition(stale.delivery),
      outcome: stale.outcome,
    });
    expect(verdict.verdict).toBe("look_again");
    expect(verdict.recovery).toBeDefined();
  });
});

describe("target refs and the view id rule (#3505)", () => {
  const view = look(createViewLedger());

  it("reads <view id>:<n>", () => {
    expect(parseTargetRef(`${view}:12`)).toEqual({ decision: "allow", ref: { view, index: 12 } });
  });

  it("refuses a bare number or a ref without its view", () => {
    for (const bad of [3, "3", ":3", `${view}`, `${view}:0`, `${view}:-1`, `${view}:1.5`, `${view}:03`, `x${view}:1`, `${view}:1 `, null]) {
      expect(code(parseTargetRef(bad))).toBe("bad_target_ref");
    }
  });

  it("refuses a pixel action without a view id, never running it on raw coordinates", () => {
    expect(code(viewOfRequest({ verb: "click", x: 10, y: 20 }))).toBe("view_required");
    expect(code(viewOfRequest({ verb: "click", x: 10, y: 20, view: "latest" }))).toBe("view_required");
    expect(code(viewOfRequest(null))).toBe("view_required");
    expect(code(viewOfRequest([view]))).toBe("view_required");
    expect(viewOfRequest({ verb: "click", x: 10, y: 20, view })).toEqual({ decision: "allow", view, ref: null });
  });

  it("refuses coordinates beside a target ref unless the view is quoted too", () => {
    expect(code(viewOfRequest({ verb: "click", x: 10, y: 20, target: `${view}:2` }))).toBe("view_required");
    expect(code(viewOfRequest({ verb: "click", x: 10, target: `${view}:2` }))).toBe("view_required");
    expect(code(viewOfRequest({ verb: "click", y: 20, target: `${view}:2` }))).toBe("view_required");
    expect(viewOfRequest({ verb: "click", x: 10, y: 20, view, target: `${view}:2` })).toEqual({ decision: "allow", view, ref: { view, index: 2 } });
  });

  it("takes a ref action's view from its target, and refuses a target from another view", () => {
    expect(viewOfRequest({ verb: "click", target: `${view}:2` })).toEqual({ decision: "allow", view, ref: { view, index: 2 } });
    expect(code(viewOfRequest({ verb: "click", target: 2 }))).toBe("bad_target_ref");
    const other = look(createViewLedger());
    expect(code(viewOfRequest({ verb: "click", view: other, target: `${view}:2` }))).toBe("bad_target_ref");
  });

  it("a malformed request stops rather than asking for a new look", () => {
    const refused = viewOfRequest({ verb: "click", x: 1, y: 1 });
    if (refused.decision !== "refuse") throw new Error("expected a refusal");
    expect(verdictFor({
      action: { verb: "click", target: { label: "Save" } },
      disposition: makeDisposition(refused.delivery),
      outcome: refused.outcome,
    }).verdict).toBe("stop");
  });
});
