/**
 * SPDX-License-Identifier: Apache-2.0
 *
 * `PartBuilder.energyCodeData` and `mechanical.energyCodeCheck` from a script:
 * what the builder stores, what it refuses, and the report's tables on a sheet.
 * The limits and the method are tested in the Thermal and Mechanical add-ons.
 */
import { MECHANICAL_PACK } from "@permitzip/bim-pack-mechanical";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { PackSet, bindModelPacks } from "@permitzip/bim-pack";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, documents, equipment, mechanical, parts, runScript, searchReference, sliceModel, units, type EnergyCodeData, type HvacRatings, type ScriptContext } from "../src";

const packs = PackSet.create([MECHANICAL_PACK]);

async function inScript<T>(body: (ctx: ScriptContext) => T): Promise<{ readonly value?: T; readonly error?: string }> {
  const model = createDemoModel();
  bindModelPacks(model.modelId, packs);
  let value: T | undefined;
  const script = defineScript({
    kind: "layout",
    reads: { all: true, calc: ["mech.energy_code_check"] },
    parameters: {},
    run(ctx) {
      value = body(ctx);
      ctx.report("done", true);
    },
  });
  try {
    await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], Object.values(PROTOCOL_FEATURES)), values: {}, scriptHash: "energy-code", packs });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  return value === undefined ? {} : { value };
}

const RATINGS: HvacRatings = { heating: "gas", coolingBtuh: 60_000, airflowCfm: 2_000, outdoorAirCfm: 190, seer2: 14, eer: 11.5 };
const CODE: EnergyCodeData = { equipmentClass: "packaged_air_conditioner", zoning: "single_zone", economizer: "none" };
const unit = (ratings: HvacRatings = RATINGS, code: EnergyCodeData = CODE) => {
  const p = parts.part("Packaged rooftop unit", { type: "Synthetic", category: "mechanical_equipment" });
  p.box({ length: units.in(84), width: units.in(48), height: units.in(42) });
  return p.hvacRatings(ratings).energyCodeData(code).build();
};
function place(ctx: ScriptContext, code?: EnergyCodeData): void {
  ctx.edit({ type: "save_part_types", label: "Unit", types: [{ typeId: "test.energy-code", definition: unit(RATINGS, code) }] });
  const level = building.level(ctx, { name: "Test roof", elevation: units.ft(40) });
  equipment.place(ctx, { level, type: "test.energy-code", at: { x: units.ft(500), y: units.ft(500) }, mark: "RTU-X" });
}

describe("PartBuilder.energyCodeData", () => {
  it("stores each value under the name the check reads, and nothing it wasn't given", () => {
    const def = unit(RATINGS, { ...CODE, energyRecoveryRatioPct: 0, exceptions: ["economizer:heat_recovery", "off_hours:continuous"] });
    expect(def.typeValues).toMatchObject({ equipment_class: "packaged_air_conditioner", economizer: "none", energy_code_exceptions: "economizer:heat_recovery off_hours:continuous" });
    expect(Object.keys(def.typeValues ?? {})).not.toContain("demand_control_ventilation");
    expect(def.typeParams.map((p) => p.name)).toEqual(expect.arrayContaining(Object.keys(def.typeValues ?? {})));
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ["an unknown key", { econimizer: "air" }, /econimizer/],
    ["a choice it doesn't know", { economizer: "yes" }, /none, air, water/],
    ["a negative number", { fanMotorHp: -1 }, /fan_motor|horsepower|fanMotorHp/i],
    ["an exception the code doesn't have", { exceptions: ["economizer:small_unit"] }, /economizer:under_20_hours/],
  ])("refuses %s", (_, bad, words) => {
    expect(() => unit(RATINGS, bad as EnergyCodeData)).toThrow(words);
  });
});

describe("mechanical.energyCodeCheck", () => {
  it("reports a placed unit, and what an added option or a smaller size changes", async () => {
    const r = await inScript((ctx) => {
      place(ctx);
      const at = (given?: EnergyCodeData & Partial<HvacRatings>) => mechanical.energyCodeCheck(ctx, { units: ["RTU-X"], climateZone: "4A", ...(given ? { given: { "RTU-X": given } } : {}) });
      return [at(), at({ economizer: "air" }), at({ coolingBtuh: 53_900 })];
    });
    expect(r.error).toBeUndefined();
    const economizer = (r.value ?? []).map((x) => x.units[0]?.checks.find((c) => c.id === "economizer"));
    expect(economizer.map((c) => [c?.requirement, c?.provided])).toEqual([["required", "no"], ["required", "yes"], ["not_required", "no"]]);
    const [report] = r.value ?? [];
    expect(report).toMatchObject({ ok: true, climateZone: "4A", occupancy: "all_other", occupancyAssumed: true });
    expect(report?.openItems).toContainEqual(expect.objectContaining({ unit: "RTU-X", provision: "economizer", section: "C403.5" }));
  });

  it("gives tables that go straight to a sheet", async () => {
    const r = await inScript((ctx) => {
      place(ctx);
      const { tables } = mechanical.energyCodeCheck(ctx, { units: ["RTU-X"], climateZone: "4A" });
      if (!tables) throw new Error("no tables");
      return Object.values(tables).map((t) => documents.printedSize(ctx, documents.staticTable(ctx, t)).widthMm);
    });
    expect(r.error).toBeUndefined();
    // Each fits a 36 in. wide sheet beside its title block.
    for (const width of r.value ?? [Number.POSITIVE_INFINITY]) expect(width).toBeLessThan(740);
  });

  it("says why it can't run instead of returning a verdict", async () => {
    const r = await inScript((ctx) => mechanical.energyCodeCheck(ctx, { units: ["RTU-404"] }));
    expect(r.value).toMatchObject({ ok: false, units: [], tables: null });
    expect(r.value?.issues[0]?.message).toContain("RTU-404");
    const typo = await inScript((ctx) => mechanical.energyCodeCheck(ctx, { units: [], given: { "RTU-X": { tonnage: 5 } as never } }));
    expect(typo.error).toMatch(/tonnage/);
  });
});

it("is found by the words a designer uses", () => {
  for (const query of ["does this rooftop unit need an economizer", "comcheck mechanical", "HVAC energy code", "demand control ventilation required"]) {
    expect([query, searchReference(query, 5).map((h) => h.name)]).toEqual([query, expect.arrayContaining(["mechanical.energyCodeCheck"])]);
  }
});
