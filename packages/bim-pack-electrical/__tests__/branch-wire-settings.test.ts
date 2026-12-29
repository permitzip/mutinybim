/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_LINT_CONFIG, LintEngine, activeLintRules } from "@permitzip/bim-lint";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { fieldText, measureElement, withUpgradePolicy } from "@permitzip/bim-kernel";
import { Building } from "../../bim-kernel/__tests__/fixtures/electrical-building";
import {
  branchWireSettingsCommand, branchWireSettingsSchema, DEFAULT_BRANCH_WIRE_SETTINGS,
  readBranchWireSettings, reviewBranchWires,
} from "../src/circuiting/wire-settings";

beforeAll(() => { installFirstPartyAddOns(); });

const defaults = DEFAULT_BRANCH_WIRE_SETTINGS;
function sample(ratingA = 20, lengthFt = 100, load = 180) {
  const b = new Building();
  b.place("panel", "panel208", { panel_name: "P" });
  b.place("outlet", "receptacle", { voltage: 120, load_va: load });
  b.ok({ type: "create_service_link", linkId: "branch", sourceId: "panel", positions: [1],
    members: [{ elementId: "outlet" }], electrical: { ratingA, lengthFt } });
  b.ok({ type: "create_service_link", linkId: "spare", sourceId: "panel", positions: [3],
    members: [], electrical: { ratingA: 20 } });
  return b;
}
function save(b: Building, id: string, size: string, dropPct = 3) {
  withUpgradePolicy(() => true, () => b.ok(branchWireSettingsCommand(b.head.elements, { copper: { ...defaults.copper, 20: size }, dropPct }, {
    id, decidedBy: "Designer", decidedAt: "2026-01-01T12:30:00Z", reasoning: "Project standard",
  })));
}
function size(b: Building) {
  return fieldText(b.head.elements, "branch", "wire", { rules: "nec-2020" });
}

test.each([[15, "14"], [20, "12"], [30, "10"]] as const)("default %i A on copper", (amps, gauge) => {
  const b = sample(amps);
  expect(size(b)).toBe(`2#${gauge}, #${gauge} G`);
  expect(reviewBranchWires(b.head)).toMatchObject([{ baseline: gauge, actual: gauge }]);
});

test("invalid copper settings and drop targets cannot be recorded", () => {
  for (const copper of [{ 20: "14" }, { 30: "12" }, { 15: "16" }, { 15: "#8" }]) {
    expect(branchWireSettingsSchema.safeParse({ ...defaults, copper: { ...defaults.copper, ...copper } }).success).toBe(false);
  }
  for (const dropPct of [0, -1, 11, NaN]) expect(branchWireSettingsSchema.safeParse({ ...defaults, dropPct }).success).toBe(false);
});

test("a superseding decision changes the schedule and quantities together without rewriting links", () => {
  const b = sample();
  const old = b.head;
  save(b, "first", "10");
  expect(size(b)).toBe("2#10, #10 G");
  expect(measureElement(b.head.elements, b.head.elements.branch!)?.sizeGroup).toBe("#10 CU");
  save(b, "second", "8");
  expect(size(b)).toBe("2#8, #8 G");
  expect(readBranchWireSettings(old.elements)).toEqual(defaults);
  expect(b.head.elements.branch).toEqual(old.elements.branch);
});

test("check connected VA at one-way length, never assume full breaker load or auto-upsize", () => {
  const b = sample(20, 100, 180);
  expect(reviewBranchWires(b.head)[0]?.dropPct).toBeCloseTo(0.494, 3);
  save(b, "strict", "12", 0.4);
  expect(reviewBranchWires(b.head)[0]?.issues.join()).toContain("exceeds");
  expect(size(b)).toBe("2#12, #12 G");
  const heavy = sample(20, 100, 1440);
  expect(reviewBranchWires(heavy.head)[0]?.dropPct).toBeCloseTo(3.95, 2);
  expect(reviewBranchWires(heavy.head)[0]?.issues.join()).toContain("exceeds");
});

test("explicit conductors are preserved and a larger or smaller size gets a review", () => {
  const b = sample();
  b.ok({ type: "edit_service_link", linkId: "branch", electrical: { conductors: {
    material: "cu", sets: 1, phaseSize: "8", groundSize: "8", neutralSize: "8",
  } } });
  expect(reviewBranchWires(b.head)[0]?.issues.join()).toContain("Larger");
  save(b, "minimum", "6");
  expect(reviewBranchWires(b.head)[0]?.issues.join()).toContain("Below");
  expect(size(b)).toBe("2#8, #8 G");
});

test("native checks warn on changed project rules and long runs without creating spare warnings", () => {
  const findings = (b: Building) => {
    const engine = new LintEngine(activeLintRules().filter(r => r.id === "branch-wire-review"));
    engine.build(b.head, []);
    return engine.check({ config: DEFAULT_LINT_CONFIG });
  };
  const b = sample();
  expect(findings(b)).toHaveLength(0);
  save(b, "tight", "12", 0.4);
  expect(findings(b)).toMatchObject([{ elementIds: ["branch"], message: expect.stringContaining("0.49%") }]);
  b.ok({ type: "edit_service_link", linkId: "branch", electrical: { conductors: {
    material: "cu", sets: 1, phaseSize: "8", groundSize: "8", neutralSize: "8",
  } } });
  expect(findings(b)).toMatchObject([{ elementIds: ["branch"], message: expect.stringContaining("#8 Cu") }]);
});
