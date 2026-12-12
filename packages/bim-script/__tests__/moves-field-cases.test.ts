/** @jest-environment node */
import {
  partBaseMm, partDefinition, relianceFor, resolveGeometry, savedSliderStatus, validityOf,
  type ModelState, type PartTypeDefinition, type Vec3,
} from "@permitzip/bim-kernel";
import { checkStraightMove, isMoveAnswerCurrent, type MoveAnswer } from "@permitzip/bim-lint";
import { twoLevels, type Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { checks, defineScript, runScript, sliceModel, units, workcells } from "../src";

/** A complete native-only model with no linked models. */
const NATIVE_ONLY: readonly [] = [];

// Synthetic rectangular test pieces in mm. Each edit goes through planCommit and changeset replay.
// Their faces are authored solids. Only the explicit proxy case supplies an outer bound.
type Frame = NonNullable<PartTypeDefinition["datumFrames"]>[number];
function place(m: Log, id: string, [x, y, z]: Vec3, [length, width, height]: Vec3, frame?: Frame, levelId = "L1") {
  const w = { param: "width" };
  const partType = partDefinition("Motion test pieces", {
    typeName: id, category: "generic",
    typeParams: [{ name: "width", label: "Width", kind: "length", unit: "mm" }],
    typeValues: { width }, instanceParams: [], connectors: [], tagFields: ["mark"],
    geometry: [{ kind: "box", center: [0, 0, 0], size: [length, w, height] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [length, w] }],
    source: { kind: "builtin", libraryVersion: "motion-test-v1" },
    ...(frame ? { datumFrames: [frame] } : {}),
  });
  m.ok({ type: "place_part", partId: id, typeId: id + "-type", partType, levelId, position: { x, y }, offsetMm: z, mark: id });
}

// Measure signed face overlap independently of the sweep solver. Negative values are gaps.
type Span = readonly [number, number];
function span(model: ModelState, id: string, axis: 0 | 1 | 2, delta = 0): Span {
  const p = model.elements[id];
  if (p?.kind !== "part" || p.rotationDeg !== 0 || p.mount) throw Error("Expected an upright test piece: " + id);
  const t = model.elements[p.typeId];
  if (t?.kind !== "part_type") throw Error("Missing test type");
  const pieces = resolveGeometry(t.definition, p.values);
  const b = pieces[0];
  if (pieces.length !== 1 || b?.kind !== "box") throw Error("Expected one box");
  const center = ([p.position.x, p.position.y, partBaseMm(model, p)] as const)[axis] + b.center[axis] + delta;
  return [center - b.size[axis] / 2, center + b.size[axis] / 2];
}
const overlap = (a: Span, b: Span) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]);

// The isolated host knows there are no linked objects. The stock editor cannot assume this.
async function sweep(model: ModelState, partId: string, axis?: Vec3, stroke = 0) {
  const script = defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run(ctx) {
    if (axis) {
      ctx.report("travel", checks.move(ctx, { partId, kind: "slide", localAxis: axis, from: units.mm(0), to: units.mm(stroke) }));
    } else {
      const saved = workcells.checkSavedSlide(ctx, partId);
      if (saved.check?.state !== "checked") throw Error("Expected an aligned saved slide");
      ctx.report("travel", saved.check.answer);
    }
  } });
  const out = await runScript(script, {
    slice: sliceModel(model, { all: true }, [], [], {}, { moveLinkInventoryComplete: true }),
    values: {}, scriptHash: "sha256:field-cases",
  });
  if (out.report?.[0]?.label !== "travel") throw Error(JSON.stringify(out));
  return out.report[0].value as unknown as MoveAnswer;
}

// A local dimension can rely on specified records. A complete travel check still expires on
// every revision, to catch new obstacles that were absent from the old model.
function measured(model: ModelState, ...ids: string[]) {
  const elementIds = ["L1", ...ids.flatMap(id => [id, id + "-type"])];
  const reliance = relianceFor(model, { elementIds });
  expect(reliance.facts).toHaveLength(elementIds.length);
  return (after: ModelState) => validityOf(after.elements, reliance).state;
}

