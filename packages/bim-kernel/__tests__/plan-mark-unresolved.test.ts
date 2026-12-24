/**
 * @jest-environment node
 *
 * #2402: expose omitted automatic part marks when every permitted candidate
 * fails `markFits`, without changing placement logic or forcing overlapping text.
 *
 * Matches the diffuser + damper fixture style of `plan-mark-damper-diffuser.test.ts`:
 *   - Tight crop (`[-500, -500] .. [500, 500]` mm at 1:96, 10.4 mm × 10.4 mm on paper):
 *     both part anchors are inside the view, but every candidate ring fails `textFits` / `markFits`.
 *     Parts are inserted as `vd` then `sd` to verify deterministic sorting by `(partId, viewId, text)`.
 *   - Height-range exclusion (`viewTopMm: 1500` with parts at `2700 mm`): excluded parts
 *     are not reported as unresolved marks.
 *   - Sparse control (`[-3000, -3000] .. [3000, 3000]` mm at 1:96): both marks
 *     place cleanly and `unresolvedPartMarks` stays absent.
 *   - Direct `drawPartSymbol` check: verifies `onMarkUnresolved` fires with
 *     exact `candidatesTried === rejectedByCrop`, does not pollute `takenBoxes`,
 *     and stays silent when `showMark: false`.
 */
import {
  DEFAULT_SETTINGS,
  PartLabelIndex,
  buildSheetSceneFor,
  buildViewScene,
  drawPartSymbol,
  executeCommand,
  type Command,
  type ModelState,
  type PartInstance,
  type PartTypeDefinition,
  type UnresolvedPartMark,
} from "../src";

/** 1/8" = 1'-0": model mm per paper mm. */
const SCALE = 96;
const IN = 25.4;

const partType = (
  familyName: string,
  category: PartTypeDefinition["category"],
  size: [number, number, number],
  symbol: PartTypeDefinition["symbol"],
): PartTypeDefinition => ({
  familyName,
  typeName: "test",
  category,
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [],
  geometry: [{ kind: "box", center: [0, 0, 0], size }],
  symbol,
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "test" },
});

const DIFFUSER = partType("Ceiling diffuser", "air_terminal", [600, 600, 200], [
  { kind: "rect", center: [0, 0], size: [600, 600] },
]);
const DAMPER = partType("Volume damper", "duct_accessory", [150, 8 * IN, 8 * IN], [
  { kind: "rect", center: [0, 0], size: [150, 8 * IN] },
  { kind: "line", from: [-75, -4 * IN], to: [75, 4 * IN] },
]);

function apply(model: ModelState, commands: readonly Command[]): ModelState {
  let m = model;
  for (const command of commands) {
    const res = executeCommand(m, command);
    if (!res.ok) throw new Error(`${command.type}: ${res.error.message}`);
    m = { ...res.model, revision: (m.revision + 1) as ModelState["revision"] };
  }
  return m;
}

function basePair(): ModelState {
  const empty: ModelState = {
    modelId: "unresolved-part-marks-2402",
    revision: 0 as ModelState["revision"],
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  return apply(empty, [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "save_part_types", label: "Diffuser and damper", types: [{ typeId: "t-sd", definition: DIFFUSER }, { typeId: "t-vd", definition: DAMPER }] },
    // Insert vd before sd so scene diagnostics prove deterministic sorting rather than insertion order.
    { type: "place_part", partId: "vd", typeId: "t-vd", levelId: "L1", position: { x: 0, y: 300 }, rotationDeg: 90, offsetMm: 2700, mark: "DAMPER-101" },
    { type: "place_part", partId: "sd", typeId: "t-sd", levelId: "L1", position: { x: 0, y: 0 }, offsetMm: 2700, mark: "DIFFUSER-101" },
  ]);
}

function withPlanView(
  model: ModelState,
  crop: { min: { x: number; y: number }; max: { x: number; y: number } },
  extraProps: Record<string, unknown> = {},
): ModelState {
  return apply(model, [
    {
      type: "create_view",
      viewId: "plan",
      name: "Plan",
      viewType: "floor_plan",
      crop,
      props: { level: "Level 1", discipline: "mechanical", scale: SCALE, ...extraProps },
    },
  ]);
}

