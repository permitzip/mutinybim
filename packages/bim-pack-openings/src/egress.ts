/**
 * OP-6: egress on an electrified opening. A hardware set can say that its lock is electrified, how it fails when
 * power is lost, and whether it holds the side people leave from. The check walks every state of that one lock
 * (power on or off, lock secured or released) and finds the states in which people can't get out in one motion.
 * No device is named. Release paths that would free a held egress side need roles this add-on doesn't model yet.
 */
import type { HardwareSetEntry } from "./hardware-sets";

export interface LockState {
  readonly power: "on" | "off";
  readonly command: "secured" | "released";
}

/** Every state of one electrified lock. */
export const LOCK_STATES: readonly LockState[] = [
  { power: "on", command: "released" },
  { power: "on", command: "secured" },
  { power: "off", command: "released" },
  { power: "off", command: "secured" },
];

type LockFields = Pick<HardwareSetEntry, "electrifiedLock" | "egressSide">;
type Lock = NonNullable<HardwareSetEntry["electrifiedLock"]>;

/** Powered, the lock does what it's told; unpowered, it fails safe (unlocked) or secure (locked). */
export function isLocked(lock: Lock, s: LockState): boolean {
  if (lock === "none") return false;
  return s.power === "on" ? s.command === "secured" : lock === "fail_secure";
}

/** The states in which the set's lock holds the egress side; empty when people can always leave in one motion. */
export function blockedStates(entry: LockFields): readonly LockState[] {
  const lock = entry.electrifiedLock ?? "none";
  if (lock === "none" || entry.egressSide !== "held_when_locked") return [];
  return LOCK_STATES.filter((s) => isLocked(lock, s));
}

/** When egress is blocked, in words. Any lock that holds the egress side blocks it while powered and secured. */
export function whenBlocked(states: readonly LockState[]): string {
  return states.some((s) => s.power === "off") ? "while secured or unpowered" : "while powered and secured";
}

/** Batch 12: the operations a set's passive hardware takes to open the egress side. */
export interface PassiveOperations {
  readonly count: number;
  readonly latch: boolean;
  /** The labels of the restraints released by an operation of their own, in the set's order. */
  readonly separate: readonly string[];
}

/**
 * Batch 12: the latch is one operation when the set has latching; each restraint released separately adds one, and a
 * restraint released with the latch adds none. Power doesn't change it: these are passive.
 */
export function passiveOperations(entry: Pick<HardwareSetEntry, "latching" | "egressRestraints">): PassiveOperations {
  const latch = entry.latching !== "none";
  const separate = (entry.egressRestraints ?? []).filter((r) => r.release === "separate").map((r) => r.label);
  return { count: (latch ? 1 : 0) + separate.length, latch, separate };
}

/** Batch 13: which way a lock that isn't electrified blocks one-motion egress, and the outcome in words. */
export interface MechanicalBlock {
  readonly kind: "several_operations" | "key_tool_or_knowledge";
  readonly words: string;
}

/**
 * Batch 7: a lock that isn't electrified doesn't respond to power, so it blocks one-motion egress whenever it's
 * locked, with or without power, unless one operation opens its egress side. The outcome; null when none.
 */
export function mechanicalBlock(entry: Pick<HardwareSetEntry, "mechanicalLock">): MechanicalBlock | null {
  if (entry.mechanicalLock === "key_tool_or_knowledge") return { kind: "key_tool_or_knowledge", words: "can't be exited without a key, a tool or special knowledge" };
  if (entry.mechanicalLock === "several_operations") return { kind: "several_operations", words: "takes more than one operation to exit" };
  return null;
}
