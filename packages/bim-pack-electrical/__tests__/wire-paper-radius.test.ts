/** @jest-environment node */
import { VIEW_LINK_CORNER_RADIUS_FEATURE, builtinPartType, withUpgradePolicy, type Vec2 } from "@permitzip/bim-kernel";
import { defineScript, documents, runScript, sliceModel } from "@permitzip/bim-script";
import { Building } from "../../bim-kernel/__tests__/fixtures/electrical-building";
import {
  circuitGraphicsSchema, circuitJoinNear, circuitJoinsOnPaper, deriveCircuitGraphics,
  layoutCircuitGraphics, previewWireCurve, type CircuitGraphicsProps,
} from "../src/annotation/circuit-graphics";

// The 600 × 300 mm fixture symbols leave an L from (-leg, 0) through (0, 0) to (0, 1000).
function plan(leg = 150) {
  const b = new Building();
  b.place("p", "panel208", {}, "P", { x: -5000, y: 0 });
  b.place("a", "receptacle", {}, "A", { x: -leg - 300, y: 0 });
  b.place("b", "receptacle", {}, "B", { x: 0, y: 1150 });
  b.ok({ type: "create_service_link", linkId: "c", sourceId: "p", positions: [1], members: [{ elementId: "a" }, { elementId: "b" }] });
  b.ok({ type: "create_view", viewId: "v", name: "Power", viewType: "floor_plan", props: { level: "Level 1", discipline: "electrical", scale: 60 } });
  return b;
}

function graphics(b: Building, settings: CircuitGraphicsProps, scale = 60) {
  const m = b.head;
  const v = m.elements.v;
  if (v?.kind !== "view") throw new Error("Missing plan");
  const view = { ...v, props: { ...v.props, circuitGraphics: { homeRuns: false, ...settings } } };
  const shown = new Map(Object.values(m.elements).flatMap(p => p.kind === "part" ? [[p.id, p] as const] : []));
  const paper = ({ x, y }: Vec2) => ({ x: x / scale, y: -y / scale });
  const paths = deriveCircuitGraphics(m, view, shown, scale);
  const joins = circuitJoinsOnPaper(m, view, shown, scale, paper);
  return { path: paths[0]!.paths[0]!, joins, lines: layoutCircuitGraphics(paths, paper)[0]!.lines };
}

const rounded = { style: "chamfered", chamferRadiusMm: 1.5 } as const;

it.each([[150, 67.5], [320, 144], [600, 220], [800, 220]])("uses the whole available terminal leg (%i mm) only on request", (leg, automatic) => {
  const b = plan(leg);
  expect(graphics(b, { style: "chamfered" }).path[1]!.x).toBeCloseTo(-automatic);
  const { path } = graphics(b, rounded);
  expect(path[0]).toEqual({ x: -leg, y: 0 });
  expect(path.at(-1)).toEqual({ x: 0, y: 1000 });
  expect(path[1]!.x).toBeCloseTo(-90);
  for (const p of path.slice(1, -1)) expect(Math.hypot(p.x + 90, p.y - 90)).toBeCloseTo(90);
  expect(graphics(b, { ...rounded, style: "orthogonal" }).path[1]).toEqual({ x: 0, y: 0 });
});

it.each([48, 96])("prints, picks and previews a pinned wire at the same radius at 1:%i", scale => {
  const hints = { c: { waypoints: { "a|b": [{ x: -1200, y: 0 }, { x: -1200, y: 1150 }] } } };
  const { joins, lines } = graphics(plan(2000), { ...rounded, hints }, scale);
  const j = joins[0]!;
  expect(j.chamferRadiusMm).toBe(1.5);
  expect(j.points[1]!.x).toBeCloseTo(-1200 / scale - 1.5);
  expect(j.points.at(-2)!.x).toBeCloseTo(-1200 / scale + 1.5);
  expect(lines).toEqual([j.points]);
  expect(circuitJoinNear(joins, j.points[4]!, 0.01)?.linkId).toBe("c");
  const preview = previewWireCurve(j.points[0]!, j.waypointsPaper, j.points.at(-1)!, j.style, j.chamferRadiusMm);
  expect(preview).toHaveLength(j.points.length);
  preview.forEach((p, i) => {
    expect(p.x).toBeCloseTo(j.points[i]!.x);
    expect(p.y).toBeCloseTo(j.points[i]!.y);
  });
});

it("shares a short run between bends without crossing or duplicating tangent points", () => {
  const path = previewWireCurve({ x: -5, y: 0 }, [{ x: 0, y: 0 }, { x: 0, y: 2 }], { x: 5, y: 2 }, "chamfered", 1.5);
  expect(path[1]!.x).toBeCloseTo(-1);
  expect(path.at(-2)!.x).toBeCloseTo(1);
  for (let i = 1; i < path.length; i++) {
    expect(path[i]!.y).toBeGreaterThanOrEqual(path[i - 1]!.y);
    expect(path[i]).not.toEqual(path[i - 1]);
  }
});

it("leaves the unused part of a short shared leg for the next bend", () => {
  const path = previewWireCurve({ x: -0.5, y: 0 }, [{ x: 0, y: 0 }, { x: 0, y: 2 }], { x: 5, y: 2 }, "chamfered", 1.5);
  expect(path[0]).toEqual({ x: -0.5, y: 0 });
  expect(path.at(-2)!.x).toBeCloseTo(1.5);
  expect(path.filter(p => Math.abs(p.x) < 1e-8)).toHaveLength(1);
});

it("uses the same paper radius on switch legs", () => {
  const b = plan();
  for (const [partId, typeId, x, y] of [["sw", "builtin:switch-dimmer@1", 5000, 0], ["lt", "builtin:downlight-6-led@1", 8000, 3000]] as const) {
    b.ok({ type: "place_part", partId, typeId, partType: builtinPartType(typeId)!.definition, levelId: "lvl-1", position: { x, y }, values: { switch_leg: "a" } });
  }
  const { path, joins } = graphics(b, { ...rounded, showCircuits: false });
  expect(joins[0]?.kind).toBe("switch_leg");
  expect(path[1]!.x).toBeCloseTo(8000 - 90);
});

it("stores, preserves and resets the script option and refuses unsupported writes", async () => {
  const b = plan();
  const edit = defineScript({
    kind: "layout", reads: { kinds: ["view"] }, parameters: {},
    run(ctx) {
      documents.setCircuitGraphics(ctx, "v", rounded);
      documents.setCircuitGraphics(ctx, "v", { homeRuns: false });
      documents.setCircuitGraphics(ctx, "v", { chamferRadiusMm: null });
    },
  });
  const slice = { ...sliceModel(b.head, edit.manifest.reads), features: [VIEW_LINK_CORNER_RADIUS_FEATURE] };
  const result = await runScript(edit, { slice, values: {}, scriptHash: "wire-radius" });
  if (result.kind !== "edits") throw new Error("Expected graphics edits");
  expect(result.batches.flatMap(batch => batch.commands).map(c => c.type === "set_view_properties" && c.props.circuitGraphics)).toEqual([
    rounded, { ...rounded, homeRuns: false }, { style: "chamfered", homeRuns: false },
  ]);
  for (const n of [0, -1, NaN, Infinity]) expect(circuitGraphicsSchema.safeParse({ ...rounded, chamferRadiusMm: n }).success).toBe(false);
  const reason = withUpgradePolicy(() => false, () => b.refused({ type: "set_view_properties", viewId: "v", props: { circuitGraphics: rounded } }));
  expect(reason).toMatch(/older/);
});