describe("unresolved part marks when all candidates fail markFits (#2402)", () => {
  it("reports omitted marks by partId and reason on drawPartSymbol without emitting text or polluting takenBoxes", () => {
    const model = basePair();
    const sd = model.elements.sd as PartInstance;
    const placed: string[] = [];
    const unresolved: UnresolvedPartMark[] = [];
    const drawnText: string[] = [];
    const taken = new PartLabelIndex(SCALE);

    drawPartSymbol(model, sd, () => {}, (_at, text) => drawnText.push(text), null, "medium", {
      scale: SCALE,
      takenBoxes: taken,
      markFits: () => false,
      onMarkPlaced: (m) => placed.push(m.partId),
      onMarkUnresolved: (m) => unresolved.push(m),
    });

    expect(drawnText).toEqual([]);
    expect(placed).toEqual([]);
    expect(unresolved).toEqual([
      {
        partId: "sd",
        text: "DIFFUSER-101",
        reason: "no_fitting_candidate",
        candidatesTried: 66,
        rejectedByCrop: 66,
      },
    ]);
    // No mark box should be reserved in takenBoxes when placement failed (symbol box ends at y = 300).
    const ringProbe = { min: { x: -100, y: 400 }, max: { x: 100, y: 600 } };
    expect(taken.overlaps(ringProbe)).toBe(false);

    // Explicit suppression (showMark: false) is intentional, not an unresolved placement.
    const suppressed: UnresolvedPartMark[] = [];
    drawPartSymbol(model, sd, () => {}, () => {}, null, "medium", {
      scale: SCALE,
      showMark: false,
      markFits: () => false,
      onMarkUnresolved: (m) => suppressed.push(m),
    });
    expect(suppressed).toEqual([]);
  });

  it("exposes omitted marks deterministically in buildViewScene and buildSheetSceneFor", () => {
    const tight = withPlanView(basePair(), { min: { x: -500, y: -500 }, max: { x: 500, y: 500 } });
    const built = buildViewScene(tight, "plan");
    const texts = built.scene.primitives.filter((p) => p.kind === "text").map((p) => p.text);
    expect(texts).toEqual([]);
    expect(built.scene.unresolvedPartMarks).toEqual([
      {
        partId: "sd",
        text: "DIFFUSER-101",
        reason: "no_fitting_candidate",
        candidatesTried: 66,
        rejectedByCrop: 66,
        viewId: "plan",
      },
      {
        partId: "vd",
        text: "DAMPER-101",
        reason: "no_fitting_candidate",
        candidatesTried: 66,
        rejectedByCrop: 66,
        viewId: "plan",
      },
    ]);

    const onSheet = apply(tight, [
      { type: "create_sheet", sheetId: "sheet-1", number: "M-101", name: "Tight Crop" },
      { type: "place_viewport", viewportId: "vp-1", sheetId: "sheet-1", viewId: "plan", center: { x: 200, y: 200 } },
    ]);
    const sheetScene = buildSheetSceneFor(onSheet, "sheet-1", { projectName: "Synthetic", projectNumber: "2402", firmName: "Test" });
    expect(sheetScene.unresolvedPartMarks).toEqual(built.scene.unresolvedPartMarks);
  });

  it("does not report parts excluded by the view height range as unresolved marks", () => {
    const lowView = withPlanView(basePair(), { min: { x: -500, y: -500 }, max: { x: 500, y: 500 } }, { viewTopMm: 1500 });
    const built = buildViewScene(lowView, "plan");
    expect(built.scene.primitives.filter((p) => p.kind === "text")).toEqual([]);
    expect(built.scene.unresolvedPartMarks).toBeUndefined();
  });

  it("keeps the sparse control unchanged with no unresolvedPartMarks diagnostic", () => {
    const sparse = withPlanView(basePair(), { min: { x: -3000, y: -3000 }, max: { x: 3000, y: 3000 } });
    const built = buildViewScene(sparse, "plan");
    const texts = built.scene.primitives.filter((p) => p.kind === "text").map((p) => p.text).sort();
    expect(texts).toEqual(["DAMPER-101", "DIFFUSER-101"]);
    expect(built.scene.unresolvedPartMarks).toBeUndefined();

    const sparseOnSheet = apply(sparse, [
      { type: "create_sheet", sheetId: "sheet-1", number: "M-101", name: "Sparse Control" },
      { type: "place_viewport", viewportId: "vp-1", sheetId: "sheet-1", viewId: "plan", center: { x: 200, y: 200 } },
    ]);
    expect(buildSheetSceneFor(sparseOnSheet, "sheet-1", { projectName: "Synthetic", projectNumber: "2402", firmName: "Test" }).unresolvedPartMarks).toBeUndefined();
  });
});
