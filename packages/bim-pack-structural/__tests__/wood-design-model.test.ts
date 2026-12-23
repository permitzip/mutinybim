/**
 * @jest-environment node
 *
 * Wood design against a framed wall in a model: geometry read from the
 * framing in model units, designs saved as records the command re-runs,
 * stale designs when the framing changes, an explicit action that writes a
 * selected header size into the framing (keeping engineer overrides and
 * member ids) and the calc sheet. The review check runs on Showcase S-608
 * (packages/bim-first-party/__tests__/showcase-wood-design-s608.test.ts).
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, KINDS_ADDON_OWNED_FEATURE, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, executeCommand, GEOMETRY_SOLID_PROGRAM_2_FEATURE, PARTS_PACK_VALUES_FEATURE, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { building, defineScript, runScript, sliceModel, structural, units, type ScriptContext, type ScriptOutput, type WallHeaderDesignInfo, type WallStudDesignInfo, type WoodDesignRecordInfo } from "@permitzip/bim-script";
import { readFramingSettings, SAMPLE_SAWN_VALUES, SAVE_WOOD_DESIGN, wallFramingOf, woodDesignRecordId, woodDesignRecords, woodDesignSheetSpec } from "../src";

installFirstPartyAddOns();

// What a current model server takes: drawn elements, values, saved parts, and records of a pack's own kind (the design records).
const FEATURES: string[] = [ELEMENTS_CREATE_FEATURE, ELEMENTS_CORE_FEATURE, GEOMETRY_SOLID_PROGRAM_2_FEATURE, PARTS_PACK_VALUES_FEATURE, KINDS_ADDON_OWNED_FEATURE];
const { ft, in: inch, mm } = units;

const empty = (): ModelState => ({ modelId: "wood-design", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

function apply(model: ModelState, cmds: readonly Command[]): ModelState {
  let cur = model;
  withUpgradePolicy(() => true, () => {
    for (const cmd of cmds) {
      const res = executeCommand(cur, cmd);
      if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
      cur = { ...res.model, revision: (cur.revision + 1) as Revision };
    }
  });
  return cur;
}

async function run(model: ModelState, body: (ctx: ScriptContext) => void): Promise<{ readonly output: ScriptOutput; readonly model: ModelState }> {
  const script = defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run: body });
  const slice = sliceModel(model, script.manifest.reads, [], FEATURES);
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:wood-design" }));
  return { output, model: output.kind === "edits" ? apply(model, output.batches) : model };
}

const report = <T,>(output: ScriptOutput, label: string): T => {
  const row = output.report?.find((r) => r.label === label);
  if (!row) throw new Error(`Missing report row '${label}': ${JSON.stringify(output)}`);
  return row.value as T;
};

/** A 20 ft 2x6 bearing wall, 9 ft tall, two top plates, one jack each side; a 4 ft window with its head at 7 ft. */
async function framedWall(): Promise<ModelState> {
  const { output, model } = await run(empty(), (ctx) => {
    const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const wall = building.wall(ctx, { level: l1, from: { x: ft(0), y: ft(0) }, to: { x: ft(20), y: ft(0) }, thickness: inch(5.5), height: ft(9) });
    building.wallOpening(ctx, { id: "N1", wall, along: ft(10), sill: inch(36), width: ft(4), height: ft(4), mark: "N1" });
    building.wallOpening(ctx, { id: "D1", wall, along: ft(3), sill: mm(0), width: ft(3), height: inch(80), mark: "D1" });
    ctx.report("wall", wall);
    structural.frameWall(ctx, { wall, id: "F1", studSize: "2x6", studSpacing: inch(16), topPlates: 2, bearing: "bearing", headerSize: "2-2x10", jacksPerSide: 1, openings: { D1: { jacksPerSide: 2 } } });
  });
  W = report<string>(output, "wall");
  return model;
}
/** The wall's id, from the last framedWall(). */
let W = "";

