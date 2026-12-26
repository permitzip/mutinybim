/** @jest-environment node */
// A small crane drawn by hand, worked by its controls. Its front is toward +y, and every stop is arithmetic.
import { DEFAULT_SETTINGS, partDefinition, type BimElement, type ModelState, type PartModel3 } from "@permitzip/bim-kernel";
import { openDrive } from "../src";

type Box = readonly [x0: number, y0: number, z0: number, x1: number, y1: number, z1: number];
const rec = (id: string, kind: string, data: object) => ({ id, kind, version: 1, authoredRev: {}, partition: { level: "floor" }, ...data }) as unknown as BimElement;
const at = { x: 60_000, y: 640_000 }, OFFSET = 250;

/** A base, a jib 200 wide and 3,000 long that turns on it at 2,000 to 2,200, and a weight 400 square that hangs under the jib's end, 1,000 high. */
const SOLIDS = { base: [-500, -500, 0, 500, 500, 1900], jib: [-100, 0, 2000, 100, 3000, 2200], weight: [-200, 2600, 900, 200, 3000, 1900] } as const satisfies Record<string, Box>;
const model3 = (): PartModel3 => ({
  schema: 3, id: "crane", referencePlanes: [], symbols: [], planDisplay: "model", types: [], closures: [],
  sketches: Object.entries(SOLIDS).map(([id, [x0, y0, , x1, y1]]) => ({
    id, name: id, plane: "base", points: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([u = 0, v = 0], i) => ({ id: `${id}_${i}`, u, v })),
    entities: [{ kind: "rectangle", id: `${id}_e`, corners: [`${id}_0`, `${id}_1`, `${id}_2`, `${id}_3`] }], constraints: [],
  })),
  profiles: Object.keys(SOLIDS).map((id) => ({ id: `${id}_p`, name: id, sketch: id, outer: { edges: [`${id}_e`] } })),
  features: Object.entries(SOLIDS).map(([id, [, , start, , , end]]) => ({ kind: "extrude", id, name: id, operation: "join", profile: `${id}_p`, start, end })),
  bodies: [{ id: "jib", name: "Jib", features: ["jib"] }, { id: "weight", name: "Weight", features: ["weight"] }],
  joints: [
    { kind: "revolute", id: "slew", name: "Slew", parent: "ground", child: "jib", axis: { at: { x: 0, y: 0, z: 0 }, along: "z" }, value: { param: "slew" } },
    { kind: "prismatic", id: "trolley", name: "Trolley", parent: "jib", child: "weight", axis: { at: { x: 0, y: 0, z: 0 }, along: "y" }, value: { formula: "-in" } },
  ],
});
function crane(things: Readonly<Record<string, Box>>, deg = 0, clearOfItself = true) {
  const place = (id: string, typeId: string, rotationDeg: number) => rec(id, "part", { typeId, position: at, offsetMm: OFFSET, levelId: "floor", rotationDeg, values: {}, mark: id });
  const definition = partDefinition("Test", {
    typeName: "Crane", category: "generic", typeParams: [], typeValues: {}, connectors: [], geometry: [], symbol: [], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "1" }, model: model3(),
    instanceParams: [{ name: "slew", label: "Slew", kind: "angle", min: -180, max: 180, default: 0 }, { name: "in", label: "In", kind: "length", unit: "mm", min: 0, max: 2600, default: 0 }],
    behaviors: [{ kind: "drive", name: "Crane", seat: { x: 0, y: 0, z: 1900 }, topSpeedMmPerSec: 1000, accelerationMmPerSec2: 1000, turnDegPerSec: 20, clearOfItself, controls: [{ name: "Slew", param: "slew", perSecond: 20 }, { name: "Trolley", param: "in", perSecond: 500 }] }],
  });
  const boxes = Object.entries(things).flatMap(([id, [x0, y0, z0, x1, y1, z1]]) => [
    rec(`${id}-type`, "part_type", { definition: partDefinition("Test", { typeName: id, category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [], symbol: [], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "1" },
      geometry: [{ kind: "box", center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], size: [x1 - x0, y1 - y0, z1 - z0] }] }) }),
    place(id, `${id}-type`, deg),
  ]);
  const elements = [rec("floor", "level", { name: "floor", elevationMm: 0 }), rec("crane-type", "part_type", { definition }), place("crane", "crane-type", deg), ...boxes];
  const model: ModelState = { modelId: "controls", revision: 1 as ModelState["revision"], elements: Object.fromEntries(elements.map((e) => [e.id, e])), connections: [], settings: DEFAULT_SETTINGS };
  const drive = openDrive(model, "crane");
  if (!drive) throw new Error("the crane should drive");
  return { drive, near: Object.keys(model.elements) };
}
const HERE = { xMm: 0, yMm: 0, headingDeg: 0 };
const work = (things: Readonly<Record<string, Box>>, from: Record<string, number>, to: Record<string, number>, deg = 0) => {
  const { drive, near } = crane(things, deg);
  return drive.work(HERE, from, to, 0, near);
};

