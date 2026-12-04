/** @jest-environment node */
// Batch 17: tests that kill the egress-family mutants that survived the mutation sweep (VERIFICATION.md, Batch 17).
import { blockedStates, isLocked, LOCK_STATES } from "../src";

describe("isLocked: a set with no electrified lock is never locked by it", () => {
  it.each(LOCK_STATES.map((s) => [s.power, s.command, s] as const))("power %s, %s", (_p, _c, s) => {
    expect(isLocked("none", s)).toBe(false);
  });

  it("fail-secure stays locked unpowered; fail-safe doesn't; powered, both do as told", () => {
    expect(LOCK_STATES.map((s) => isLocked("fail_secure", s))).toEqual([false, true, true, true]);
    expect(LOCK_STATES.map((s) => isLocked("fail_safe", s))).toEqual([false, true, false, false]);
  });
});

describe("blockedStates: only a lock that holds the egress side blocks it", () => {
  it("a fail-secure lock whose egress side is free blocks nothing", () => {
    expect(blockedStates({ electrifiedLock: "fail_secure", egressSide: "free" })).toEqual([]);
  });
  it("no electrified lock blocks nothing, even with the egress side said held", () => {
    expect(blockedStates({ egressSide: "held_when_locked" })).toEqual([]);
  });
  it("a fail-secure lock that holds the egress side blocks in three states", () => {
    expect(blockedStates({ electrifiedLock: "fail_secure", egressSide: "held_when_locked" })).toHaveLength(3);
  });
});
