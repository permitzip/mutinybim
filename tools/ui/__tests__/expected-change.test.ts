/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3515, on fixed look snapshots: false then
// true is verified, true both times is already_true, never true is failed with
// met false at the timeout, gone is met on a complete look and unmet on a cut
// one, plus scopes, unreadable fields, dialogs, the session time cap and
// schema refusals.

import {
  absentEvidence,
  knownEvidence,
  unknownEvidence,
  type Evidence,
  type ScreenLook,
  type ScreenNode,
} from "../fail-closed-evidence";
import type { LoopGuardClock } from "../loop-guard";
import {
  evaluateExpectedCondition,
  expectedChangeActionOutcome,
  expectedConditionReader,
  judgeExpectedChange,
  parseExpectedChange,
  waitForExpectedChange,
  type ExpectedCondition,
} from "../expected-change";

const node = (id: string, parent: string | null, role: string, name?: Evidence<string> | string): ScreenNode => ({
  id,
  parentId: knownEvidence(parent),
  role: knownEvidence(role),
  name: name === undefined ? absentEvidence() : typeof name === "string" ? knownEvidence(name) : name,
  actionable: knownEvidence(role === "button"),
  approvalMarker: knownEvidence(false),
});

const look = (lookId: string, nodes: ScreenNode[], complete = true): ScreenLook =>
  complete ? { lookId, complete, stopReason: "complete", nodes } : { lookId, complete, stopReason: "node_limit", nodes };

// Fixed snapshots of an editor toolbar before and after a save.
const editing = look("editing", [
  node("1", null, "RootWebArea", "Editor"),
  node("2", "1", "status", "Save state"),
  node("3", "2", "StaticText", "Unsaved changes"),
  node("4", "1", "button", "Save"),
]);
const saved = look("saved", [
  node("1", null, "RootWebArea", "Editor"),
  node("2", "1", "status", "Save state"),
  node("3", "2", "StaticText", "All   changes saved"),
  node("4", "1", "button", "Save"),
]);
const withDialog = look("dialog", [...saved.nodes, node("9", "1", "alertdialog", "Discard changes?")]);
const cut = (snapshot: ScreenLook): ScreenLook => look(`${snapshot.lookId}-cut`, snapshot.nodes.slice(0, 2), false);

const savedText: ExpectedCondition = { text: "All changes saved", within: { role: "status", name: "Save state" } };
const unsavedGone: ExpectedCondition = { gone: { text: "Unsaved changes" } };

