/**
 * @jest-environment node
 *
 * #443: hiding "Doors and windows" in a view left the swings of doors in a
 * linked IFC file on the plan, because the switch only reached our own
 * openings. It now covers a linked door and window too, in plans and printed
 * 3D views; the link's own setting for a class still wins.
 */
import {
  DEFAULT_SETTINGS,
  asRevision,
  buildViewScene,
  commandSchema,
  executeCommand,
  linkedContextSolids,
  referenceDisplayFor,
  withUpgradePolicy,
  type LinkedSurfaceSource,
  type ModelState,
  type ReferencePlan,
  type SheetReference,
  type ViewElement,
} from "../src";

const layer = (id: string, kind: "cut" | "projection", category: string, y: number) => ({ id, discipline: "architecture" as const, kind, category, segments: [0, y, 1000 + y, y] });
/** Each layer is one line of its own length, so a drawn line says which layer it is. */
const LAYERS = [
  layer("w", "cut", "IFCWALL", 1000),
  layer("joint", "cut", "IFCWALL:LAYER_JOINT", 1500),
  layer("swing", "projection", "IFCDOOR", 2000),
  layer("swing-sc", "projection", "IFCDOORSTANDARDCASE", 2500),
  layer("win", "cut", "IFCWINDOW", 3000),
  layer("chair", "projection", "IFCFURNITURE", 3500),
];
const plan: ReferencePlan = {
  id: "arch", source: { file: "arch.ifc", sha256: "0".repeat(64) }, level: { name: "Level 1", elevationMm: 0 }, cutHeightMm: 1200,
  bounds: { min: { x: -1000, y: -1000 }, max: { x: 9000, y: 9000 } }, layers: LAYERS, labels: [],
};
const background: SheetReference = { plan, pen: "medium", tone: "ink" };

function run(model: ModelState, command: { readonly type: string } & Record<string, unknown>): ModelState {
  const r = withUpgradePolicy(() => true, () => executeCommand(model, commandSchema.parse(command)));
  if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
  return r.model;
}
function base(): ModelState {
  let m: ModelState = { modelId: "linked-cats", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = run(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  for (const viewId of ["v-plan", "v-other"]) m = run(m, { type: "create_view", viewId, name: viewId, viewType: "floor_plan", crop: { min: { x: -1000, y: -1000 }, max: { x: 9000, y: 9000 } }, props: { level: "L1" } });
  return m;
}
const set = (m: ModelState, props: Record<string, unknown>, viewId = "v-plan") => run(m, { type: "set_view_properties", viewId, props });
const drawn = (m: ModelState, viewId = "v-plan") => {
  const { scene, frame } = buildViewScene(m, viewId, [background]);
  const lengths = new Set(scene.primitives.flatMap((p) => (p.kind === "line" ? [Math.round((Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y) * frame.scale) / 10) * 10] : [])));
  return LAYERS.filter((l) => lengths.has(l.segments[2] as number)).map((l) => l.id);
};
const ALL = LAYERS.map((l) => l.id);
const NO_OPENINGS = ["w", "joint", "chair"];

describe("a linked model's doors and windows follow the view's Doors and windows switch", () => {
  it("draws the swing until the category is hidden, then keeps only the rest; restoring brings it back", () => {
    const shown = base();
    expect(drawn(shown)).toEqual(ALL);
    const hidden = set(shown, { hiddenCategories: ["doors_windows"] });
    expect(drawn(hidden)).toEqual(NO_OPENINGS);
    expect(drawn(hidden, "v-other")).toEqual(ALL);
    expect(drawn(set(hidden, { hiddenCategories: [] }))).toEqual(ALL);
  });

  it("follows the per-category override and a view template too", () => {
    expect(drawn(set(base(), { categoryOverrides: { doors_windows: { visible: false } } }))).toEqual(NO_OPENINGS);
    let m = run(base(), { type: "create_view_template", viewTemplateId: "tpl", name: "No openings", locks: ["category_overrides"], props: { hiddenCategories: ["doors_windows"] } });
    m = set(m, { viewTemplateId: "tpl" });
    expect(drawn(m)).toEqual(NO_OPENINGS);
  });

  it("lets the link's own setting for a class win, and leaves other categories alone", () => {
    const m = set(base(), { hiddenCategories: ["doors_windows"], references: { arch: { visible: true, halftone: true, categories: { IFCWINDOW: { visible: true }, IFCDOOR: { halftone: false } } } } });
    expect(drawn(m)).toEqual(["w", "joint", "win", "chair"]);
    expect(drawn(set(base(), { hiddenCategories: ["walls", "structure", "pipe"] }))).toEqual(ALL);
  });

  it("gives the same answer to a reader of one view's linked display", () => {
    const view = set(base(), { hiddenCategories: ["doors_windows"] }).elements["v-plan"] as ViewElement;
    const shown = referenceDisplayFor(view, "arch", "architecture");
    expect(shown.categories).toEqual(Object.fromEntries(["IFCDOOR", "IFCDOORSTANDARDCASE", "IFCWINDOW", "IFCWINDOWSTANDARDCASE"].map((c) => [c, { visible: false, halftone: true }])));
    expect(shown.visible).toBe(true);
  });
});

it("leaves a linked door out of a printed 3D view, and keeps the wall", () => {
  const box = (x: number): [number, number, number, number, number, number] => [x, 0, 0, x + 900, 100, 2100];
  const source: LinkedSurfaceSource = { modelId: "arch", label: "arch.ifc", elements: [
    { globalId: "wall", name: "Wall", ifcClass: "IFCWALL", kind: "wall", box: box(0) },
    { globalId: "door", name: "Door", ifcClass: "IFCDOOR", kind: "door", box: box(1000) },
    { globalId: "window", name: "Window", ifcClass: "IFCWINDOW", kind: "window", box: box(2000) },
  ] };
  const bounds = { min: { x: -100, y: -100, z: -100 }, max: { x: 9000, y: 9000, z: 3000 } };
  const owners = (props: ViewElement["props"]) => linkedContextSolids([source], { props }, bounds).map((s) => s.owner.split(":").pop());
  expect(owners({})).toEqual(["wall", "door", "window"]);
  expect(owners({ hiddenCategories: ["doors_windows"] })).toEqual(["wall"]);
});
