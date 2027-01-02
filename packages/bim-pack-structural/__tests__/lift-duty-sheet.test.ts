/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { PackSet, installedFirstPartyPacks, withPackSet } from "@permitzip/bim-pack";
import { asElementId, renderCalcBlock, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { qty } from "@permitzip/bim-units";
import { LIFT_DUTY_SHEET_ID, liftDuty } from "../src";
import { GROUND, ROOF, twoBayFrame } from "./two-bay-frame";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const RTU = asElementId("RTU-1");
const OPTIONS = { fromLevelId: GROUND, seconds: 60, driveEfficiencyLow: 0.8, driveEfficiencyHigh: 0.9 };
const render = (model: ModelState, options: Record<string, string | number> = OPTIONS, subject = RTU) =>
  withPackSet(SET, () => renderCalcBlock(model, { template: LIFT_DUTY_SHEET_ID, options }, subject));
const change = (model: ModelState, id: string, patch: object): ModelState =>
  ({ ...model, elements: { ...model.elements, [id]: { ...model.elements[asElementId(id)], ...patch } as BimElement } });
const shaft = (text: string) => /^Motor shaft, most \| ([^|]+) \|/m.exec(text)?.[1];

it("works out the hoist from the part's own weight and height", () => {
  const model = twoBayFrame();
  const { text, unresolved, dependsOn } = render(model);
  // By hand: 2,000 lb is 907.185 kg, x 9.80665 x 4.572 m = 40,674.6 J, / 60 s = 677.9 W. / 0.9 = 753.2 W and / 0.8 = 847.4 W.
  expect(text).toContain("Operating weight | 2,000 | lb | RTU-1 in the model");
  expect(text).toContain("Raised | 15 | ft | from");
  expect(text).toContain("not heat | 40,675 | J |");
  expect(text).toContain("Power into the load | 677.9 | W |");
  expect(text).toContain("Motor shaft, least | 753.2 | W |");
  expect(text).toContain("Result: Motor shaft, most (W) = 847.4");
  expect(text).toContain("The way up isn't checked here. Run checks.liftDuty");
  expect(unresolved).toEqual([]);
  for (const id of [RTU, GROUND, ROOF, asElementId("type-rtu")]) expect(dependsOn).toContain(id);
  // The same calculation a script gets.
  const mass = qty("mass", 2000, "lb"), rise = qty("length", 15, "ft");
  const duty = liftDuty({ mass: [mass, mass], rise, travel: rise, time: qty("time", 60, "s"), driveEfficiency: [0.8, 0.9] });
  expect(shaft(text)).toBe((duty.shaftW?.[1] ?? NaN).toFixed(1));
});

it("follows the model when the part, its level or its weight changes", () => {
  const model = twoBayFrame();
  // Twice the height, or twice the weight, takes twice the power.
  expect(shaft(render(change(model, ROOF, { elevationMm: 30 * 304.8 })).text)).toBe("1,694.8");
  expect(shaft(render(change(model, RTU, { offsetMm: 15 * 304.8 })).text)).toBe("1,694.8");
  expect(shaft(render(twoBayFrame({ rtuWeightLb: 4000 })).text)).toBe("1,694.8");
  const metric = render({ ...model, settings: { ...model.settings, unitSystem: "metric" } }).text;
  expect(metric).toContain("Operating weight | 907.2 | kg |");
  expect(metric).toContain("Raised | 4.572 | m |");
  expect(shaft(metric)).toBe("847.4");
});

it.each<[string, (model: ModelState) => ModelState, Record<string, string | number>, string]>([
  ["weight", (model) => change(model, RTU, { values: {} }), OPTIONS, "Give RTU-1 an operating weight."],
  ["height", (model) => change(model, ROOF, { elevationMm: -1000 }), OPTIONS, "Only raising is worked out."],
  ["level", (model) => model, { ...OPTIONS, fromLevelId: "gone" }, "isn't in the model."],
  ["options", (model) => model, {}, "Say which level it is hoisted from, as fromLevelId."],
  ["time", (model) => model, { fromLevelId: GROUND, driveEfficiencyLow: 0.8, driveEfficiencyHigh: 0.9 }, "No time was given"],
  ["good time", (model) => model, { ...OPTIONS, seconds: 0 }, "Give seconds above zero."],
  ["drive efficiency", (model) => model, { fromLevelId: GROUND, seconds: 60 }, "No drive efficiency was given"],
  ["good drive efficiency", (model) => model, { ...OPTIONS, driveEfficiencyHigh: 90 }, "as fractions above 0 through 1"],
])("gives no shaft power without a %s, and says why", (_, edit, options, why) => {
  const { text, unresolved, dependsOn } = render(edit(twoBayFrame()), options);
  expect(shaft(text)).toBe("—");
  expect(unresolved).toEqual([expect.stringContaining(why)]);
  // So putting it right redraws the sheet.
  expect(dependsOn).toEqual(expect.arrayContaining([RTU, ROOF]));
});

it("refuses what isn't a placed part, and an option it doesn't know", () => {
  expect(render(twoBayFrame(), OPTIONS, asElementId("B2")).text).toContain("Pick a placed part");
  expect(render(twoBayFrame(), { ...OPTIONS, secs: 20 }).text).toContain("doesn't take secs");
});
