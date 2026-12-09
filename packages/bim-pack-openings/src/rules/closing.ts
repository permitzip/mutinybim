/**
 * OP-3 and OP-3b: a door that is rated, or sits in a rated wall, needs a closer, positive latching and (batch 9) a
 * closer on each leaf of a pair, and must not be held open without a fire or smoke release. All read the door's
 * hardware set; a door with no readable set is left to hardware_set_missing.
 *
 * Batch 13 (P5 F1): one claim per rule. The closer, the latching and the leaves used to be one rule, so an acceptance
 * of "no closer" also covered "only the active leaf closes" once the closer was fitted. Each finding also names the
 * set's record, so moving the door to another set gives a new finding id.
 */
import type { RuleContext, RuleDef } from "@permitzip/bim-pack/runtime";
import { doorName, doorOf, doorOperation, resolveSet, withRecord, type Door } from "../door-facts";
import type { HardwareSetEntry } from "../hardware-sets";
import { HARDWARE_SET_TYPE, PACK_ID, RULE_IDS } from "../ids";
import { fireResistanceRow, ratingState } from "../ratings";
import { clip, hoursText } from "../text";
import { feetOf } from "../units";

interface Applies {
  readonly door: Door;
  readonly name: string;
  readonly why: string;
  readonly setId: string;
  readonly entry: HardwareSetEntry;
}

/** Why the door is held to rated-door hardware ("rated door", "door in a 1-hour wall"), with its set; null when it isn't. */
function applies(ctx: RuleContext, el: Parameters<RuleDef["run"]>[1]): Applies | null {
  const door = doorOf(el);
  if (!door) return null;
  const row = fireResistanceRow();
  if (!row) return null;
  const elements = ctx.model.elements;
  const set = resolveSet(elements, door);
  if (set.s !== "ok") return null;
  let why: string | null = null;
  if (ratingState(elements, door).s === "rated") why = "rated door";
  else {
    const host = elements[door.hostId];
    const hs = host ? ratingState(elements, host) : null;
    if (hs?.s === "rated") why = `door in a ${hoursText(row, hs.hours)} wall`;
  }
  return why === null ? null : { door, name: doorName(ctx, door), why, setId: set.id, entry: set.entry };
}

// Batch 11: every message here says what the set does first and why it matters after, as egress does, so a
// 40-character mark and set id can only clip the general requirement, never what the record says.
function emit(ctx: RuleContext, rule: string, a: Applies, message: string): void {
  const el = a.door;
  ctx.emit({ rule, severity: "error", elementIds: withRecord(ctx.model.elements, el, HARDWARE_SET_TYPE, a.setId), at: { level: ctx.levelNameOf(el), x_ft: feetOf(el.position.x), y_ft: feetOf(el.position.y), z_ft: 0 }, message: clip(message) });
}

const READS = ["wall", "element_type", "service_catalog"] as const;

const closer: RuleDef = {
  id: RULE_IDS.closer,
  version: 1,
  pack: PACK_ID,
  severity: "error",
  title: "Rated door, or door in a rated wall, without a closer",
  scope: "element",
  kinds: ["opening"],
  reads: READS,
  run(ctx, el) {
    const a = applies(ctx, el);
    if (!a || a.entry.closingDevice !== "none") return;
    emit(ctx, RULE_IDS.closer, a, `${a.name}: no closer (hardware set ${a.setId}); a ${a.why} needs a closer.`);
  },
};

const latching: RuleDef = {
  id: RULE_IDS.latching,
  version: 1,
  pack: PACK_ID,
  severity: "error",
  title: "Rated door, or door in a rated wall, without positive latching",
  scope: "element",
  kinds: ["opening"],
  reads: READS,
  run(ctx, el) {
    const a = applies(ctx, el);
    if (!a || a.entry.latching !== "none") return;
    emit(ctx, RULE_IDS.latching, a, `${a.name}: no latching (hardware set ${a.setId}); a ${a.why} needs positive latching.`);
  },
};

/**
 * Batch 9: the closer claim per leaf. A pair whose set closes only its active leaf leaves the other leaf open. A set
 * with no closer at all is the closer rule's claim, so a door gets one of the two, not both.
 */
const leafClosing: RuleDef = {
  id: RULE_IDS.leafClosing,
  version: 2, // Batch 14 (F4): a made-up DOUBLE_DOOR_ name is no longer a pair.
  pack: PACK_ID,
  severity: "error",
  title: "Rated pair, or pair in a rated wall, that closes only its active leaf",
  scope: "element",
  kinds: ["opening"],
  reads: READS,
  run(ctx, el) {
    const a = applies(ctx, el);
    if (!a || a.entry.closingDevice === "none" || a.entry.closingLeaves !== "active_leaf_only") return;
    if (doorOperation(ctx.model.elements, a.door).leaves !== "pair") return;
    emit(ctx, RULE_IDS.leafClosing, a, `${a.name}: only the pair's active leaf closes (hardware set ${a.setId}); a ${a.why} needs a closer on each leaf.`);
  },
};

const holdOpen: RuleDef = {
  id: RULE_IDS.holdOpen,
  // Batch 13: the finding names the set's record (P5 F1).
  version: 2,
  pack: PACK_ID,
  severity: "error",
  title: "Rated door, or door in a rated wall, held open without a release",
  scope: "element",
  kinds: ["opening"],
  reads: READS,
  run(ctx, el) {
    const a = applies(ctx, el);
    if (!a || a.entry.holdOpen !== "mechanical") return;
    emit(ctx, RULE_IDS.holdOpen, a, `${a.name}: mechanical hold-open (hardware set ${a.setId}); a ${a.why} must not be held open without a fire or smoke release.`);
  },
};

export const CLOSING_RULES: readonly RuleDef[] = [closer, latching, leafClosing, holdOpen];
