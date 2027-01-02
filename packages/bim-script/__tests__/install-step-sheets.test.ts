/** @jest-environment node */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { INSTALL_SEQUENCE_SHEET } from "@permitzip/bim-kernel/calc-sheets";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, documents, equipment, parts, runScript, sliceModel, units, type ScriptContext } from "../src";

const blank: ModelState = { modelId: "step-pages", revision: 1 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };

async function run(body: (ctx: ScriptContext) => void, areaOnly = false) {
  const reads = { all: true } as const;
  const script = defineScript({ kind: "layout", reads, parameters: {}, run: body });
  const slice = sliceModel(blank, reads, [], Object.values(PROTOCOL_FEATURES));
  const result = await runScript(script, { slice: areaOnly ? { ...slice, areaOnly } : slice, values: {}, scriptHash: "sha256:step-pages" });
  return result.kind === "edits" ? result.batches.flatMap((b) => b.commands) : [];
}

function fixture(ctx: ScriptContext) {
  const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
  const part = parts.part("Panel", { category: "generic", type: "Oak" });
  part.box({ length: units.mm(1000), width: units.mm(400), height: units.mm(100) });
  ctx.edit({ type: "save_part_types", types: [{ typeId: "example.panel", definition: part.build() }] });
  const place = (height: number, x = 0) => equipment.place(ctx, {
    level, type: "example.panel", at: { x: units.mm(x), y: units.mm(0) }, height: units.mm(height),
  }).id;
  const base = place(0), top = place(900), neighbor = place(400), outside = place(400, 8000);
  return { base, top, neighbor, outside, spec: {
    assembly: "Stand", members: [base, top], numbers: [" A-1 ", "A-2"],
    steps: [{ title: "Base", elements: [base], note: "Level the base." }, { title: "Top", elements: [top], checkpoint: { label: "Top secure" } }],
  } };
}

it("fits large, isolated live step views to the same frame and turns toward the work", async () => {
  const commands = await run((ctx) => {
    const { base, top, neighbor, outside, spec } = fixture(ctx);
    const guide = documents.installStepSheets(ctx, { ...spec, lookFrom: ["south_east", "north_west"] });
    expect(guide.pages.map((p) => p.number)).toEqual(["A-1", "A-2"]);
    expect(guide.scale).toBeLessThan(12);
    const [first, second] = guide.pages.map((p) => documents.viewSettings(ctx, p.viewId));
    expect(first?.hiddenElementIds.slice().sort()).toEqual([top, neighbor].sort());
    expect(first?.hatchedElementIds).toEqual([base]);
    expect(second?.hiddenElementIds).toEqual([neighbor]);
    expect(second?.hiddenElementIds).not.toContain(outside);
    expect(second?.halftoneElementIds).toEqual([base]);
    expect(second?.hatchedElementIds).toEqual([top]);
  });
  expect(commands.filter((c) => c.type === "create_3d_view").map((c) => c.lookFrom)).toEqual(["south_east", "north_west"]);
  const centers = commands.filter((c) => c.type === "place_viewport").map((c) => c.center);
  expect(centers).toHaveLength(2);
  expect(centers[0]).toEqual(centers[1]);
  const blocks = commands.filter((c) => c.type === "add_field_block");
  expect(blocks.map((c) => c.block.calc?.options?.pageStep)).toEqual([1, 2]);
  expect(blocks[1]?.block.graphics?.textSizeMm).toBeGreaterThan(3);
});

it("refuses malformed page lists, empty views and small sheets, rolling back even a late view collision", async () => {
  const commands = await run((ctx) => {
    const { spec } = fixture(ctx);
    ctx.edit({ type: "create_sheet", sheetId: "old", name: "Existing", number: "B-1" });
    ctx.edit({ type: "create_3d_view", viewId: "old-3d", name: "A-2 step 2: Top" });
    for (const numbers of [["A"], ["A", ""], ["A", " a "], ["A", "b-1"], new Array<string>(2)]) {
      expect(() => documents.installStepSheets(ctx, { ...spec, numbers })).toThrow(/sheet/);
    }
    expect(() => documents.installStepSheets(ctx, { ...spec, lookFrom: ["north_east"] })).toThrow(/lookFrom/);
    expect(() => documents.installStepSheets(ctx, { ...spec, titleBlock: "iso_a4_mutinybim" })).toThrow(/space/);
    expect(() => documents.installStepSheets(ctx, { ...spec, steps: [spec.steps[0]!, { title: "Gone", elements: ["absent"] }] })).toThrow(/Step 2.*printable/);
    const missing = Array.from({ length: 45 }, (_, i) => `gone-${i}`);
    expect(() => documents.installStepSheets(ctx, { ...spec, members: [...spec.members, ...missing], titleBlock: "ansi_b_mutinybim" })).toThrow(/does not fit/);
    expect(() => documents.installStepSheets(ctx, spec)).toThrow();
    documents.installStepSheets(ctx, { ...spec, numbers: ["A-1", "A-3"], titleBlock: "ansi_b_mutinybim" });
  });
  expect(commands.filter((c) => c.type === "create_sheet").map((c) => c.number)).toEqual(["B-1", "A-1", "A-3"]);
  expect(commands.filter((c) => c.type === "place_viewport")).toHaveLength(2);
});

it("requires the entire model and validates the stored page selector", async () => {
  const spec = { assembly: "Panels", members: ["p"], steps: [{ title: "Fix", elements: ["p"] }], numbers: ["A"] };
  await expect(run((ctx) => { documents.installStepSheets(ctx, spec); }, true)).rejects.toThrow(/whole model/);
  for (const pageStep of [0, 1.5, 2, "1"]) {
    const options = { assembly: "Panels", members: "p", steps: 1, "step1.title": "Fix", "step1.elements": "p", pageStep };
    expect(INSTALL_SEQUENCE_SHEET.build(blank, { options })).toMatchObject({ refused: expect.stringMatching(/pageStep/) });
  }
});
