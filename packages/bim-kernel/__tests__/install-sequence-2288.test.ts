/**
 * @jest-environment node
 *
 * #2288: an assembly's install sequence read against the model. Each step's
 * parts list, and every thing that doesn't add up reported, never dropped:
 * a step element that isn't a member, a member no step names, one named
 * twice, one not in the model, one whose quantity can't be read. The block's
 * options round-trip, and what can't be stored is refused in words.
 */
import { DEFAULT_SETTINGS, type BimElement, type ModelState, type Revision } from "../src";
import {
  INSTALL_SEQUENCE_MAX_STEPS, INSTALL_SEQUENCE_OPTION_CHARS, INSTALL_SEQUENCE_SHEET_ID,
  calcSheetTemplate, installSequenceCheckRows, installSequenceInputFromOptions, installSequenceOf, installSequenceProblem,
  installSequenceSheetOptions, installSequenceSheetSpec, type InstallSequenceInput,
} from "../src/calc-sheets";

const el = (e: Record<string, unknown>) => ({ version: 1, authoredRev: {}, ...e }) as unknown as BimElement;
const IN = 25.4;
function model(extra: BimElement[] = [], drop: string[] = []): ModelState {
  const elements: Record<string, BimElement> = {};
  for (const e of [
    el({ id: "t.unit", kind: "part_type", definition: { familyName: "Rooftop unit", typeName: "6 ton" } }),
    el({ id: "t.curb", kind: "part_type", definition: { familyName: "Roof curb", typeName: "14 in" } }),
    el({ id: "unit", kind: "part", typeId: "t.unit", mark: "RTU-1" }),
    el({ id: "curb", kind: "part", typeId: "t.curb", mark: "" }),
    el({ id: "d1", kind: "run_segment", domain: "duct", systemId: "sys", start: { x: 0, y: 0, z: 3000 }, end: { x: 0, y: 0, z: 2000 }, size: { shape: "rect", width: 20 * IN, height: 10 * IN } }),
    el({ id: "d2", kind: "run_segment", domain: "duct", systemId: "sys", start: { x: 0, y: 0, z: 2000 }, end: { x: 1048, y: 0, z: 2000 }, size: { shape: "rect", width: 20 * IN, height: 10 * IN } }),
    el({ id: "f1", kind: "run_fitting", domain: "duct", systemId: "sys", fittingType: "elbow", label: "90° elbow", position: { x: 0, y: 0, z: 2000 }, ports: [{ id: "a", size: { shape: "rect", width: 20 * IN, height: 10 * IN } }] }),
    ...extra,
  ]) if (!drop.includes(e.id)) elements[e.id] = e;
  return { modelId: "install-2288", revision: 1 as Revision, elements, connections: [], settings: DEFAULT_SETTINGS } as ModelState;
}

const GOOD: InstallSequenceInput = {
  assembly: "RTU-1",
  members: ["curb", "unit", "d1", "d2", "f1"],
  steps: [
    { title: "Set curb", elements: ["curb"], note: "Level and fix." },
    { title: "Set unit and connect", elements: ["unit", "d1", "f1", "d2"] },
  ],
};

