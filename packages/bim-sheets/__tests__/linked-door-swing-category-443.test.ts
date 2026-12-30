/**
 * @jest-environment node
 *
 * #443, with a real file: the swings `cutIfcPlan` draws for the doors of
 * `scripts/bim/rooms.ifc` go with the view's Doors and windows category, on the
 * screen drawing and on a sheet's SVG, and the wall cuts stay as they were.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as WebIFC from "web-ifc";
import { DEFAULT_SETTINGS, asRevision, buildSheetSceneFor, buildViewScene, commandSchema, executeCommand, linkedPlanDisplayOf, sceneToSvg, type ModelState, type ReferencePlan, type SheetReference } from "@permitzip/bim-kernel";
import { ARCHITECTURE_LINKED_PLAN_DISPLAY } from "@permitzip/bim-pack-architecture";
import { cutIfcPlan } from "../src/ifc-plan";
import { IDENTITY4 } from "../src/plan-geometry";

let plan: ReferencePlan;

beforeAll(async () => {
  const api = new WebIFC.IfcAPI();
  await api.Init();
  const bytes = new Uint8Array(readFileSync(resolve(__dirname, "../../../scripts/bim/rooms.ifc")));
  const id = api.OpenModel(bytes);
  try {
    ({ plan } = cutIfcPlan(api, id, { id: "rooms", file: "rooms.ifc", bytes, discipline: "architecture", storeyName: "Level 1", ifcToHostMetres: IDENTITY4, cutAboveLevelMm: 1200, display: linkedPlanDisplayOf(ARCHITECTURE_LINKED_PLAN_DISPLAY) }));
  } finally {
    api.CloseModel(id);
  }
});

function model(hidden: boolean): ModelState {
  let m: ModelState = { modelId: "swings", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const command of [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "create_view", viewId: "v", name: "Rooms", viewType: "floor_plan", crop: { min: plan.bounds.min, max: plan.bounds.max }, props: { level: "L1", ...(hidden ? { hiddenCategories: ["doors_windows"] } : {}) } },
    { type: "create_sheet", sheetId: "s", number: "A-1", name: "Rooms", discipline: "architecture" },
    { type: "place_viewport", viewportId: "vp", sheetId: "s", viewId: "v", center: { x: 150, y: 130 }, scale: 100 },
  ]) {
    const r = executeCommand(m, commandSchema.parse(command));
    if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
    m = r.model;
  }
  return m;
}
/** The plan with only the layers whose class passes, so a drawing of it says what those layers alone draw. */
const only = (keep: (ifcClass: string) => boolean): SheetReference => ({ plan: { ...plan, layers: plan.layers.filter((l) => keep(l.category.split(":")[0] as string)) }, pen: "medium", tone: "ink" });
const isOpening = (c: string) => /^IFC(DOOR|WINDOW)/.test(c);
const everything = () => only(() => true);
const screen = (m: ModelState, ref: SheetReference) => sceneToSvg(buildViewScene(m, "v", [ref]).scene);
const sheet = (m: ModelState, ref: SheetReference) => sceneToSvg(buildSheetSceneFor(m, "s", { projectName: "P", backgrounds: { v: [ref] } }));

it("cuts door swings from the file to begin with", () => {
  const door = plan.layers.find((l) => l.category === "IFCDOOR");
  // Two leaves and their arcs: far more lines than the four sides of two door bodies.
  expect((door?.segments.length ?? 0) / 4).toBeGreaterThan(20);
});

it.each([["on screen", screen], ["on a sheet", sheet]] as const)("%s, draws exactly what is left without the doors and windows", (_where, draw) => {
  expect(draw(model(true), everything())).toBe(draw(model(false), only((c) => !isOpening(c))));
  expect(draw(model(true), everything())).not.toBe(draw(model(false), everything()));
  // What isn't a door or window is untouched by the switch.
  expect(draw(model(true), only((c) => !isOpening(c)))).toBe(draw(model(false), only((c) => !isOpening(c))));
});