it("Machine Workshop: stock width changes travel, then shifting the named guide requires realignment", async () => {
  const m = twoLevels("moves-workshop");
  place(m, "guide", [0, -78, 100], [40, 20, 40], { name: "Rail", originMm: [0, 0, 200], yawDeg: 0 });
  place(m, "shuttle", [0, -78, 300], [60, 40, 40], { name: "Shoe", originMm: [0, 0, 0], yawDeg: 0 });
  place(m, "stock", [160, 0, 300], [80, 84, 60]);
  m.ok({ type: "set_straight_slider", childId: "shuttle", attachment: {
    format: "mutiny.straight-slider.v1", parent: { partId: "guide", frame: "Rail" }, childFrame: "Shoe",
    from: { name: "Home", travelMm: 0 }, to: { name: "End", travelMm: 320 }, parked: "Home",
  } });
  const mount = measured(m.head, "guide", "shuttle");
  const rail = measured(m.head, "guide");
  const clear = await sweep(m.head, "shuttle");
  expect(clear.state).toBe("clear");
  expect(overlap(span(m.head, "shuttle", 1), span(m.head, "stock", 1))).toBe(-16);
  m.ok({ type: "set_parameters", id: "stock-type", scope: "type", values: { width: 140 } });
  const hit = await sweep(m.head, "shuttle");
  expect(isMoveAnswerCurrent(clear, hit)).toBe(false);
  expect([mount(m.head), rail(m.head)]).toEqual(["holds", "holds"]);
  expect(savedSliderStatus(m.head, "shuttle").state).toBe("aligned");
  expect(hit.state).toBe("blocked");
  expect(hit.contacts).toEqual([{ obstacleId: "stock", enterMm: 90, exitMm: 230 }]);
  const at160 = ([0, 1, 2] as const).map(i => overlap(span(m.head, "shuttle", i, i === 0 ? 160 : 0), span(m.head, "stock", i)));
  expect(Math.min(...at160)).toBe(12);
  const t = m.head.elements["guide-type"];
  if (t?.kind !== "part_type") throw Error("Missing guide type");
  m.ok({ type: "save_part_types", types: [{ typeId: t.id, definition: { ...t.definition,
    datumFrames: [{ name: "Rail", originMm: [0, -40, 200], yawDeg: 0 }],
  } }] });
  expect(savedSliderStatus(m.head, "shuttle").state).toBe("needs-realignment");
  m.ok({ type: "park_straight_slider", childId: "shuttle" });
  expect(overlap(span(m.head, "shuttle", 1), span(m.head, "stock", 1))).toBe(-28);
  expect((await sweep(m.head, "shuttle")).state).toBe("clear");
});

it("Spool Shop: the rectangular lift lug meets BR-01 mid-lift even though both ends clear", async () => {
  const m = twoLevels("moves-spool");
  // Vertical translation uses checks.move. A saved planar guide cannot describe this lift.
  place(m, "lug", [1600, 1500, 1000], [100, 220, 120]);
  place(m, "BR-01", [1600, 1500, 1270], [200, 140, 40]);
  const axis: Vec3 = [0, 0, 1];
  const lift = await sweep(m.head, "lug", axis, 500);
  expect(lift.contacts).toEqual([{ obstacleId: "BR-01", enterMm: 190, exitMm: 350 }]);
  // Check all 51 poses as controls for the continuous, closed interval.
  for (let z = 0; z <= 500; z += 10) {
    const pose = checkStraightMove(m.head, { partId: "lug", kind: "slide", localAxis: axis, fromMm: z, toMm: z  }, NATIVE_ONLY);
    expect([z, pose.state]).toEqual([z, z >= 190 && z <= 350 ? "blocked" : "clear"]);
  }
  const point: Vec3 = [1600, 1500, 1275];
  for (const i of [0, 1, 2] as const) {
    const a = span(m.head, "lug", i, i === 2 ? 220 : 0), b = span(m.head, "BR-01", i);
    expect(point[i]).toBeGreaterThan(Math.max(a[0], b[0]));
    expect(point[i]).toBeLessThan(Math.min(a[1], b[1]));
  }
  m.ok({ type: "move_elements", ids: ["BR-01"], delta: { x: 0, y: 250 } });
  expect(overlap(span(m.head, "lug", 1), span(m.head, "BR-01", 1))).toBe(-70);
  expect((await sweep(m.head, "lug", axis, 500)).state).toBe("clear");
});

