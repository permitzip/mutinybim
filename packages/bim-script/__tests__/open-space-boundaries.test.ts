/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asElementId, canonicalJson, edgeBoundaryValueKey, SPACE_ROLE_KEY, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { checks, defineScript, runScript, sliceModel, units, type ModelSlice } from "../src";

const rect = (left: number, right: number, bottom = 0, top = 3000) => [
  { x: left, y: bottom }, { x: right, y: bottom }, { x: right, y: top }, { x: left, y: top },
];
const start = { x: 3000, y: 0 };
const end = { x: 3000, y: 3000 };
const clear = { status: "checked", findings: [] };
const unknown = { status: "not_verified", reason: expect.stringMatching(/\S/) };
const question = (width: number) => ({
  status: "checked", findings: [{
    id: expect.stringMatching(/\S/), severity: "info", subjects: ["a", "b"], width: units.mm(width),
    words: "These two spaces share an open walkable boundary with no modeled divider. Is the split intentional?",
  }],
});

beforeAll(() => { installFirstPartyAddOns(); });

function pair({ rooms = false, east = rect(3000, 6000), holes = [] }: { rooms?: boolean; east?: Vec2[]; holes?: Vec2[][] } = {}) {
  const m = twoLevels("open-boundary");
  m.ok({ type: "create_element", kind: "slab", elementId: "floor", levelId: "L1", classId: "struct.floor_deck",
    size: { thicknessMm: 200 }, placement: { kind: "area", outline: rect(-500, 6500, -500, 6500), holes } });
  const areas = [{ number: "101", name: "West", outline: rect(0, 3000) }, { number: "102", name: "East", outline: east }];
  if (rooms) {
    m.ok({ type: "add_architecture", levelId: "L1", walls: [], openings: [], casework: [],
      rooms: areas.map((r, i) => ({ ...r, roomId: i ? "b" : "a" })) });
  } else {
    m.ok({ type: "create_space", spaces: areas.map((r, i) => ({ ...r, levelId: "L1", spaceId: i ? "b" : "a" })) });
  }
  return m;
}

async function check(model: ModelState, options: { spaceIds?: string[]; slabId?: string; reads?: ModelSlice["reads"]; stage?: boolean } = {}) {
  const { spaceIds = ["a", "b"], slabId = "floor", reads = { all: true }, stage } = options;
  const script = defineScript({
    kind: "layout", reads, parameters: {},
    run(ctx) {
      if (stage) ctx.edit({ type: "create_element", kind: "slab", levelId: "L2", elementId: "staged", placement: { kind: "area", outline: rect(0, 6000) } });
      ctx.report("Review", checks.openSpaceBoundaries(ctx, { spaceIds, slabId }));
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES);
  const out = await runScript(script, { slice, values: {}, scriptHash: "sample" });
  if (!stage) expect(out).toMatchObject({ kind: "edits", steps: 0, batches: [] });
  return out.report?.[0]?.value;
}

it.each([false, true])("asks once per pair, independent of order, with no edits (native rooms: %s)", async rooms => {
  const { head } = pair({ rooms });
  const before = canonicalJson(head);
  const first = await check(head);
  expect(first).toMatchObject(question(3000));
  expect(await check(head, { spaceIds: ["b", "a", "b"] })).toEqual(first);
  expect(canonicalJson(head)).toBe(before);
});

it("ignores corner contact, overlapping interiors and a gap between outlines", async () => {
  for (const east of [rect(3000, 6000, 3000, 6000), rect(2000, 5000), rect(3001, 6000)]) {
    expect(await check(pair({ east }).head)).toMatchObject(clear);
  }
});

it("requires reads.all even when a selection includes every native id", async () => {
  const { head } = pair();
  expect(await check(head, { reads: { ids: Object.keys(head.elements) } })).toMatchObject(unknown);
});

it("excludes a stair and withholds judgment if the stair geometry cannot be resolved", async () => {
  const m = pair();
  m.ok({ type: "create_element", kind: "architecture.stair", elementId: "stair", levelId: "L1",
    placement: { kind: "line", start, end }, size: { widthMm: 1000 },
    values: { "architecture.top_level": "L2", "architecture.risers": 20 } });
  expect(await check(m.head)).toMatchObject(clear);
  const elements = { ...m.head.elements };
  delete elements.L2;
  expect(await check({ ...m.head, elements })).toMatchObject(unknown);
});

it("keeps a wall as a divider even when it contains a door, and refuses a read that omits it", async () => {
  const m = pair();
  m.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "L1",
    placement: { kind: "line", start, end }, size: { thicknessMm: 150, heightMm: 3000 } });
  expect(await check(m.head)).toMatchObject(clear);
  m.ok({ type: "create_hosted", elementId: "door", kind: "opening", openingType: "door", hostId: "wall",
    s: 1500, side: 1, size: { widthMm: 900, heightMm: 2100 } });
  expect(await check(m.head)).toMatchObject(clear);
  expect(await check(m.head, { reads: { levels: true, ids: ["a", "b", "floor"] } })).toMatchObject(unknown);
});

