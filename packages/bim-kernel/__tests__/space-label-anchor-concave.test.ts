/**
 * @jest-environment node
 *
 * Issue #746: an L-shaped hall and the closet sitting in its cutout printed
 * their names and numbers on top of each other, because a space's default
 * label anchor was the average of its outline's vertices, and that average
 * falls outside a concave outline (into the closet).
 *
 * The anchor now stays at the average when that point is inside the space, and
 * otherwise moves to the nearest point inside the outline. The drawn label,
 * the editor hit target and Print Proof all read this one anchor, so they stay
 * aligned.
 *
 * Fails on the code before the change: the hall's name printed at the same
 * anchor as the closet's.
 */
import {
  DEFAULT_SETTINGS,
  buildViewScene,
  planCommit,
  spaceLabelAnchor,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Vec2,
} from "../src";

const NOW = () => "2026-12-12T00:00:00.000Z";
let seq = 0;
function ok(head: ModelState, command: Command): ModelState {
  seq += 1;
  const d = withUpgradePolicy(() => true, () => planCommit(head, [], { idempotencyKey: `k-${seq}`, baseRevision: head.revision, actor: { id: "a", name: "A", kind: "human" }, command, clientSessionId: "t" }, NOW, []));
  if (!d.ok) throw new Error(`${command.type} refused: ${d.error.message}`);
  return d.model;
}

/** An L-shaped hall, with a closet in the cutout that the hall's vertex average lands inside. */
const HALL: Vec2[] = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 6000, y: 1500 },
  { x: 1500, y: 1500 },
  { x: 1500, y: 6000 },
  { x: 0, y: 6000 },
];
const CLOSET: Vec2[] = [
  { x: 2000, y: 2000 },
  { x: 3000, y: 2000 },
  { x: 3000, y: 3000 },
  { x: 2000, y: 3000 },
];
const RECTANGLE: Vec2[] = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 6000, y: 1500 },
  { x: 0, y: 1500 },
];

/** A point inside a polygon (ray casting), for the test's own check. */
function inside(q: Vec2, outline: readonly Vec2[]): boolean {
  let hit = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[j] as Vec2;
    const b = outline[i] as Vec2;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

function plan(hallOutline: Vec2[]): ModelState {
  let m: ModelState = { modelId: "space-label-anchor", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = ok(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  m = ok(m, {
    type: "create_space",
    spaces: [
      { spaceId: "hall", levelId: "L1", name: "Hall", number: "101", outline: hallOutline },
      { spaceId: "closet", levelId: "L1", name: "Closet", number: "102", outline: CLOSET },
    ],
  });
  m = ok(m, { type: "create_view", viewId: "plan", name: "Level 1", viewType: "floor_plan", props: { level: "Level 1", scale: 48 }, crop: { min: { x: -500, y: -500 }, max: { x: 6500, y: 6500 } } });
  return m;
}

/** Where each label's text lands on the sheet, keyed by the text. */
function labelAt(m: ModelState): Record<string, Vec2> {
  const out: Record<string, Vec2> = {};
  for (const p of buildViewScene(m, "plan").scene.primitives) {
    if (p.kind === "text" && ["HALL", "CLOSET", "101", "102"].includes(p.text)) out[p.text] = p.at;
  }
  return out;
}

describe("a space's default label stays inside a concave outline", () => {
  it("the L-shaped hall's name and number no longer print on top of the closet's", () => {
    const labels = labelAt(plan(HALL));
    expect(Object.keys(labels).sort()).toEqual(["101", "102", "CLOSET", "HALL"]);
    expect(labels.HALL).not.toEqual(labels.CLOSET);
    expect(labels.HALL).not.toEqual(labels["102"]);
    expect(labels["101"]).not.toEqual(labels.CLOSET);
  });

  it("the hall's anchor is inside the hall; the closet's is still its vertex average", () => {
    expect(inside(spaceLabelAnchor(HALL), HALL)).toBe(true);
    expect(spaceLabelAnchor(CLOSET)).toEqual({ x: 2500, y: 2500 });
  });

  it("a rectangle keeps the anchor it always had", () => {
    expect(spaceLabelAnchor(RECTANGLE)).toEqual({ x: 3000, y: 750 });
    const labels = labelAt(plan(RECTANGLE));
    // A label's two lines stack about the anchor, so they share an x and differ in y.
    expect((labels.HALL as Vec2).x).toBeCloseTo((labels["101"] as Vec2).x, 6);
    expect(labels.HALL).not.toEqual(labels["101"]);
    expect((labels.CLOSET as Vec2).x).toBeCloseTo((labels["102"] as Vec2).x, 6);
  });

  it("the same outline always gets the same anchor", () => {
    expect(spaceLabelAnchor(HALL)).toEqual(spaceLabelAnchor(HALL));
    expect(spaceLabelAnchor(HALL)).not.toEqual(spaceLabelAnchor(CLOSET));
  });
});
