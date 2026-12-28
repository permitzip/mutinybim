// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { PLUMBING_LINT_RULES } from "../src/lint";
import { FT, IN, VentBuilding } from "./issue-1128-fixtures";

const RULE = "water-straight-drop";
type Service = "domestic_cold_water" | "domestic_hot_water" | "domestic_hot_water_return";

function findings(x: number, y: number, kind: Service = "domestic_cold_water", capEnd = false) {
  const b = new VentBuilding();
  const pipe = {
    levelId: "lvl-1", system: { id: "water", name: "Water", kind },
    domain: "pipe", size: { shape: "pipe", nominalMm: IN, material: "copper" }, elevationMm: 10 * FT,
  } as const;
  b.ok({ type: "route_run", ...pipe, idPrefix: "main", points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }] });
  const points = [{ x: 8 * FT, y: 0, elevationMm: 10 * FT }, { x: 8 * FT, y: 0, elevationMm: 6 * FT }];
  if (x !== 8 || y !== 0) points.push({ x: x * FT, y: y * FT, elevationMm: 6 * FT });
  b.ok({ type: "route_run", ...pipe, idPrefix: "branch", from: { kind: "run_branch", segmentId: "main-s1", face: "bottom" }, points, capEnd });
  const engine = new LintEngine(PLUMBING_LINT_RULES);
  engine.build(b.head);
  return engine.check({ config: DEFAULT_LINT_CONFIG }).filter(f => f.rule === RULE);
}

describe("water drop review", () => {
  it("identifies the tee, elbow, two pieces and main for an open end under the main", () => {
    expect(findings(11, 0)).toEqual([expect.objectContaining({
      severity: "info",
      elementIds: ["branch-f1", "branch-f2", "branch-s1", "branch-s2", "main-s1"],
    })]);
    expect(findings(5, 0, "domestic_hot_water")).toHaveLength(1);
  });

  it("leaves a straight drop and offsets beyond or beside the main alone", () => {
    expect(findings(8, 0)).toEqual([]);
    expect(findings(8, 3)).toEqual([]);
    expect(findings(24, 0)).toEqual([]);
  });

  it("leaves capped ends and return piping alone", () => {
    expect(findings(11, 0, "domestic_cold_water", true)).toEqual([]);
    expect(findings(11, 0, "domestic_hot_water_return")).toEqual([]);
  });
});
