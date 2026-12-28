/** @jest-environment node */
import { asRevision, CATEGORY_OVERRIDES_FEATURE, DEFAULT_SETTINGS, executeCommand, viewElementDisplay, withUpgradePolicy, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { installedFirstPartyPacks } from "@permitzip/bim-pack";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { PackSet } from "@permitzip/bim-kernel/packs";
import { planStructuralSheetSet, structureOnlyCategoryOverrides } from "@permitzip/bim-pack-structural";
import { defineScript, runScript, sliceModel, structural, type StructuralSheetSetSpec } from "../src";
import example from "../examples/structural-sheet-set";

const levels = [
  { id: "r", name: "Roof", elevationMm: 8000 },
  { id: "f", name: "Level 1", elevationMm: 0 },
  { id: "l2", name: "Level 2", elevationMm: 4000 },
];

describe("structural sheet order", () => {
  it("reads notes, 3D, plans upward, elevations, foundations, masonry, CFS, then steel from the base up", () => {
    const set = planStructuralSheetSet({ levels, materials: ["steel", "cfs", "cmu"] });
    expect(set.map((s) => `${s.number} ${s.name}`)).toEqual([
      "S-001 GENERAL NOTES",
      "S-002 OVERALL 3D VIEW",
      "S-101 FOUNDATION PLAN",
      "S-102 LEVEL 2 FRAMING PLAN",
      "S-103 ROOF FRAMING PLAN",
      "S-201 FRAME ELEVATIONS",
      "S-301 TYPICAL FOUNDATION DETAILS",
      "S-302 FOUNDATION DETAILS AND SCHEDULES",
      "S-401 TYPICAL CMU DETAILS AND SCHEDULES",
      "S-421 TYPICAL COLD-FORMED STEEL DETAILS",
      "S-501 STEEL COLUMN DETAILS AND BASE PLATE SCHEDULE",
      "S-502 TYPICAL CONNECTION DETAILS",
      "S-521 LEVEL 2 FRAMING SECTIONS AND DETAILS",
      "S-522 ROOF FRAMING SECTIONS AND DETAILS",
    ]);
  });

  it("repeats each plan per segment and numbers extra general notes before the 3D view", () => {
    const set = planStructuralSheetSet({ levels: levels.slice(1, 2), materials: [], areas: ["Area A", "Area B"], generalNotesSheets: 3 });
    expect(set.slice(0, 6).map((s) => `${s.number} ${s.name}`)).toEqual([
      "S-001 GENERAL NOTES",
      "S-002 GENERAL NOTES",
      "S-003 GENERAL NOTES",
      "S-004 OVERALL 3D VIEW",
      "S-101 FOUNDATION PLAN - AREA A",
      "S-102 FOUNDATION PLAN - AREA B",
    ]);
  });

  it("hides everything but the structure, keeping floors and structural walls", () => {
    const overrides = structureOnlyCategoryOverrides();
    expect(overrides["arch.wall"]?.visible ?? overrides.walls?.visible).toBe(false);
    expect(overrides["struct.wall"]?.visible).toBe(true);
    expect(overrides.duct?.visible).toBe(false);
    expect(overrides["arch.slab"]?.visible).not.toBe(false);
    expect(overrides["struct.column"]?.visible).not.toBe(false);
    expect(Object.keys(overrides).length).toBeLessThanOrEqual(500);
  });

  it("creates the set once, with a structure-only 3D view on the overall sheet", async () => {
    const empty: ModelState = { modelId: "m-sheet-set", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const packs = PackSet.create([...installedFirstPartyPacks()]);
    const run = async (model: ModelState) => {
      const output = await runScript(example, { slice: sliceModel(model, example.manifest.reads, [], [...SERVER_FEATURES, CATEGORY_OVERRIDES_FEATURE]), values: {}, scriptHash: "sha256:sheet-set", packs });
      if (output.kind !== "edits") throw new Error(output.kind);
      let next = model;
      for (const batch of output.batches) {
        const result = withUpgradePolicy(() => true, () => executeCommand(next, batch));
        if (!result.ok) throw new Error(result.error.message);
        next = result.model;
      }
      return next;
    };
    const model = await run(empty);
    const all = Object.values(model.elements);
    const sheets = all.filter((e): e is Extract<BimElement, { kind: "sheet" }> => e.kind === "sheet");
    expect(sheets.map((s) => s.number)).toContain("S-521");
    const view = all.find((e): e is Extract<BimElement, { kind: "view" }> => e.kind === "view" && e.viewType === "three_d");
    expect(view?.name).toBe("3D Structural View");
    const column = all.find((e) => e.kind === "column");
    if (!view || !column) throw new Error("no 3D view or column");
    expect(viewElementDisplay(model, null, view)(column).visible).toBe(true);
  });

  describe("refuses before changing the model", () => {
    const level = (id: string, name: string, elevationMm: number) => ({ id, version: 1, authoredRev: {}, kind: "level", name, elevationMm }) as unknown as BimElement;
    const model: ModelState = {
      modelId: "m-sheet-set-refusals", revision: asRevision(1), connections: [], settings: DEFAULT_SETTINGS,
      // The grid is here so that a read without it is a partial one.
      elements: { f: level("f", "Foundation", 0), r: level("r", "Roof", 4000), g: { id: "g", version: 1, authoredRev: {}, kind: "grid", label: "A", start: { x: 0, y: 0 }, end: { x: 1000, y: 0 } } as unknown as BimElement },
    };
    /** What the script caught, and how many edits it left behind. */
    const attempt = async (spec: StructuralSheetSetSpec, reads: Parameters<typeof defineScript>[0]["reads"] = { levels: true, kinds: ["sheet", "view", "viewport", "slab"] }) => {
      const script = defineScript({
        kind: "layout",
        reads,
        parameters: {},
        run(ctx) {
          try {
            structural.sheetSet(ctx, spec);
          } catch (error) {
            ctx.report("refused", error instanceof Error ? error.message : String(error));
          }
        },
      });
      const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], [...SERVER_FEATURES, CATEGORY_OVERRIDES_FEATURE]), values: {}, scriptHash: "sha256:sheet-set-refusal", packs: PackSet.create([...installedFirstPartyPacks()]) });
      return { report: JSON.stringify(output.report), edits: "batches" in output ? output.batches.flatMap((b) => b.commands).length : 0 };
    };

    it("an unknown level", async () => {
      const result = await attempt({ levels: ["Foundtion", "Roof"] });
      expect(result.report).toContain('no level has the id or name \\"Foundtion\\"');
      expect(result.edits).toBe(0);
    });

    it("a title refused after the first sheets were staged", async () => {
      const result = await attempt({ areas: ["A".repeat(201)] });
      expect(result.report).toContain("Sheet name");
      expect(result.edits).toBe(0);
    });

    it("a read that can't show which sheet numbers are taken", async () => {
      const result = await attempt({}, { levels: true });
      expect(result.report).toContain("needs every sheet");
      expect(result.edits).toBe(0);
    });
  });
});