/** The engineer's header inputs: loads, CD, own weight, bracing, limits, plies and sample values. No geometry. */
const LOADS = {
  plies: [2],
  value_sets: [SAMPLE_SAWN_VALUES],
  support: "simply_supported",
  dead_plf: 200,
  live_plf: 450,
  load_duration_factor: 1.15,
  self_weight: { density_pcf: 35 },
  compression_edge: "continuously_braced",
  live_deflection_limit: 360,
  total_deflection_limit: 240,
} as const;

const STUD_LOADS = { values: SAMPLE_SAWN_VALUES, ke: 1, weak_axis: "braced_by_sheathing", dead_lbf: 400, live_lbf: 900, load_duration_factor: 1.15, bending: "none", plate_values: "same_as_stud", bearing_clear_of_plate_end: true } as const;

const designs = async (model: ModelState) => report<readonly WoodDesignRecordInfo[]>((await run(model, (ctx) => ctx.report("designs", structural.woodDesigns(ctx, "F1")))).output, "designs");

async function savedHeader(model: ModelState, extra: Record<string, unknown> = {}): Promise<{ model: ModelState; design: WallHeaderDesignInfo }> {
  const { output, model: next } = await run(model, (ctx) => {
    const design = structural.designWallHeader(ctx, { framing: "F1", opening: "N1", ...LOADS, ...extra });
    ctx.report("design", design);
    structural.saveWoodDesign(ctx, design, { revision: "A", savedAt: "2026-12-23" });
  });
  return { model: next, design: report<WallHeaderDesignInfo>(output, "design") };
}

