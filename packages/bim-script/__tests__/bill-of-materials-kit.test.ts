/**
 * @jest-environment node
 *
 * #2285 in the kit: `parts.setLeadTime` stores a lead time with its source
 * (refused without one), `schedule.billOfMaterials` reads the bill, and
 * `documents.billOfMaterialsSchedule` prints the same rows live, with the
 * cut sheet column and LONG LEAD against the threshold the script gives.
 */
import { DEFAULT_SETTINGS, type BimElement, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { cost, defineScript, documents, equipment, kitDeclarations, parts, runScript, schedule, searchReference, sliceModel, units, type BillOfMaterials } from "../src";

const FEATURES = Object.values(PROTOCOL_FEATURES);

function baseModel(): ModelState {
  const level = { id: "L1", version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 } as unknown as BimElement;
  return { modelId: "bill-of-materials-kit", revision: 1 as Revision, elements: { L1: level }, connections: [], settings: DEFAULT_SETTINGS };
}

type Ctx = Parameters<Parameters<typeof defineScript>[0]["run"]>[0];

function placeTypes(ctx: Ctx): void {
  const board = parts.part("Switchboard", { category: "electrical_equipment", type: "800 A" });
  board.box({ length: units.mm(1500), width: units.mm(600), height: units.mm(2200) });
  board.param("manufacturer", { label: "Manufacturer", value: "Example Electric" });
  board.param("model_number", { label: "Model / series", value: "SB-800" });
  board.param("cut_sheet", { label: "Manufacturer literature", value: "https://example.com/sb-800.pdf" });
  const fan = parts.part("Exhaust fan", { category: "mechanical_equipment", type: "Generic" });
  fan.box({ length: units.mm(600), width: units.mm(600), height: units.mm(400) });
  ctx.edit({ type: "save_part_types", types: [{ typeId: "t.board", definition: board.build() }, { typeId: "t.fan", definition: fan.build() }] });
  equipment.place(ctx, { level: "L1", type: "t.board", at: { x: units.mm(0), y: units.mm(0) }, mark: "SB-1" });
  equipment.place(ctx, { level: "L1", type: "t.board", at: { x: units.mm(3000), y: units.mm(0) }, mark: "SB-2" });
  equipment.place(ctx, { level: "L1", type: "t.fan", at: { x: units.mm(0), y: units.mm(4000) }, mark: "EF-1" });
}

async function run(body: (ctx: Ctx) => void, reads: Parameters<typeof defineScript>[0]["reads"] = { all: true }) {
  const script = defineScript({ kind: "layout", reads, parameters: {}, run: (ctx) => body(ctx) });
  return runScript(script, { slice: sliceModel(baseModel(), reads, [], FEATURES), values: {}, scriptHash: "sha256:bill-of-materials-kit" });
}

describe("bill of materials in the kit (#2285)", () => {
  it("reads the bill and prints the same rows in a live schedule", async () => {
    let bill: BillOfMaterials | undefined;
    let rows: ReturnType<typeof documents.scheduleRows> | undefined;
    await run((ctx) => {
      placeTypes(ctx);
      expect(parts.setLeadTime(ctx, "SB-1", { weeks: 30, source: "Quote Q-100", basis: "selected" })).toEqual({ typeId: "t.board" });
      bill = schedule.billOfMaterials(ctx, { longLeadOver: { weeks: 12 } });
      const view = documents.billOfMaterialsSchedule(ctx, { longLeadOver: { weeks: 12 }, id: "view-bom" });
      rows = documents.scheduleRows(ctx, view);
    });
    expect(bill!.rows.map((r) => [r.family, r.quantity, r.product, r.leadTime?.weeks ?? null, r.longLead])).toEqual([
      ["Exhaust fan", 1, "Generic, not selected", null, false],
      ["Switchboard", 2, "Example Electric SB-800", 30, true],
    ]);
    expect(bill!.notSelected).toEqual(["t.fan"]);
    const printed = rows!.rows.map((r) => r.display);
    expect(printed).toEqual([
      expect.objectContaining({ family: "Exhaust fan", product: "Generic, not selected", count: "1 ea", long_lead: "" }),
      expect.objectContaining({ family: "Switchboard", product: "Example Electric", model: "SB-800", "own.cut_sheet": "https://example.com/sb-800.pdf", "own.lead_time_weeks": "30", "own.lead_time_source": "Quote Q-100", long_lead: "LONG LEAD", count: "2 ea" }),
    ]);
  });

  it("counts only what the job builds, in the read and the schedule alike", async () => {
    let bill: BillOfMaterials | undefined;
    let rows: ReturnType<typeof documents.scheduleRows> | undefined;
    await run((ctx) => {
      placeTypes(ctx);
      const sb1 = ctx.model.ofKind("part").find((p) => p.mark === "SB-1")!.id;
      ctx.edit({ type: "set_element_phases", ids: [sb1], phaseCreated: "phase-existing" });
      bill = schedule.billOfMaterials(ctx);
      rows = documents.scheduleRows(ctx, documents.billOfMaterialsSchedule(ctx, { id: "view-bom" }));
    });
    expect(bill!.rows.map((r) => [r.family, r.quantity])).toEqual([["Exhaust fan", 1], ["Switchboard", 1]]);
    expect([bill!.existing.partIds.length, bill!.existing.segmentIds.length]).toEqual([1, 0]);
    expect(rows!.rows.map((r) => [r.display.family, r.display.count])).toEqual([["Exhaust fan", "1 ea"], ["Switchboard", "1 ea"]]);
  });

  it("keeps empty and blank family selections empty even before any lead times exist", async () => {
    await run((ctx) => {
      placeTypes(ctx);
      for (const [i, families] of [[], ["  "], [" switchboard "]].entries()) {
        const input = { families, longLeadOver: { weeks: 12 } };
        const view = documents.billOfMaterialsSchedule(ctx, { ...input, id: "bill-" + i, name: "Bill " + i });
        const rows = documents.scheduleRows(ctx, view).rows;
        expect(rows.map(r => r.display.family)).toEqual(schedule.billOfMaterials(ctx, input).rows.map(r => r.family));
        expect(rows).toHaveLength(i === 2 ? 1 : 0);
        if (rows.length) expect(rows[0]!.display.long_lead).toBe("");
      }
    });
  });

  it("refuses a lead time with no source", async () => {
    await expect(run((ctx) => {
      placeTypes(ctx);
      parts.setLeadTime(ctx, "t.board", { weeks: 30, source: "" });
    })).rejects.toThrow(/parts\.setLeadTime: Switchboard 800 A: a lead time needs its source/);
  });

  it("refuses to read the bill without every part, type and submittal", async () => {
    await expect(run((ctx) => {
      schedule.billOfMaterials(ctx);
    }, { kinds: ["part"] })).rejects.toThrow(/add "part_type", "submittal" to reads\.kinds/);
  });

  it("is in the reference and the declarations", () => {
    const decl = kitDeclarations();
    expect(decl).toContain("billOfMaterials(ctx: ScriptContext, options?: BillOfMaterialsReadOptions): BillOfMaterials");
    expect(decl).toContain("setLeadTime(ctx: ScriptContext, partTypeRef: string, input: LeadTimeInput)");
    expect(decl).toContain("export interface BillOfMaterialsRow");
    const hits = searchReference("bill of materials long lead").map((h) => h.name);
    expect(hits).toEqual(expect.arrayContaining(["schedule.billOfMaterials"]));
  });
});

describe("whole packs from the bill of materials", () => {
  const board = { typeId: "t.board", perPack: 4, source: "Example carton" };
  it("rounds once per type, keeps selection and reports both sides of missing coverage", async () => {
    await run((ctx) => {
      placeTypes(ctx);
      const result = cost.purchasePacks(ctx, { products: [
        { ...board, spares: 4, onHand: 1 },
        { ...board, typeId: "no-placements", spares: 2 },
      ] });
      expect(result.rows).toMatchObject([{
        typeId: "t.board", placed: 2, spares: 4, onHand: 1, shortfall: 5, packs: 2, ordered: 8,
        overage: 3, source: "Example carton", product: "Example Electric SB-800", selectionState: "selected",
      }]);
      expect(result.rows[0]?.partIds).toHaveLength(2);
      expect(result.unordered).toEqual(["t.fan"]);
      expect(result.unused).toEqual(["no-placements"]);
      const fan = cost.purchasePacks(ctx, { products: [{ ...board, typeId: "t.fan", onHand: 5 }] });
      expect(fan.rows).toMatchObject([{ selectionState: "generic", shortfall: 0, packs: 0, ordered: 0, overage: 0 }]);
    });
  });

  it("recounts after a phase change, excluding existing parts even from the spare calculation", async () => {
    await run((ctx) => {
      placeTypes(ctx);
      const read = () => cost.purchasePacks(ctx, { products: [{ ...board, spares: 3 }] });
      expect(read().rows[0]).toMatchObject({ placed: 2, packs: 2 });
      const ids = ctx.model.ofKind("part").filter((p) => p.typeId === board.typeId).map((p) => p.id);
      ctx.edit({ type: "set_element_phases", ids: ids.slice(0, 1), phaseCreated: "phase-existing" });
      expect(read().rows[0]).toMatchObject({ placed: 1, packs: 1, overage: 0 });
      ctx.edit({ type: "set_element_phases", ids: ids.slice(1), phaseCreated: "phase-existing" });
      expect(read()).toMatchObject({ rows: [], unused: [board.typeId] });
    });
  });

  it("refuses a partial model, typos, conflicting sizes and unsafe counts", async () => {
    await expect(run((ctx) => cost.purchasePacks(ctx, { products: [board] }), { kinds: ["part"] })).rejects.toThrow(/all: true/);
    await run((ctx) => {
      placeTypes(ctx);
      const read = (...products: (typeof board & { spares?: number; onHand?: number })[]) => cost.purchasePacks(ctx, { products });
      const typo = { ...board, onhand: 2 };
      expect(() => read(typo)).toThrow(/onHand/);
      expect(() => read()).toThrow(/at least one/);
      expect(() => read(board, board)).toThrow(/only one/);
      expect(() => read({ ...board, source: " " })).toThrow(/source/);
      expect(() => read({ ...board, perPack: 0 })).toThrow(/perPack/);
      expect(() => read({ ...board, spares: 1.5 })).toThrow(/spares/);
      expect(() => read({ ...board, onHand: -1 })).toThrow(/onHand/);
      expect(() => read({ ...board, spares: Number.MAX_SAFE_INTEGER })).toThrow(/count with spares/);
      expect(() => read({ ...board, spares: Number.MAX_SAFE_INTEGER - 2 })).toThrow(/ordered count/);
    });
  });

  it("exposes a typed, searchable script helper", () => {
    expect(kitDeclarations()).toContain("purchasePacks(ctx: ScriptContext, spec: PurchasePacksSpec): PurchasePackTakeoff");
    expect(searchReference("whole boxes stock on hand").map((hit) => hit.name)).toContain("cost.purchasePacks");
  });
});