it("honors an explicit separator or an intentional virtual edge on either side", async () => {
  const { head } = pair();
  expect(await check({ ...head, elements: { ...head.elements, line: {
    kind: "space_separator", id: asElementId("line"), levelId: asElementId("L1"), start, end, version: 1, authoredRev: {},
  } } })).toMatchObject(clear);
  for (const [id, edge] of [["a", 1], ["b", 3]] as const) {
    const space = head.elements[id];
    if (space?.kind !== "space") throw new Error("Missing test space.");
    const marked = { ...space, values: { [edgeBoundaryValueKey(edge)]: "interior_virtual" } };
    expect(await check({ ...head, elements: { ...head.elements, [id]: marked } })).toMatchObject(clear);
  }
});

it("requires a continuous 600 mm run with floor 300 mm into both spaces", async () => {
  const cut = (hole: Vec2[]) => check(pair({ holes: [hole] }).head);
  expect(await cut(rect(2800, 3200))).toMatchObject(clear);
  expect(await cut(rect(3100, 3200))).toMatchObject(clear);
  expect(await cut(rect(2800, 3200, 500, 2500))).toMatchObject(clear);
  expect(await cut(rect(2800, 3200, 600, 2500))).toMatchObject(question(600));
  expect(await cut(rect(2800, 3200, 800, 1800))).toMatchObject(question(1200));
});

it("subtracts an open-to-below space even when only the two occupied spaces were selected", async () => {
  const m = pair();
  m.ok({ type: "create_space", spaces: [{ spaceId: "void", levelId: "L1", number: "103", name: "Stair", outline: rect(2800, 3200) }] });
  const stair = m.head.elements.void;
  if (stair?.kind !== "space") throw new Error("Missing stair void.");
  const air = { ...stair, values: { [SPACE_ROLE_KEY]: "void_open_to_below" } };
  expect(await check({ ...m.head, elements: { ...m.head.elements, void: air } })).toMatchObject(clear);
});

it("withholds the result for missing or invalid subjects, missing floor, staged edits and different levels", async () => {
  const m = pair();
  expect(await check(m.head, { slabId: "missing" })).toMatchObject(unknown);
  expect(await check(m.head, { spaceIds: ["a", "missing"] })).toMatchObject(unknown);
  expect(await check(m.head, { spaceIds: ["a", "floor"] })).toMatchObject(unknown);
  expect(await check(m.head, { stage: true })).toMatchObject(unknown);
  m.ok({ type: "edit_space", spaceId: "b", levelId: "L2" });
  expect(await check(m.head)).toMatchObject(unknown);
});

it("keeps a continuous edge across redundant vertices and reversed winding", async () => {
  const east = [...rect(3000, 6000), { x: 3000, y: 1800 }, { x: 3000, y: 500 }].reverse();
  expect(await check(pair({ east }).head)).toMatchObject(question(3000));
});

it("reports the longest remaining run beside a short divider and a column", async () => {
  const m = pair();
  m.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "L1",
    placement: { kind: "line", start, end: { x: 3000, y: 1000 } }, size: { thicknessMm: 150, heightMm: 3000 } });
  expect(await check(m.head)).toMatchObject(question(2000));
  m.ok({ type: "create_element", elementId: "column", kind: "column", levelId: "L1",
    placement: { kind: "point", position: { x: 3000, y: 2000 } }, size: { widthMm: 400, depthMm: 400, heightMm: 3000 } });
  expect(await check(m.head)).toMatchObject(question(800));
});