describe("wood design from the framing", () => {
  it("reads a header's geometry from the framing in inches and selects a size (hand-worked: 2-2x8)", async () => {
    const model = await framedWall();
    const { output } = await run(model, (ctx) => ctx.report("design", structural.designWallHeader(ctx, { framing: "F1", opening: "N1", ...LOADS })));
    const d = report<WallHeaderDesignInfo>(output, "design");
    // 4 ft window = 48 in; one 2x6 jack each side = 1.5 in bearing; 108 in wall less 3 in plates = 105, head at 84: 21 in room; wall depth 5.5 in.
    expect(d.input).toMatchObject({ clear_span_in: 48, bearing_length_in: 1.5, max_depth_in: 21, max_breadth_in: 5.5, mark: "N1 header" });
    expect(d.currentSize).toBe("2-2x10");
    expect(d.jacksPerSide).toBe(1);
    expect(d.status).toBe("selected");
    expect(d.selected).toBe("2-2x6");
    expect(d.framingSize).toBe("2-2x6");
    expect(d.woodBeamInputs).toMatchObject({ material: "sawn_lumber", plies: 2, depth_in: 5.5, span_ft: 49.5 / 12, bearing_length_in: 1.5 });
  });

  it("refuses geometry the framing gives, an opening with no jacks, and a missing opening", async () => {
    const model = await framedWall();
    await expect(run(model, (ctx) => { structural.designWallHeader(ctx, { framing: "F1", opening: "N1", ...LOADS, clear_span_in: 30 }); })).rejects.toThrow(/leave out clear_span_in/);
    await expect(run(model, (ctx) => { structural.designWallHeader(ctx, { framing: "F1", opening: "nope", ...LOADS }); })).rejects.toThrow(/no opening nope/);
    const noJacks = (await run(model, (ctx) => { structural.frameWall(ctx, { wall: W, openings: { N1: { jacksPerSide: 0 } } }); })).model;
    await expect(run(noJacks, (ctx) => { structural.designWallHeader(ctx, { framing: "F1", opening: "N1", ...LOADS }); })).rejects.toThrow(/no jack studs/);
  });

  it("reports an incomplete design and refuses to save it", async () => {
    const model = await framedWall();
    const { output } = await run(model, (ctx) => { const { dead_plf: _d, ...noDead } = LOADS; ctx.report("design", structural.designWallHeader(ctx, { framing: "F1", opening: "N1", ...noDead })); });
    const d = report<WallHeaderDesignInfo>(output, "design");
    expect(d.status).toBe("incomplete");
    expect(d.selected).toBeNull();
    expect(d.missing.join(" ")).toMatch(/dead_plf/);
    await expect(run(model, (ctx) => { structural.saveWoodDesign(ctx, d, { revision: "A" }); })).rejects.toThrow(/incomplete/);
  });

  it("saves a design whose result the command works out itself, and refuses geometry that differs from the framing", async () => {
    const { model } = await savedHeader(await framedWall());
    const [r] = woodDesignRecords(model.elements, "F1");
    expect(r).toMatchObject({ id: woodDesignRecordId("F1", "N1"), member: "header", openingId: "N1", status: "selected", selected: "2-2x6", framingSize: "2-2x6", revision: "A" });
    const tampered = { ...r!.input, clear_span_in: 30 };
    expect(() => apply(model, [{ type: SAVE_WOOD_DESIGN, id: "x", framingId: "F1", openingId: "N1", member: "header", input: tampered, savedAt: "t", revision: "B" } as unknown as Command])).toThrow(/differ from the framing/);
    const list = await designs(model);
    expect(list[0]).toMatchObject({ stale: false, applied: false, currentSize: "2-2x10" });
  });

  it("applies the selected size to the framing on request only, keeping the other overrides and the header member ids", async () => {
    const { model } = await savedHeader(await framedWall());
    const before = wallFramingOf(model.elements, model.elements.F1!)!;
    const headerIds = before.members.filter((m) => m.role === "header" && m.openingId === "N1").map((m) => m.id);
    // Saving did not change the framing.
    expect(readFramingSettings(model.elements.F1!).settings.openings.N1?.headerSize).toBeUndefined();
    const { output, model: applied } = await run(model, (ctx) => ctx.report("apply", structural.applyHeaderDesign(ctx, "F1", "N1")));
    expect(report<{ changed: boolean; size: string }>(output, "apply")).toEqual({ changed: true, size: "2-2x6" });
    const after = wallFramingOf(applied.elements, applied.elements.F1!)!;
    expect(after.members.filter((m) => m.role === "header" && m.openingId === "N1").map((m) => [m.id, m.size])).toEqual(headerIds.map((id) => [id, "2x6"]));
    const openings = readFramingSettings(applied.elements.F1!).settings.openings;
    expect(openings.N1).toEqual({ headerSize: "2-2x6" });
    expect(openings.D1).toEqual({ jacksPerSide: 2 });
    // The other opening keeps the wall's header.
    expect(after.members.find((m) => m.role === "header" && m.openingId === "D1")?.size).toBe("2x10");
    expect((await designs(applied))[0]).toMatchObject({ stale: false, applied: true, currentSize: "2-2x6" });
  });

  it("does not overwrite a header size the engineer set by hand unless told to", async () => {
    const { model } = await savedHeader(await framedWall());
    const manual = (await run(model, (ctx) => { structural.frameWall(ctx, { wall: W, openings: { N1: { headerSize: "2-2x12", jacksPerSide: 1 }, D1: { jacksPerSide: 2 } } }); })).model;
    await expect(run(manual, (ctx) => { structural.applyHeaderDesign(ctx, "F1", "N1"); })).rejects.toThrow(/2-2x12 set by hand/);
    expect((await designs(manual))[0]).toMatchObject({ stale: false, applied: false, currentSize: "2-2x12" });
    const replaced = (await run(manual, (ctx) => { structural.applyHeaderDesign(ctx, "F1", "N1", { replaceOverride: true }); })).model;
    expect(readFramingSettings(replaced.elements.F1!).settings.openings.N1).toEqual({ headerSize: "2-2x6", jacksPerSide: 1 });
  });

  it("marks a design stale when the framing changes, and refuses to apply it", async () => {
    const { model } = await savedHeader(await framedWall());
    // Widen the window: delete and recreate it, as a person does through the script API.
    const wider = (await run(model, (ctx) => {
      ctx.edit({ type: "delete_elements", ids: ["N1"], policy: "disconnect" } as Command);
      building.wallOpening(ctx, { id: "N1", wall: W, along: ft(10), sill: inch(36), width: ft(5), height: ft(4), mark: "N1" });
    })).model;
    const [d] = await designs(wider);
    expect(d?.stale).toBe(true);
    expect(d?.staleReasons.join(" ")).toMatch(/clear_span_in was 48, now 60/);
    await expect(run(wider, (ctx) => { structural.applyHeaderDesign(ctx, "F1", "N1"); })).rejects.toThrow(/stale/);
    // Two more jacks per side change the bearing: stale too.
    const jacks = (await run(model, (ctx) => { structural.frameWall(ctx, { wall: W, openings: { N1: { jacksPerSide: 2 }, D1: { jacksPerSide: 2 } } }); })).model;
    expect((await designs(jacks))[0]?.staleReasons.join(" ")).toMatch(/bearing_length_in was 1.5, now 3/);
  });

  it("saves a design where no size passes, and has nothing to apply", async () => {
    const { model, design } = await savedHeader(await framedWall(), { max_depth_in: undefined, live_plf: 6000 });
    expect(design.status).toBe("none_passes");
    expect(woodDesignRecords(model.elements, "F1")[0]?.status).toBe("none_passes");
    await expect(run(model, (ctx) => { structural.applyHeaderDesign(ctx, "F1", "N1"); })).rejects.toThrow(/nothing to apply/);
  });

  it("checks the framing's common studs with their length from the framing, and saves the check", async () => {
    const model = await framedWall();
    const { output, model: saved } = await run(model, (ctx) => {
      const d = structural.designWallStud(ctx, { framing: "F1", ...STUD_LOADS });
      ctx.report("stud", d);
      structural.saveWoodDesign(ctx, d, { revision: "A" });
    });
    const d = report<WallStudDesignInfo>(output, "stud");
    // 108 in wall, one bottom plate and two top plates of 1.5 in: 103.5 in studs.
    expect(d.input).toMatchObject({ nominal: "2x6", length_in: 103.5 });
    expect(d.spacingIn).toBe(16);
    expect(d.status).toBe("passes");
    expect(d.size).toBe("2x6");
    expect(woodDesignRecords(saved.elements, "F1")[0]).toMatchObject({ member: "stud", openingId: null, status: "passes" });
    await expect(run(model, (ctx) => { structural.designWallStud(ctx, { framing: "F1", ...STUD_LOADS, length_in: 90 }); })).rejects.toThrow(/leave out length_in/);
    const { output: wind } = await run(model, (ctx) => ctx.report("stud", structural.designWallStud(ctx, { framing: "F1", ...STUD_LOADS, bending: "wind" })));
    expect(report<WallStudDesignInfo>(wind, "stud").missing.join(" ")).toMatch(/NDS 3.9/);
  });

  it("prints a saved design as a calc sheet, and says STALE once the framing changes", async () => {
    const { model } = await savedHeader(await framedWall());
    const spec = withModelStatePacks(model, () => woodDesignSheetSpec(model, { subjectId: "F1" as never, options: { opening: "N1" } }));
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.title).toBe("Header design N1 header: 2-2x6");
    expect(spec.sections?.[1]?.rows.map((r) => [r[0], r[1]])).toEqual([["2-2x6", "PASSES"], ["2-2x8", "PASSES"], ["2-2x10", "PASSES"], ["2-2x12", "PASSES"]]);
    expect(spec.citations.some((c) => c.section === "Needs licensed review")).toBe(true);
    const moved = (await run(model, (ctx) => { structural.frameWall(ctx, { wall: W, topPlates: 1 }); })).model;
    const stale = withModelStatePacks(moved, () => woodDesignSheetSpec(moved, { subjectId: "F1" as never, options: { opening: "N1" } }));
    if ("refused" in stale) throw new Error(stale.refused);
    expect(stale.title).toMatch(/STALE design/);
    const none = woodDesignSheetSpec(model, { subjectId: "F1" as never });
    expect("refused" in none && none.refused).toMatch(/no saved stud design/);
  });
});
