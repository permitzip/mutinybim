/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
import {
  createHeldInputLedger,
  MAX_HELD_PER_SESSION,
  RELEASE_REASONS,
  type HeldInput,
  type HeldInputLedger,
} from "../held-input-ledger";
import type { ScreenActionKind } from "../policy-replay";

const shift: HeldInput = { kind: "key", key: "Shift" };
const control: HeldInput = { kind: "key", key: "Control" };
const left: HeldInput = { kind: "button", button: "left" };
const INPUT_KINDS: readonly ScreenActionKind[] = ["click", "scroll", "type", "key"];
const READ_KINDS: readonly ScreenActionKind[] = ["look", "read", "wait"];

const code = (result: { decision: string; code?: string }) => (result.decision === "allow" ? "allow" : result.code);

function holding(session: string, ...inputs: HeldInput[]): HeldInputLedger {
  const ledger = createHeldInputLedger();
  for (const input of inputs) expect(ledger.press(session, input)).toEqual({ decision: "allow" });
  return ledger;
}

describe("held-input ledger (#3506)", () => {
  it("retains every held input if a stop probe fails partway through cleanup", () => {
    const ledger = holding("a", shift, left);
    expect(() => ledger.stopKey((input) => {
      if (input.kind === "key") throw new Error("probe failed");
      return false;
    })).toThrow("probe failed");
    expect(ledger.isPersonInControl()).toBe(true);
    expect(ledger.heldBy("a")).toEqual([shift, left]);
    expect(ledger.stopKey((input) => input.kind === "key")).toEqual([
      { session: "a", reason: "stop", release: [left], skipped: [shift] },
    ]);
    expect(ledger.stopKey()).toEqual([]);
  });

  it("releases exactly what the session holds, last pressed first, for every way a session ends", () => {
    for (const reason of RELEASE_REASONS) {
      const ledger = holding("a", shift, left);
      expect(ledger.releaseAll("a", reason)).toEqual({ session: "a", reason, release: [left, shift], skipped: [] });
      expect(ledger.heldBy("a")).toEqual([]);
      expect(ledger.holder()).toBeUndefined();
    }
  });

  it("stops in the middle of a Shift+click and brings Shift back up", () => {
    const ledger = holding("a", shift);
    expect(ledger.checkDispatch("a", "click")).toEqual({ decision: "allow" });
    expect(ledger.stopKey()).toEqual([{ session: "a", reason: "stop", release: [shift], skipped: [] }]);
    expect(ledger.heldBy("a")).toEqual([]);
  });

  it("refuses another session's input while one session holds a key or button, but lets it look", () => {
    const ledger = holding("a", left);
    for (const kind of INPUT_KINDS) expect(code(ledger.checkDispatch("b", kind))).toBe("input_held");
    for (const kind of READ_KINDS) expect(code(ledger.checkDispatch("b", kind))).toBe("allow");
    expect(code(ledger.press("b", shift))).toBe("input_held");
    expect(ledger.heldBy("b")).toEqual([]);
    expect(ledger.release("a", left)).toEqual({ decision: "allow", send: true });
    expect(code(ledger.checkDispatch("b", "type"))).toBe("allow");
  });

  it("refuses the session's own typing and key chords while it holds a key, but not a click or scroll", () => {
    const ledger = holding("a", control);
    expect(code(ledger.checkDispatch("a", "type"))).toBe("input_held");
    expect(code(ledger.checkDispatch("a", "key"))).toBe("input_held");
    expect(code(ledger.checkDispatch("a", "click"))).toBe("allow");
    expect(code(ledger.checkDispatch("a", "scroll"))).toBe("allow");
    expect(code(ledger.press("a", shift))).toBe("allow");
    ledger.releaseAll("a", "session_end");
    expect(code(ledger.checkDispatch("a", "type"))).toBe("allow");
  });

  it("lets a session type while it only holds a mouse button", () => {
    expect(code(holding("a", left).checkDispatch("a", "type"))).toBe("allow");
  });

  it("makes a double release harmless: the second sends nothing", () => {
    const ledger = holding("a", shift);
    expect(ledger.release("a", shift)).toEqual({ decision: "allow", send: true });
    expect(ledger.release("a", shift)).toEqual({ decision: "allow", send: false });
    expect(ledger.release("a", left)).toEqual({ decision: "allow", send: false });
    expect(ledger.releaseAll("a", "stop").release).toEqual([]);
    expect(ledger.stopKey()).toEqual([]);
  });

  it("never lets one session release another's held input", () => {
    const ledger = holding("a", shift);
    expect(ledger.release("b", shift)).toEqual({ decision: "allow", send: false });
    expect(ledger.releaseAll("b", "stop").release).toEqual([]);
    expect(ledger.heldBy("a")).toEqual([shift]);
  });

  it("skips anything the person is now holding themselves", () => {
    const ledger = holding("a", shift, left);
    const plan = ledger.releaseAll("a", "takeover", (input) => input.kind === "button");
    expect(plan.release).toEqual([shift]);
    expect(plan.skipped).toEqual([left]);
    expect(ledger.heldBy("a")).toEqual([]);
  });

  it("counts a key pressed twice once, so one release frees it", () => {
    const ledger = holding("a", shift, shift);
    expect(ledger.heldBy("a")).toEqual([shift]);
    expect(ledger.release("a", shift)).toEqual({ decision: "allow", send: true });
    expect(ledger.holder()).toBeUndefined();
  });

  it("refuses every action with person_in_control after the stop key, until the person resumes", () => {
    const ledger = holding("a", shift);
    ledger.stopKey();
    expect(ledger.isPersonInControl()).toBe(true);
    for (const session of ["a", "b"]) {
      for (const kind of [...INPUT_KINDS, ...READ_KINDS]) {
        expect(code(ledger.checkDispatch(session, kind))).toBe("person_in_control");
      }
      expect(code(ledger.press(session, left))).toBe("person_in_control");
    }
    expect(ledger.holder()).toBeUndefined();
    ledger.resume();
    expect(ledger.isPersonInControl()).toBe(false);
    expect(code(ledger.checkDispatch("a", "click"))).toBe("allow");
  });

  it("refuses anything that is not exactly a key or a mouse button, and records nothing", () => {
    const ledger = createHeldInputLedger();
    const bad: unknown[] = [
      null,
      undefined,
      "Shift",
      { kind: "key" },
      { kind: "key", key: "" },
      { kind: "key", key: "x".repeat(33) },
      { kind: "button", button: "back" },
      { kind: "key", key: "Shift", text: "a" },
      { kind: "touch" },
    ];
    for (const input of bad) {
      expect(code(ledger.press("a", input))).toBe("invalid_input");
      expect(code(ledger.release("a", input))).toBe("invalid_input");
    }
    expect(ledger.holder()).toBeUndefined();
  });

  it("caps how much one session can hold", () => {
    const ledger = createHeldInputLedger();
    for (let i = 0; i < MAX_HELD_PER_SESSION; i += 1) {
      expect(code(ledger.press("a", { kind: "key", key: `F${i + 1}` }))).toBe("allow");
    }
    expect(code(ledger.press("a", { kind: "key", key: "F9" }))).toBe("hold_limit");
    expect(code(ledger.press("a", { kind: "key", key: "F1" }))).toBe("allow");
    expect(ledger.releaseAll("a", "limit").release).toHaveLength(MAX_HELD_PER_SESSION);
  });

  it("hands back frozen results so a caller cannot edit what is held", () => {
    const ledger = holding("a", shift);
    const held = ledger.heldBy("a");
    expect(Object.isFrozen(held)).toBe(true);
    const plan = ledger.releaseAll("a", "stop");
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.release)).toBe(true);
  });
});
