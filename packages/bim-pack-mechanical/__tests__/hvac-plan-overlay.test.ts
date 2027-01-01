// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, buildSheetSceneFor, buildViewScene, builtinPartType, planCommit, withUpgradePolicy, type Command, type ModelState, type PartTypeDefinition, type RunSize } from "@permitzip/bim-kernel";

installFirstPartyAddOns();

const SCALE = 48;

/** A 6 m duct along x with a 150 CFM diffuser at its end, on a plan with the overlay on. */
function plan(size: RunSize, mode: string, edit: (def: PartTypeDefinition) => PartTypeDefinition = (def) => def): ModelState {
  const diffuser = builtinPartType("builtin:supply-diffuser-24@1");
  if (!diffuser) throw new Error("starter library");
  let model: ModelState = { modelId: "overlay", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const commit = (command: Command) => {
    const done = withUpgradePolicy(() => true, () => planCommit(model, [], { idempotencyKey: `overlay-${model.revision}`, baseRevision: model.revision, actor: { id: "sam", name: "Sam", kind: "human" }, command }, () => "2026-12-20T00:00:00.000Z"));
    if (!done.ok) throw new Error(`${command.type}: ${done.error.message}`);
    model = done.model;
  };
  commit({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  commit({ type: "place_part", partId: "sd", typeId: diffuser.id, partType: edit(diffuser.definition), levelId: "L1", position: { x: 6000, y: 0 }, offsetMm: 2400, mark: "SD-1" });
  commit({ type: "route_run", idPrefix: "duct", levelId: "L1", domain: "duct", size, elevationMm: 4500, system: { id: "sa", kind: "supply_air", name: "Supply" }, points: [{ x: 0, y: 0 }], to: { kind: "part", partId: "sd", connectorId: "neck" } });
  commit({ type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", props: { level: "L1", scale: SCALE, hvacOverlay: { mode, showLegend: false } } } as Command);
  commit({ type: "create_sheet", sheetId: "s", number: "M-1", name: "Mechanical" } as Command);
  commit({ type: "place_viewport", viewportId: "vp", sheetId: "s", viewId: "plan", center: { x: 300, y: 300 } } as Command);
  return model;
}

/** Model mm across the longest colored strip along x. */
function stripWidthMm(model: ModelState): number {
  const strips = buildViewScene(model, "plan").scene.primitives.flatMap((p) => {
    if (p.kind !== "fill" || p.color === undefined) return [];
    const across = (axis: "x" | "y") => Math.max(...p.points.map((q) => q[axis])) - Math.min(...p.points.map((q) => q[axis]));
    return [{ long: across("x"), wide: across("y") }];
  });
  const [strip] = strips.sort((a, b) => b.long - a.long);
  if (!strip || strip.long * SCALE < 3000) throw new Error("no strip along the duct");
  return strip.wide * SCALE;
}

// The strip stops short of the duct walls, at 84% of the width, so the walls stay readable.
it.each(["duct_velocity", "duct_critical_path"])("%s colors flat oval duct as wide as rectangular and round duct of the same plan width", (mode) => {
  expect(stripWidthMm(plan({ shape: "oval", width: 600, height: 300 }, mode))).toBeCloseTo(504, 3);
  expect(stripWidthMm(plan({ shape: "rect", width: 600, height: 300 }, mode))).toBeCloseTo(504, 3);
  expect(stripWidthMm(plan({ shape: "round", diameter: 600 }, mode))).toBeCloseTo(504, 3);
});

it.each(["duct_velocity", "duct_critical_path"])("%s still draws the plan and its sheet when a saved terminal's connector size can't be worked out (#4886)", (mode) => {
  const before = plan({ shape: "round", diameter: 300 }, mode, (def) => ({
    ...def,
    instanceParams: [...def.instanceParams, { name: "n", label: "Count", kind: "number", default: 1 }],
    connectors: def.connectors.map((c) => (c.id === "neck" ? { ...c, diameter: { formula: "neck_diameter / n" } } : c)),
  }));
  const sd = before.elements["sd"];
  if (sd?.kind !== "part") throw new Error("diffuser");
  // An edit that sets a count of none is refused, so the model is as one saved before that.
  const model: ModelState = { ...before, elements: { ...before.elements, sd: { ...sd, values: { ...sd.values, n: 0 } } } };
  expect(buildViewScene(before, "plan").scene.primitives.some((p) => p.kind === "fill" && p.color !== undefined)).toBe(true);
  expect(buildViewScene(model, "plan").scene.primitives).toEqual(buildViewScene(before, "plan").scene.primitives);
  const sheet = (m: ModelState) => buildSheetSceneFor(m, "s", { projectName: "Synthetic", projectNumber: "1", firmName: "Test" }).primitives.length;
  expect(sheet(model)).toBe(sheet(before));
});