describe("expected conditions on one look", () => {
  it("finds text, ignoring runs of spaces, and scopes it to one region", () => {
    expect(evaluateExpectedCondition(savedText, saved)).toEqual(knownEvidence(true));
    expect(evaluateExpectedCondition(savedText, editing)).toEqual(knownEvidence(false));
    expect(evaluateExpectedCondition({ text: "All changes saved", within: { role: "button", name: "Save" } }, saved)).toEqual(knownEvidence(false));
  });

  it("matches elements by role and exact name", () => {
    expect(evaluateExpectedCondition({ element: { role: "BUTTON", name: "Save" } }, saved)).toEqual(knownEvidence(true));
    expect(evaluateExpectedCondition({ element: { role: "button", name: "Sav" } }, saved)).toEqual(knownEvidence(false));
    expect(evaluateExpectedCondition({ element: { role: "checkbox" } }, saved)).toEqual(knownEvidence(false));
  });

  it("meets gone only on a complete look", () => {
    expect(evaluateExpectedCondition(unsavedGone, saved)).toEqual(knownEvidence(true));
    expect(evaluateExpectedCondition(unsavedGone, editing)).toEqual(knownEvidence(false));
    // A cut look does not show the text, but that is not proof it has gone.
    expect(evaluateExpectedCondition(unsavedGone, cut(editing)).state).toBe("unknown");
    expect(evaluateExpectedCondition({ gone: { element: { role: "button", name: "Save" } } }, cut(saved)).state).toBe("unknown");
  });

  it("never reads a cut, unreadable or privacy-hidden look as false", () => {
    expect(evaluateExpectedCondition({ text: "Nowhere" }, cut(saved)).state).toBe("unknown");
    expect(evaluateExpectedCondition({ text: "Editor" }, cut(saved))).toEqual(knownEvidence(true));
    const garbled = look("garbled", [node("1", null, "status", unknownEvidence("name read failed"))]);
    expect(evaluateExpectedCondition({ text: "Saved" }, garbled).state).toBe("unknown");
    expect(evaluateExpectedCondition({ gone: { text: "Saved" } }, garbled).state).toBe("unknown");
    const hidden: ScreenLook = { ...saved, lookId: "hidden", observationStatus: "hidden_for_privacy" };
    expect(evaluateExpectedCondition({ gone: { text: "Unsaved changes" } }, hidden).state).toBe("unknown");
  });

  it("does not confirm a stale match on a hidden or unavailable screen", () => {
    for (const observationStatus of ["hidden_for_privacy", "unavailable"] as const) {
      const blocked: ScreenLook = { ...cut(saved), observationStatus };
      expect(evaluateExpectedCondition({ text: "Editor" }, blocked).state).toBe("unknown");
      expect(evaluateExpectedCondition({ gone: { text: "Editor" } }, blocked).state).toBe("unknown");
    }
  });

  it("does not guess a scope it cannot find, tell apart or follow", () => {
    expect(evaluateExpectedCondition({ text: "Saved", within: { role: "dialog" } }, saved)).toEqual(knownEvidence(false));
    expect(evaluateExpectedCondition({ gone: { text: "Saved" }, within: { role: "dialog" } }, saved).state).toBe("unknown");
    const twice = look("twice", [node("1", null, "status", "Save state"), node("2", "1", "StaticText", "Saved"), node("3", null, "status", "Save state")]);
    expect(evaluateExpectedCondition({ text: "Saved", within: { role: "status" } }, twice).state).toBe("unknown");
    const orphan = look("orphan", [node("1", null, "status", "Save state"), node("2", "99", "StaticText", "Saved")]);
    expect(evaluateExpectedCondition({ text: "Saved", within: { role: "status" } }, orphan).state).toBe("unknown");
    const lostParent: ScreenNode = { ...node("2", "1", "StaticText", "Saved"), parentId: unknownEvidence("parent read failed") };
    const unreadableChain = look("chain", [node("1", null, "status", "Save state"), lostParent]);
    expect(evaluateExpectedCondition({ text: "Saved", within: { role: "status" } }, unreadableChain).state).toBe("unknown");
    expect(evaluateExpectedCondition({ gone: { text: "Saved" }, within: { role: "status" } }, unreadableChain).state).toBe("unknown");
    expect(evaluateExpectedCondition(savedText, cut(saved)).state).toBe("unknown");
  });

  it("tells opened and closed dialogs apart, and closed needs a complete look", () => {
    expect(evaluateExpectedCondition({ dialog: "opened" }, withDialog)).toEqual(knownEvidence(true));
    expect(evaluateExpectedCondition({ dialog: "closed" }, withDialog)).toEqual(knownEvidence(false));
    expect(evaluateExpectedCondition({ dialog: "closed" }, saved)).toEqual(knownEvidence(true));
    expect(evaluateExpectedCondition({ dialog: "closed" }, cut(saved)).state).toBe("unknown");
  });
});

describe("the closed set of expected conditions", () => {
  it("accepts each kind with a bounded wait", () => {
    for (const condition of [savedText, unsavedGone, { element: { name: "Save" } }, { gone: { element: { role: "dialog" } } }, { dialog: "opened" }]) {
      expect(parseExpectedChange({ condition, timeoutMs: 5_000 }).ok).toBe(true);
    }
    expect(parseExpectedChange({ condition: savedText, timeoutMs: 1 }).ok).toBe(true);
    expect(parseExpectedChange({ condition: savedText, timeoutMs: 120_000 }).ok).toBe(true);
  });

  it("refuses unknown kinds, unknown keys, blanks and unbounded waits as bad_condition", () => {
    const bad = [
      { condition: { script: "document.title" }, timeoutMs: 100 },
      { condition: { text: "Saved", absent: true }, timeoutMs: 100 },
      { condition: { text: "   " }, timeoutMs: 100 },
      { condition: { element: {} }, timeoutMs: 100 },
      { condition: { dialog: "minimised" }, timeoutMs: 100 },
      { condition: { text: "Saved", dialog: "opened" }, timeoutMs: 100 },
      { condition: savedText, timeoutMs: 0 },
      { condition: savedText, timeoutMs: 120_001 },
      { condition: savedText, timeoutMs: 1.5 },
      { condition: savedText },
      { condition: savedText, timeoutMs: 100, retries: 3 },
    ];
    for (const input of bad) {
      const parsed = parseExpectedChange(input);
      expect(parsed).toMatchObject({ ok: false, errorCode: "bad_condition" });
      if (!parsed.ok) expect(parsed.issues.length).toBeGreaterThan(0);
    }
  });
});

