/**
 * OP-6: the egress rules for an electrified lock. One claim each: an exit door's electrified lock holds the side people
 * leave from, so in some modelled state of that lock they can't get out in one motion. The finding names the states.
 * A door with no readable hardware set is hardware_set_missing's claim, and a door that isn't an exit door isn't
 * checked.
 *
 * Batch 10 (the trade's ruling, carried out as a rule of its own): a fail-safe lock is a warning until release paths
 * are modelled, since a release may free it; a fail-secure lock stays an error. Two rule ids, not one rule with two
 * severities, because a finding's id is its rule and its doors: an acceptance of the warning must never hide the error
 * when the set changes to fail-secure. Exactly one of the two can fire on a door.
 */
import type { RuleContext, RuleDef } from "@permitzip/bim-pack/runtime";
import type { BimElement } from "@permitzip/bim-kernel";
import { doorName, doorOf, resolveSet, withRecord } from "../door-facts";
import { blockedStates, mechanicalBlock, passiveOperations, whenBlocked, type MechanicalBlock } from "../egress";
import { isExitDoor } from "../exit";
import { HARDWARE_SET_TYPE, PACK_ID, RULE_IDS } from "../ids";
import { clip, quoted } from "../text";
import { feetOf } from "../units";

/** The exit door's held electrified lock, when it has one of `lock`'s kind, with the states it blocks. */
function heldLock(ctx: RuleContext, el: BimElement, lock: "fail_safe" | "fail_secure") {
  const door = doorOf(el);
  // An exit door: designated Yes, or left blank with a supplied occupant load, read or not (batch 12, OP-7).
  if (!door || !isExitDoor(door)) return null;
  const set = resolveSet(ctx.model.elements, door);
  if (set.s !== "ok" || set.entry.electrifiedLock !== lock) return null;
  const blocked = blockedStates(set.entry);
  return blocked.length === 0 ? null : { door, id: set.id, ids: withRecord(ctx.model.elements, door, HARDWARE_SET_TYPE, set.id), when: whenBlocked(blocked) };
}

const egressBlocked: RuleDef = {
  id: RULE_IDS.egressBlocked,
  // Batch 13: the finding names the set's record (P5 F1).
  version: 3,
  pack: PACK_ID,
  severity: "error",
  title: "Exit door's fail-secure electrified lock holds the egress side",
  scope: "element",
  kinds: ["opening"],
  reads: ["service_catalog"],
  run(ctx, el) {
    const held = heldLock(ctx, el, "fail_secure");
    if (!held) return;
    const { door } = held;
    ctx.emit({
      rule: RULE_IDS.egressBlocked,
      severity: "error",
      elementIds: held.ids,
      at: { level: ctx.levelNameOf(door), x_ft: feetOf(door.position.x), y_ft: feetOf(door.position.y), z_ft: 0 },
      // The outcome comes first, so a long mark or set id can only cut the explanation.
      message: clip(`${doorName(ctx, door)}: can't be exited in one motion ${held.when}, in the modelled states; set ${quoted(held.id, 24)}'s fail-secure electrified lock holds the egress side.`),
    });
  },
};

const egressHeldFailSafe: RuleDef = {
  id: RULE_IDS.egressHeldFailSafe,
  // Batch 13: the finding names the set's record (P5 F1).
  version: 2,
  pack: PACK_ID,
  severity: "warning",
  title: "Exit door's fail-safe electrified lock holds the egress side (release paths aren't modelled)",
  scope: "element",
  kinds: ["opening"],
  reads: ["service_catalog"],
  run(ctx, el) {
    const held = heldLock(ctx, el, "fail_safe");
    if (!held) return;
    const { door } = held;
    ctx.emit({
      rule: RULE_IDS.egressHeldFailSafe,
      severity: "warning",
      elementIds: held.ids,
      at: { level: ctx.levelNameOf(door), x_ft: feetOf(door.position.x), y_ft: feetOf(door.position.y), z_ft: 0 },
      message: clip(`${doorName(ctx, door)}: can't be exited in one motion ${held.when}, in the modelled states (no release paths); set ${quoted(held.id, 24)}'s fail-safe lock holds the egress side.`),
    });
  },
};

