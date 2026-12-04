/** @jest-environment node */
import { DEFAULT_SETTINGS, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { readCoreElement } from "@permitzip/bim-kernel/elements";
import { runPackLint } from "@permitzip/bim-pack";
import { RULE_IDS } from "../src";
import { TEST_EXIT_TABLE, saveExitTable, withDeduction } from "./fixtures/exit-table";
import { apply, door, emptyModel, level, openingsSet, recordIdOf, refusal, saveSet, wall, withElement } from "./helpers/model";

const pack = openingsSet();
const R = RULE_IDS;

function exitModel(table: Record<string, unknown>, mechanicalLock?: string): ModelState {
  const model = emptyModel("review-synthetic-exit");
  return apply(pack, { ...model, settings: { ...DEFAULT_SETTINGS, unitSystem: "metric" } }, [
    level,
    wall("W-1", 0),
    door("D-1", "W-1", {
      "architecture.door_operation": "SINGLE_SWING_LEFT",
      "openings.occupant_load": 60,
      "openings.egress_direction": "INWARD",
      "openings.hardware_set": "HW-1",
    }),
    saveSet("HW-1", { mechanicalLock }),
    saveExitTable(table),
  ]);
}

function withStoredTable(model: ModelState, entry: Record<string, unknown>): ModelState {
  const table = Object.values(model.elements).find((element) => element.kind === "service_catalog" && element.entry.type === TEST_EXIT_TABLE.type);
  if (!table) throw new Error("Synthetic exit table was not saved");
  return withElement(model, { ...table, entry } as BimElement);
}

const exitFindings = (model: ModelState) => runPackLint(model, pack).filter((finding) => finding.rule.startsWith("openings.") && finding.elementIds.includes("D-1"));

describe("Batch 8 clear-width deduction review", () => {
  it.each([
    ["an unsupported unit matching an inherited object member", withDeduction([37, 37, 37], "constructor")],
    ["a finite cell whose conversion overflows", withDeduction([37, Number.MAX_VALUE, 37], "m")],
  ])("RED: refuses %s and treats a stored copy as unreadable", (_label, entry) => {
    const before = exitModel(TEST_EXIT_TABLE);
    const bad = withStoredTable(before, entry);
    const writeProblem = refusal(pack, before, { ...saveExitTable(entry), replaces: TEST_EXIT_TABLE.id });
    expect({ writeRefused: writeProblem !== null, rules: exitFindings(bad).map((finding) => finding.rule) }).toStrictEqual({
      writeRefused: true,
      rules: [R.exitNotChecked],
    });
  });

  it("RED: a deduction crossing the minimum cannot display the same clear width and minimum", () => {
    const finding = exitFindings(exitModel(withDeduction([0, 12.4, 0]))).find((item) => item.rule === R.exitClearWidth);
    expect(finding?.rule).toBe(R.exitClearWidth);
    expect(finding?.message).not.toMatch(/: (.+?) clear \(.*\), under the \1 that 60 occupants/);
  });

  it("RED: a zero-clamped result identifies the clamp or avoids presenting a negative subtraction as zero", () => {
    const finding = exitFindings(exitModel(withDeduction([0, 950, 0]))).find((item) => item.rule === R.exitClearWidth);
    expect(finding?.message).toMatch(/0 mm clear/);
    if (!/clamp|floor|deduction exceeds/i.test(finding!.message)) {
      expect(finding?.message).not.toContain("900 mm wide, less 950 mm");
    }
  });
});

it("RED Batch 7: an accepted stored door mark cannot consume the egress operation finding", () => {
  const model = exitModel(TEST_EXIT_TABLE, "several_operations");
  const raw = { ...model.elements["D-1"], mark: "SYNTHETIC-DOOR-MARK-".repeat(10) };
  const stored = readCoreElement(JSON.parse(JSON.stringify(raw)));
  if (!stored.ok) throw new Error(stored.reason);
  const finding = exitFindings(withElement(model, stored.element)).find((item) => item.rule === R.egressLockOperation);
  // Batch 13: the finding names the set's record beside the door (P5 F1).
  expect(finding).toMatchObject({ rule: R.egressLockOperation, severity: "error", elementIds: ["D-1", recordIdOf("openings.hardware_set", "HW-1")].sort() });
  expect(finding?.message).toMatch(/more than one operation/);
});