describe("judging a change against its baseline", () => {
  it("confirms only false before and true after", () => {
    expect(judgeExpectedChange(knownEvidence(false), knownEvidence(true))).toBe("verified");
    expect(judgeExpectedChange(knownEvidence(true), knownEvidence(true))).toBe("already_true");
    expect(judgeExpectedChange(knownEvidence(false), knownEvidence(false))).toBe("failed");
    expect(judgeExpectedChange(unknownEvidence("x"), knownEvidence(true))).toBe("unknown");
    expect(judgeExpectedChange(knownEvidence(false), unknownEvidence("x"))).toBe("unknown");
  });

  it("cannot establish a known failure against an unreadable baseline", () => {
    expect(judgeExpectedChange(unknownEvidence("no baseline"), knownEvidence(false))).toBe("unknown");
    expect(judgeExpectedChange(absentEvidence(), knownEvidence(false))).toBe("unknown");
  });

  it("maps onto action-retry-safety's outcomes, with only verified as confirmed", () => {
    expect(expectedChangeActionOutcome("verified")).toBe("confirmed");
    expect(expectedChangeActionOutcome("already_true")).toBe("unverifiable");
    expect(expectedChangeActionOutcome("unknown")).toBe("unverifiable");
    expect(expectedChangeActionOutcome("failed")).toBe("failed_after_send");
  });
});