describe("install sequence (#2288)", () => {
  it("reads each step's parts: parts by type, duct by size with its length, fittings by name", () => {
    const seq = installSequenceOf(model(), GOOD);
    expect(seq.complete).toBe(true);
    expect(seq.steps.map((s) => s.parts.map((p) => [p.item, p.size, p.quantity, p.marks]))).toEqual([
      [["Roof curb — 14 in", "", "1 ea", ["curb"]]],
      [
        ["Rooftop unit — 6 ton", "", "1 ea", ["RTU-1"]],
        ["Duct", "20\"x10\"", "6'-8.75\" (2 pc)", ["d1", "d2"]],
        ["90° elbow", "20\"x10\"", "1 ea", ["f1"]],
      ],
    ]);
    expect(seq.steps[1]!.parts[1]!.lengthMm).toBeCloseTo(2048, 6);
    expect(seq.steps[0]!.note).toBe("Level and fix.");
    expect(seq.steps[1]!.note).toBe("");
  });

  it("prints metric lengths in a metric model", () => {
    const m = { ...model(), settings: { ...DEFAULT_SETTINGS, unitSystem: "metric" as const } };
    expect(installSequenceOf(m, GOOD).steps[1]!.parts[1]).toMatchObject({ size: "508x254", quantity: "2048 mm (2 pc)" });
  });

  it("reports unknown, unassigned, repeated, missing and unreadable elements, each with where it is named", () => {
    const orphan = el({ id: "orphan", kind: "part", typeId: "t.gone", mark: "X-1" });
    const stray = el({ id: "stray", kind: "part", typeId: "t.unit", mark: "RTU-9" });
    const seq = installSequenceOf(model([orphan, stray], ["d2"]), {
      assembly: "RTU-1",
      members: ["curb", "unit", "d1", "d2", "f1", "orphan", "ghost"],
      steps: [
        { title: "Set curb", elements: ["curb", "unit"] },
        { title: "Set unit", elements: ["unit", "stray", "d2", "orphan"] },
      ],
    });
    expect(seq.complete).toBe(false);
    expect(seq.unknown).toEqual([{ id: "stray", step: 2 }]);
    expect(seq.unassigned).toEqual(["d1", "f1"]);
    expect(seq.repeated).toEqual([{ id: "unit", steps: [1, 2] }]);
    expect(seq.missing).toEqual([{ id: "d2", steps: [2] }, { id: "ghost", steps: [] }]);
    // Unreadable is listed, never dropped: the part is in the step but has no line.
    expect(seq.unreadable).toEqual([{ id: "orphan", step: 2, reason: "its type t.gone isn't in the model" }]);
    expect(seq.steps[1]!.elementIds).toEqual(["unit", "stray", "orphan"]);
    expect(installSequenceCheckRows(seq).map((r) => r[0])).toEqual(["Not in the assembly", "In no step", "In no step", "In more than one step", "Not in the model", "Not in the model", "Quantity not read"]);
  });

  it("treats a deleted record as not in the model", () => {
    const seq = installSequenceOf(model([el({ id: "gone", kind: "part", typeId: "t.unit", mark: "G", deleted: true })]), { ...GOOD, members: [...GOOD.members, "gone"] });
    expect(seq.missing).toEqual([{ id: "gone", steps: [] }]);
    expect(seq.unassigned).toEqual([]);
  });

  it("refuses what can't be stored: empty lists, empty titles, unknown step fields, too many steps or characters", () => {
    expect(installSequenceProblem(GOOD)).toBeNull();
    expect(installSequenceProblem({ ...GOOD, assembly: " " })).toMatch(/name the assembly/);
    expect(installSequenceProblem({ ...GOOD, members: [] })).toMatch(/members is empty/);
    expect(installSequenceProblem({ ...GOOD, members: [" ", ""] })).toMatch(/members is empty/);
    expect(installSequenceProblem({ ...GOOD, steps: [] })).toMatch(/steps is empty/);
    expect(installSequenceProblem({ ...GOOD, steps: [{ title: "", elements: ["unit"] }] })).toMatch(/step 1 has no title/);
    expect(installSequenceProblem({ ...GOOD, steps: [{ title: "A", elements: [] }] })).toMatch(/names no elements/);
    expect(installSequenceProblem({ ...GOOD, steps: [{ title: "A", elements: ["unit"], order: 1 } as never] })).toMatch(/order isn't a step field/);
    const step = { title: "A", elements: ["unit"] };
    expect(installSequenceProblem({ ...GOOD, steps: Array.from({ length: INSTALL_SEQUENCE_MAX_STEPS }, () => step) })).toBeNull();
    expect(installSequenceProblem({ ...GOOD, steps: Array.from({ length: INSTALL_SEQUENCE_MAX_STEPS + 1 }, () => step) })).toMatch(/at most 8 steps/);
    // Exactly the block's limit is kept; one character more is refused.
    const at = (n: number) => ["x".repeat(n)];
    expect(installSequenceProblem({ ...GOOD, members: at(INSTALL_SEQUENCE_OPTION_CHARS) })).toBeNull();
    expect(installSequenceProblem({ ...GOOD, members: at(INSTALL_SEQUENCE_OPTION_CHARS + 1) })).toMatch(/split the assembly/);
    expect(installSequenceProblem({ ...GOOD, steps: [{ title: "A", elements: ["unit"], note: "n".repeat(INSTALL_SEQUENCE_OPTION_CHARS + 1) }] })).toMatch(/note is at most 400/);
  });

  it("stores flat options and reads them back; unknown option keys are refused, an omitted and an empty note read the same", () => {
    const options = installSequenceSheetOptions({ ...GOOD, steps: [...GOOD.steps, { title: "Disconnect", elements: ["unit"], note: "  " }] });
    if ("refused" in options && typeof options.refused === "string") throw new Error(options.refused);
    const stored = options as Readonly<Record<string, string | number>>;
    expect(stored).toEqual({
      assembly: "RTU-1", members: "curb,unit,d1,d2,f1", steps: 3,
      "step1.title": "Set curb", "step1.elements": "curb", "step1.note": "Level and fix.",
      "step2.title": "Set unit and connect", "step2.elements": "unit,d1,f1,d2",
      "step3.title": "Disconnect", "step3.elements": "unit",
    });
    expect(installSequenceInputFromOptions(stored)).toEqual({ ...GOOD, steps: [...GOOD.steps, { title: "Disconnect", elements: ["unit"] }] });
    expect(installSequenceInputFromOptions({ ...stored, colour: "red" })).toEqual({ refused: expect.stringContaining("colour") });
    expect(installSequenceInputFromOptions({ ...stored, "step4.title": "Extra" })).toEqual({ refused: expect.stringContaining("step4.title") });
    expect(installSequenceInputFromOptions({ ...stored, steps: 0 })).toEqual({ refused: expect.stringContaining("step count") });
    expect(installSequenceInputFromOptions(undefined)).toEqual({ refused: expect.stringContaining("step count") });
    expect(installSequenceSheetOptions({ ...GOOD, steps: [] })).toEqual({ refused: expect.stringContaining("steps is empty") });
  });

  it("is a kernel template whose sheet reads every named element, here or not, and each part's type", () => {
    const row = calcSheetTemplate(INSTALL_SEQUENCE_SHEET_ID);
    expect(row?.label).toBe("Install sequence for an assembly");
    const spec = installSequenceSheetSpec(model([], ["d2"]), GOOD);
    expect(spec.sections?.map((s) => s.title)).toEqual(["STEP 1: SET CURB", "STEP 2: SET UNIT AND CONNECT", "CHECK"]);
    expect(spec.sections?.[0]?.rows[0]).toEqual(["Do: Level and fix.", "", "", ""]);
    expect(spec.sections?.[2]?.rows).toEqual([["Not in the model", "d2", "named in step 2"]]);
    expect([...(spec.reads ?? [])].sort()).toEqual(["curb", "d1", "d2", "f1", "sys", "t.curb", "t.unit", "unit"]);
    const built = row!.build(model(), { options: installSequenceSheetOptions(GOOD) as Record<string, string | number> });
    expect("refused" in built).toBe(false);
    expect(row!.build(model(), { options: { steps: 1 } })).toEqual({ refused: expect.stringContaining("name the assembly") });
  });
});