it("Plant Floor: pulling SC-1 past D-1 distinguishes an exact hit from a linked outer bound", async () => {
  const m = twoLevels("moves-plant");
  place(m, "SC-1", [0, 600, 500], [600, 600, 600]);
  place(m, "mount", [0, 600, 100], [200, 200, 100]);
  place(m, "left", [-900, 1800, 500], [100, 4000, 1000]);
  place(m, "right", [900, 1800, 500], [100, 4000, 1000]);
  place(m, "steel", [0, 1800, 1200], [1200, 400, 100]);
  const axis: Vec3 = [0, 1, 0];
  const proxy = checkStraightMove(m.head, { partId: "SC-1", kind: "slide", localAxis: axis, fromMm: 0, toMm: 2400 },
    [{ id: "proxy", bound: { min: { x: -300, y: 1600, z: 200 }, max: { x: 300, y: 2000, z: 800 } } }]);
  expect(proxy.state).toBe("not-proven");
  expect(proxy.contacts).toEqual([]);
  expect(proxy.unresolvedEvidence).toMatchObject([{ obstacleId: "proxy", possibleSpanMm: [700, 1700] }]);
  place(m, "D-1", [0, 4800, 500], [600, 400, 600]);
  const clear = await sweep(m.head, "SC-1", axis, 2400);
  expect(clear.state).toBe("clear");
  const steel = measured(m.head, "D-1", "steel");
  const headroom = measured(m.head, "D-1", "SC-1");
  const alignment = measured(m.head, "mount", "SC-1");
  const width = measured(m.head, "left", "right");
  m.ok({ type: "move_elements", ids: ["D-1"], delta: { x: 0, y: -3000 } });
  const pull = await sweep(m.head, "SC-1", axis, 2400);
  expect(isMoveAnswerCurrent(clear, pull)).toBe(false);
  expect(pull.contacts).toEqual([{ obstacleId: "D-1", enterMm: 700, exitMm: 1700 }]);
  expect([0, 800, 1200, 2400].map(y => overlap(span(m.head, "SC-1", 1, y), span(m.head, "D-1", 1))))
    .toEqual([-700, 100, 400, -700]);
  expect([steel(m.head), headroom(m.head), alignment(m.head), width(m.head)])
    .toEqual(["may_not_hold", "may_not_hold", "holds", "holds"]);
  expect(span(m.head, "right", 0)[0] - span(m.head, "left", 0)[1]).toBe(1700);
});

it("Stay delivery: the south route has a 200 mm vertical overlap and a missing east underside prevents clearance", async () => {
  const m = twoLevels("moves-stay");
  place(m, "load", [0, -200, 1000], [400, 400, 2000]);
  place(m, "B-1", [0, -1630, 2100], [800, 640, 600]);
  place(m, "B-2", [1500, -200, 300], [640, 800, 600], undefined, "L2");
  const south = await sweep(m.head, "load", [0, -1, 0], 3000);
  expect(south.contacts).toEqual([{ obstacleId: "B-1", enterMm: 910, exitMm: 1950 }]);
  const hit = south.contacts[0]!;
  expect((100 * hit.enterMm) / 3000).toBeCloseTo(30.33, 2);
  expect((100 * hit.exitMm) / 3000).toBe(65);
  expect(overlap(span(m.head, "load", 2), span(m.head, "B-1", 2))).toBe(200);
  const east: Vec3 = [1, 0, 0];
  expect((await sweep(m.head, "load", east, 3000)).state).toBe("clear");
  // Simulate an incomplete restored snapshot. The normal editor must not create this orphan.
  const { L2: omitted, ...elements } = m.head.elements;
  expect(omitted?.kind).toBe("level");
  const gap = checkStraightMove({ ...m.head, elements }, { kind: "slide", partId: "load", localAxis: east, fromMm: 0, toMm: 3000  }, NATIVE_ONLY);
  expect(gap.state).toBe("not-proven");
  expect(gap.contacts).toEqual([]);
  expect(gap.unresolvedEvidence).toMatchObject([{ obstacleId: "B-2", possibleSpanMm: null, earliestPossibleMm: 0 }]);
});

it("a slider whose two poses have the same travel is refused, so Check travel never reads Clear for no travel", () => {
  const m = twoLevels("moves-zero-stroke");
  place(m, "guide", [0, -78, 100], [40, 20, 40], { name: "Rail", originMm: [0, 0, 200], yawDeg: 0 });
  place(m, "shuttle", [0, -78, 300], [60, 40, 40], { name: "Shoe", originMm: [0, 0, 0], yawDeg: 0 });
  const attachment = (toMm: number) => ({
    format: "mutiny.straight-slider.v1", parent: { partId: "guide", frame: "Rail" }, childFrame: "Shoe",
    from: { name: "A", travelMm: 500 }, to: { name: "B", travelMm: toMm }, parked: "A",
  });
  expect(m.refused({ type: "set_straight_slider", childId: "shuttle", attachment: attachment(500) })).toMatch(/different travel/);
  m.ok({ type: "set_straight_slider", childId: "shuttle", attachment: attachment(800) });
});