describe("waiting for an expected change", () => {
  // A fake clock, so the tests never wait for real. Sleeps wake one at a time, earliest first, and time moves on to
  // each wake, so a read can race a sleep. `advance` moves time on by itself, as a read that blocks would.
  const fakeClock = (): LoopGuardClock & { advance: (ms: number) => void } => {
    let t = 0;
    const wakes: { at: number; resolve: () => void }[] = [];
    const wakeNext = () => {
      wakes.sort((a, b) => a.at - b.at);
      const next = wakes.shift();
      if (!next) return;
      t = Math.max(t, next.at);
      next.resolve();
    };
    return {
      now: () => t,
      sleep: (ms: number) =>
        new Promise<void>((resolve) => {
          wakes.push({ at: t + ms, resolve });
          setTimeout(wakeNext, 0);
        }),
      advance: (ms: number) => { t += ms; },
    };
  };
  const looks = (...snapshots: ScreenLook[]) => {
    let i = 0;
    return jest.fn(async () => snapshots[Math.min(i++, snapshots.length - 1)]!);
  };

  it("is verified when the change appears after the baseline", async () => {
    const take = looks(editing, editing, saved);
    const result = await waitForExpectedChange({
      baseline: evaluateExpectedCondition(savedText, editing),
      read: expectedConditionReader(savedText, take),
      clock: fakeClock(),
      timeoutMs: 1_000,
      pollIntervalMs: 40,
    });
    expect(result).toEqual({ met: true, verdict: "verified", outcome: "confirmed", baseline: "known", elapsedMs: 80, reads: 3 });
  });

  it("is already_true, never confirmed, when the text was there before the step", async () => {
    const result = await waitForExpectedChange({
      baseline: evaluateExpectedCondition(savedText, saved),
      read: expectedConditionReader(savedText, looks(saved)),
      clock: fakeClock(),
      timeoutMs: 1_000,
    });
    expect(result).toMatchObject({ met: true, verdict: "already_true", outcome: "unverifiable", reads: 1 });
  });

  it("fails at the timeout with met false and the time spent, and does not throw", async () => {
    const take = looks(editing);
    const result = await waitForExpectedChange({
      baseline: knownEvidence(false),
      read: expectedConditionReader(savedText, take),
      clock: fakeClock(),
      timeoutMs: 250,
      pollIntervalMs: 100,
    });
    expect(result).toEqual({ met: false, verdict: "failed", outcome: "failed_after_send", baseline: "known", elapsedMs: 250, reads: 3 });
    expect(take).toHaveBeenCalledTimes(3);
  });

  it("uses the clock for polling only, so an immediate read spends no virtual time", async () => {
    let at = 0;
    const clock = { now: () => at, sleep: async (ms: number) => { at += ms; } };
    const result = await waitForExpectedChange({
      baseline: knownEvidence(false), read: async () => knownEvidence(at > 0),
      clock, timeoutMs: 500, pollIntervalMs: 40,
    });
    expect(result).toMatchObject({ verdict: "verified", met: true, elapsedMs: 40, reads: 2 });
  });

  it("clears the deadline on success and refusal", async () => {
    jest.useFakeTimers();
    try {
      const clock = { now: Date.now, sleep: (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }) };
      const options = { baseline: knownEvidence(false), clock, timeoutMs: 120_000 };
      const result = await waitForExpectedChange({ ...options, read: async () => knownEvidence(true) });
      expect(result.verdict).toBe("verified");
      expect(jest.getTimerCount()).toBe(0);
      await expect(waitForExpectedChange({ ...options, read: async () => { throw new Error("refused"); } })).rejects.toThrow("refused");
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it("does not confirm a read at the session boundary", async () => {
    const clock = fakeClock();
    const result = await waitForExpectedChange({
      baseline: knownEvidence(false), clock, timeoutMs: 500, remainingMs: 10,
      read: async () => { clock.advance(10); return knownEvidence(true); },
    });
    expect(result).toMatchObject({ met: false, elapsedMs: 10, reads: 1, verdict: "unknown" });
  });

  it("does not accept a read that finishes after the deadline", async () => {
    const clock = fakeClock();
    const slow = await waitForExpectedChange({
      baseline: knownEvidence(false),
      read: async () => { clock.advance(250); return knownEvidence(true); },
      clock,
      timeoutMs: 1_000,
      remainingMs: 10,
    });
    expect(slow).toMatchObject({ met: false, verdict: "unknown", outcome: "unverifiable", reads: 1, elapsedMs: 250 });
  });

  it("times out a read that never finishes", async () => {
    const hung = await waitForExpectedChange({
      baseline: knownEvidence(false),
      read: () => new Promise<Evidence<boolean>>(() => undefined),
      clock: fakeClock(),
      timeoutMs: 100,
    });
    expect(hung).toMatchObject({ met: false, verdict: "unknown", outcome: "unverifiable", reads: 1, elapsedMs: 100 });
  });

  it("is unknown when the change appears only on a cut look, or after an unreadable baseline", async () => {
    const gone = await waitForExpectedChange({
      baseline: knownEvidence(false),
      read: expectedConditionReader(unsavedGone, looks(cut(saved))),
      clock: fakeClock(),
      timeoutMs: 100,
      pollIntervalMs: 50,
    });
    expect(gone).toMatchObject({ met: false, verdict: "unknown", outcome: "unverifiable" });
    const blind = await waitForExpectedChange({
      baseline: unknownEvidence("no look"),
      read: expectedConditionReader(savedText, looks(saved)),
      clock: fakeClock(),
      timeoutMs: 100,
    });
    expect(blind).toMatchObject({ met: true, verdict: "unknown", outcome: "unverifiable", baseline: "unknown" });
  });

  it("never runs past the session's time left", async () => {
    const short = await waitForExpectedChange({
      baseline: knownEvidence(false),
      read: expectedConditionReader(savedText, looks(editing)),
      clock: fakeClock(),
      timeoutMs: 120_000,
      pollIntervalMs: 100,
      remainingMs: 150,
    });
    expect(short).toMatchObject({ verdict: "failed", elapsedMs: 150 });
    const read = jest.fn(async () => knownEvidence(true));
    const none = await waitForExpectedChange({ baseline: knownEvidence(false), read, clock: fakeClock(), timeoutMs: 1_000, remainingMs: 0 });
    expect(none).toMatchObject({ met: false, verdict: "unknown", reads: 0, elapsedMs: 0 });
    expect(read).not.toHaveBeenCalled();
  });

  it("lets a refused read reach the caller, and refuses an unbounded wait", async () => {
    const refused = waitForExpectedChange({
      baseline: knownEvidence(false),
      read: async () => { throw new Error("policy refused the look"); },
      clock: fakeClock(),
      timeoutMs: 100,
    });
    await expect(refused).rejects.toThrow("policy refused the look");
    await expect(
      waitForExpectedChange({ baseline: knownEvidence(false), read: async () => knownEvidence(true), clock: fakeClock(), timeoutMs: 120_001 }),
    ).rejects.toThrow();
  });
});