/**
 * Batch 7: the sibling claim. Once locked, an exit door's lock that isn't electrified needs more than one operation,
 * or a key, a tool or special knowledge, on the egress side. Power doesn't change it.
 *
 * Batch 13 (P5 F1): two claims, two rules. A set changed from several operations to a key was one finding id before,
 * so an acceptance of the first covered the second. Each finding names the set's record too.
 */
function mechanicalRule(id: string, kind: MechanicalBlock["kind"], version: number, title: string): RuleDef {
  return {
    id,
    version,
    pack: PACK_ID,
    severity: "error",
    title,
    scope: "element",
    kinds: ["opening"],
    reads: ["service_catalog"],
    run(ctx, el) {
      const door = doorOf(el);
      if (!door || !isExitDoor(door)) return;
      const set = resolveSet(ctx.model.elements, door);
      if (set.s !== "ok") return;
      const block = mechanicalBlock(set.entry);
      if (block === null || block.kind !== kind) return;
      ctx.emit({
        rule: id,
        severity: "error",
        elementIds: withRecord(ctx.model.elements, door, HARDWARE_SET_TYPE, set.id),
        at: { level: ctx.levelNameOf(door), x_ft: feetOf(door.position.x), y_ft: feetOf(door.position.y), z_ft: 0 },
        message: clip(`${doorName(ctx, door)}: once locked, ${block.words}, with or without power (hardware set ${quoted(set.id, 24)}).`),
      });
    },
  };
}

// Version 2: it no longer covers a key, a tool or special knowledge (egress_lock_key does), and names the set's record.
const egressLockOperation = mechanicalRule(RULE_IDS.egressLockOperation, "several_operations", 2, "Exit door's lock needs more than one operation to exit");
const egressLockKey = mechanicalRule(RULE_IDS.egressLockKey, "key_tool_or_knowledge", 1, "Exit door's lock needs a key, a tool or special knowledge to exit");

/**
 * Batch 12: the passive single-motion claim. On an exit door, the set's latch and the restraints it lists as released
 * separately take more than one operation to open the egress side. A set that already says its lock takes more than
 * one operation, or a key, is egress_lock_operation's claim, so a door gets one finding, not two.
 *
 * The finding names the door and the set's record, so its id (the rule plus sorted ids) changes when the door names
 * another set or the set is renamed: an acceptance of one set never covers another.
 */
const egressSingleMotion: RuleDef = {
  id: RULE_IDS.egressSingleMotion,
  version: 1,
  pack: PACK_ID,
  severity: "error",
  title: "Exit door's passive hardware takes more than one operation to exit",
  scope: "element",
  kinds: ["opening"],
  reads: ["service_catalog"],
  run(ctx, el) {
    const door = doorOf(el);
    if (!door || !isExitDoor(door)) return;
    const set = resolveSet(ctx.model.elements, door);
    if (set.s !== "ok" || mechanicalBlock(set.entry) !== null) return;
    const ops = passiveOperations(set.entry);
    if (ops.count <= 1) return;
    const labels = ops.separate.map((l) => `"${quoted(l, 24)}"`).join(" and ");
    ctx.emit({
      rule: RULE_IDS.egressSingleMotion,
      severity: "error",
      elementIds: withRecord(ctx.model.elements, door, HARDWARE_SET_TYPE, set.id),
      at: { level: ctx.levelNameOf(door), x_ft: feetOf(door.position.x), y_ft: feetOf(door.position.y), z_ft: 0 },
      message: clip(`${doorName(ctx, door)}: takes ${ops.count} operations to exit, not one (hardware set ${quoted(set.id, 24)}: ${ops.latch ? "the latch, and " : ""}${labels} released separately).`),
    });
  },
};

export const EGRESS_RULES: readonly RuleDef[] = [egressBlocked, egressHeldFailSafe, egressLockOperation, egressLockKey, egressSingleMotion];
