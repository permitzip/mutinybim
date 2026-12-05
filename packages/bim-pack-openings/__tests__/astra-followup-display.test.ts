/** @jest-environment node */
import { evaluateFormSchedule, type BimElement } from "@permitzip/bim-kernel";
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { HARDWARE_SET_FORM, HARDWARE_SET_KEY, OCCUPANT_LOAD_KEY, RULE_IDS } from "../src";
import { apply, door, emptyModel, level, openingsSet, recordIdOf, saveSet, wall, withElement } from "./helpers/model";

const set = openingsSet();
const model = apply(set, emptyModel("synthetic-set-display"), [
  level, wall("W", 0), door("D", "W", { [HARDWARE_SET_KEY]: "H", [OCCUPANT_LOAD_KEY]: 35 }),
  saveSet("H", { electrifiedLock: "fail_secure", egressSide: "held_when_locked" }),
]);

it("RED on 745ee98a: the form must distinguish an incomplete stored pair from a readable setting", () => {
  const record = Object.values(model.elements).find((el) => el.kind === "service_catalog");
  if (record?.kind !== "service_catalog") throw new Error("Missing fixture record");
  const entry = { ...record.entry, electrifiedLock: undefined, egressSide: "free" };
  const saved = withElement(model, { ...record, entry } as BimElement);
  const cells = (m: typeof model) => withPackSet(set, () => evaluateFormSchedule(m, {
    kind: HARDWARE_SET_FORM.kind, template: HARDWARE_SET_FORM.template!,
  // Batch 10 merge note: batch 7 added MECHANICAL LOCK as the last column, so the pair is now the two before it.
  })).grid.rows[0]!.slice(-3, -1);
  expect(cells(model)).toEqual(["fail_secure", "held_when_locked"]);
  expect(runPackLint(saved, set).map((f) => f.rule)).toContain(RULE_IDS.hardwareSetMissing);
  expect(cells(saved).join(" ")).toMatch(/unreadable|invalid|incomplete|missing/i);
});

it("RED on 745ee98a: a long stored mark must leave the modeled outcome visible", () => {
  const stored = withElement(model, { ...model.elements.D!, mark: "Q".repeat(160) } as BimElement);
  const outcome = (m: typeof model) => runPackLint(m, set).filter((f) => f.rule === RULE_IDS.egressBlocked);
  expect(outcome(model)[0]?.message).toContain("while secured or unpowered");
  const found = outcome(stored);
  // Batch 13 merge note: the finding names the set's record beside the door (P5 F1).
  expect(found.map((f) => f.elementIds)).toEqual([["D", recordIdOf("openings.hardware_set", "H")].sort()]);
  expect(found[0]!.message.length).toBeLessThanOrEqual(160);
  expect(found[0]!.message).toContain("while secured or unpowered");
});
