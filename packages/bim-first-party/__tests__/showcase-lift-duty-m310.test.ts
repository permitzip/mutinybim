/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asElementId, buildSheetSceneFor, commandSchema, executeCommand, sheetProof, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { LOAD_REPORT_SHEET, SHOWCASE_LIFT_BLOCK } from "../src/seed/showcase-load-report";
import { copyOfShowcase } from "../src/seed/showcase-copy";

installFirstPartyAddOns();

const scene = (model: ModelState) => withModelStatePacks(model, () => buildSheetSceneFor(model, LOAD_REPORT_SHEET, { projectName: "Showcase" }));
const printed = (model: ModelState) => scene(model).primitives.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join(" ").replace(/\s+/g, " ");

it("works RTU-1's hoist out on M-310 from the model", () => {
  const model = copyOfShowcase();
  const before = printed(model);
  // By hand: 1,300 lb is 589.67 kg, x 9.80665 x 3.658 m = 21,153 J, / 60 s = 352.6 W. / 0.9405 = 374.9 W and / 0.8415 = 419.0 W.
  for (const value of ["1,300", "21,153", "352.6", "374.9"]) expect(before).toContain(value);
  expect(before).toMatch(/MOTOR SHAFT, MOST \(W\) = 419/i);
  const rtu = model.elements[asElementId("rtu-1")];
  if (rtu?.kind !== "part") throw new Error("RTU-1 is missing");
  // Twice as high takes twice the power.
  const higher: BimElement = { ...rtu, offsetMm: rtu.offsetMm + 3658 };
  const after = printed({ ...model, elements: { ...model.elements, [rtu.id]: higher } });
  expect(after).toContain("42,306");
  expect(after).not.toContain("21,153");
});

it("keeps the hoist clear of the tables around it, in both unit systems", () => {
  const model = copyOfShowcase();
  const r = executeCommand(model, commandSchema.parse({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" }));
  if (!r.ok) throw new Error(r.error.message);
  for (const m of [model, r.model]) {
    const { itemBounds } = scene(m);
    const [lift, summary] = [SHOWCASE_LIFT_BLOCK, "blk-m310-summary"].map((id) => itemBounds?.[id]);
    if (!lift || !summary) throw new Error("Missing tables");
    expect(summary.y + summary.h).toBeLessThan(lift.y);
    expect(lift.x + lift.w).toBeLessThan(422);
  }
  expect(withModelStatePacks(r.model, () => sheetProof(r.model, LOAD_REPORT_SHEET, { projectName: "Showcase" })).findings.filter((f) => f.kind === "unit_leak" && f.source === "generated")).toEqual([]);
});