it.each([0, 90, 37])("names what a jib swings into and where, with everything turned %i degrees", (deg) => {
  // Turning right, the weight's far right corner is 200 to the side and 3,000 out. The wall's face is 1,500 to the right.
  const meets = (Math.asin(1500 / Math.hypot(200, 3000)) - Math.atan2(200, 3000)) * 180 / Math.PI;
  const met = work({ wall: [1500, 0, 0, 1700, 4000, 1500] }, { slew: 0, in: 0 }, { slew: -60, in: 0 }, deg);
  expect(met).toMatchObject({ obstacleId: "wall", piece: "Weight" });
  expect((met?.share ?? NaN) * 60).toBeLessThanOrEqual(meets + 0.001);
  expect((met?.share ?? NaN) * 60).toBeGreaterThan(meets - 0.02);
});

it("finds something thin between two poses that are both free", () => {
  // At 20 degrees either way the weight is well clear of a rod 25 across that stands straight ahead.
  expect(work({ rod: [-12, 2700, 0, 13, 2725, 1500] }, { slew: 20, in: 0 }, { slew: -20, in: 0 })).toMatchObject({ obstacleId: "rod", piece: "Weight" });
});

it("goes over what is lower and beside what is further off", () => {
  // The weight's underside is at 900, and its far corners go 3,007 out.
  expect(work({ mat: [600, -3000, 0, 3000, 3000, 899], post: [3010, -3000, 0, 3200, 3000, 3000] }, { slew: 0, in: 0 }, { slew: -80, in: 0 })).toBeNull();
  expect(work({ mat: [600, -3000, 0, 3000, 3000, 901] }, { slew: 0, in: 0 }, { slew: -80, in: 0 })).toMatchObject({ obstacleId: "mat" });
});

it("names the other piece when the part meets itself", () => {
  // The base's face is 500 ahead of the middle and the weight's 2,600: 2,100 to go.
  const met = work({}, { slew: 0, in: 0 }, { slew: 0, in: 2600 });
  expect(met).toMatchObject({ obstacleId: "crane", piece: "Weight", own: "base" });
  expect((met?.share ?? NaN) * 2600).toBeLessThanOrEqual(2100.02);
  expect((met?.share ?? NaN) * 2600).toBeGreaterThan(2099);
  // Only one that says so minds itself: a forklift's mast may be drawn leaning into its guard.
  const { drive, near } = crane({}, 0, false);
  expect(drive.work(HERE, { slew: 0, in: 0 }, { slew: 0, in: 2600 }, 0, near)).toBeNull();
});

it("lets go of what it was put inside, and of what it only touches", () => {
  expect(work({ crate: [100, 2600, 1000, 900, 3000, 1500] }, { slew: 0, in: 0 }, { slew: 30, in: 0 })).toBeNull();
  expect(work({ kerb: [200, 2000, 1000, 400, 3500, 1500] }, { slew: 0, in: 0 }, { slew: 0, in: 500 })).toBeNull();
  expect(work({ kerb: [200, 2000, 1000, 400, 3500, 1500] }, { slew: 0, in: 0 }, { slew: -5, in: 0 })).toMatchObject({ obstacleId: "kerb", piece: "Weight" });
});

it("is null when nothing moves or nothing is near", () => {
  const { drive } = crane({ wall: [1500, 0, 0, 1700, 4000, 1500] });
  expect(drive.work(HERE, { slew: 0 }, { slew: 0 }, 0, ["wall"])).toBeNull();
  expect(drive.work(HERE, { slew: 0, in: 0 }, { slew: -60, in: 0 }, 0, [])).toBeNull();
});

it("checks where it stands now, not where it was placed", () => {
  const { drive, near } = crane({ wall: [1500, 0, 0, 1700, 4000, 1500] });
  // Ten metres ahead the wall is behind it, and turned round on the spot the weight swings the other way.
  expect(drive.work({ ...HERE, xMm: 10_000 }, { slew: 0, in: 0 }, { slew: -60, in: 0 }, 0, near)).toBeNull();
  expect(drive.work({ ...HERE, headingDeg: -90 }, { slew: 90, in: 0 }, { slew: 30, in: 0 }, 0, near)).toMatchObject({ obstacleId: "wall" });
});
