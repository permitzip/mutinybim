/**
 * @jest-environment node
 *
 * A ceiling plan looks up, so where its cut passes through a door or window it sees the wall over the head: thin lines
 * along both faces between the jambs. Before this it left a blank gap, which reads as an opening to the wall's top.
 */
import { buildViewScene, paperToModel, type ModelState, type Vec2 } from "../src";
import { withModelStatePacks } from "../src/packs";
import { twoLevels, type Log } from "./a13a-fixtures";

/** A 200 mm wall, 3 m high, 6 m east along y = 0, with a plain opening from 1050 to 1950 along it. */
function wallWith(opening: { readonly sillMm?: number; readonly heightMm: number }): Log {
  const m = twoLevels("ceiling-plan-headers");
  m.ok({ type: "create_elements", idPrefix: "w", kind: "wall", levelId: "L1", points: [{ x: 0, y: 0 }, { x: 6000, y: 0 }], closed: false, size: { thicknessMm: 200, heightMm: 3000 } });
  m.ok({ type: "create_hosted", elementId: "o", kind: "opening", openingType: "opening", hostId: "w-1", s: 1500, side: 1, size: { widthMm: 900, heightMm: opening.heightMm }, values: { "opening.sill_mm": opening.sillMm ?? 0 } });
  return m;
}

type Line = readonly [number, number, number, number];
const round = (v: number) => Math.round(v * 10) / 10 + 0;

/** Lines along the wall's faces, in model mm, west end first: the thin ones, or the heavy ones of the cut wall. */
function onFaces(m: ModelState, pen: "thin" | "cut"): Line[] {
  return withModelStatePacks(m, () => {
    const { scene, frame } = buildViewScene(m, "v");
    return scene.primitives.flatMap((p): Line[] => {
      if (p.kind !== "line" || (p.pen === "thin") !== (pen === "thin")) return [];
      const [a, b] = [paperToModel(frame, p.a), paperToModel(frame, p.b)].sort((q, r) => q.x - r.x) as [Vec2, Vec2];
      const line: Line = [round(a.x), round(a.y), round(b.x), round(b.y)];
      return line[1] === line[3] && Math.abs(line[1]) === 100 ? [line] : [];
    }).sort((p, q) => p[1] - q[1] || p[0] - q[0]);
  });
}

function view(m: Log, viewType: "ceiling_plan" | "floor_plan", props: Readonly<Record<string, unknown>> = {}): Log {
  m.ok({ type: "create_view", viewId: "v", name: "View", viewType, crop: { min: { x: -500, y: -1000 }, max: { x: 6500, y: 1000 } }, props: { level: "Level 1", scale: 50, ...props } });
  return m;
}

const HEADER: readonly Line[] = [[1050, -100, 1950, -100], [1050, 100, 1950, 100]];
const BROKEN: readonly Line[] = [[0, -100, 1050, -100], [1950, -100, 6000, -100], [0, 100, 1050, 100], [1950, 100, 6000, 100]];

describe("the wall over an opening in a ceiling plan", () => {
  it("draws thin lines between the jambs on both faces, the cut faces still broken", () => {
    const m = view(wallWith({ heightMm: 2100 }), "ceiling_plan");
    expect(onFaces(m.head, "thin")).toEqual(HEADER);
    expect(onFaces(m.head, "cut")).toEqual(BROKEN);
  });

  it("does the same where the view sets its own cut below the head", () => {
    expect(onFaces(view(wallWith({ sillMm: 900, heightMm: 1500 }), "ceiling_plan", { cutHeightMm: 2200 }).head, "thin")).toEqual(HEADER);
  });

  it("leaves the gap blank where the opening reaches the wall's top", () => {
    const m = view(wallWith({ heightMm: 3000 }), "ceiling_plan");
    expect(onFaces(m.head, "thin")).toEqual([]);
    expect(onFaces(m.head, "cut")).toEqual(BROKEN);
  });

  it("draws the wall whole, with no thin lines, where the cut is over the head", () => {
    const m = view(wallWith({ heightMm: 2100 }), "ceiling_plan", { cutHeightMm: 2400 });
    expect(onFaces(m.head, "thin")).toEqual([]);
    expect(onFaces(m.head, "cut")).toEqual([[0, -100, 6000, -100], [0, 100, 6000, 100]]);
  });

  it("under a sloped top, draws only the stretch with wall over the head", () => {
    const m = view(wallWith({ heightMm: 2100 }), "ceiling_plan");
    const wall = m.head.elements["w-1"];
    if (wall?.kind !== "wall") throw new Error("not a wall");
    // The top rises 1 in 3 and passes the 2100 head at 1500, halfway along the opening.
    const sloped = { ...m.head, elements: { ...m.head.elements, "w-1": { ...wall, bodyProfile: [{ atMm: 0, baseMm: 0, topMm: 1600 }, { atMm: 6000, baseMm: 0, topMm: 3600 }] } } };
    expect(onFaces(sloped, "thin")).toEqual([[1500, -100, 1950, -100], [1500, 100, 1950, 100]]);
  });

  it("leaves floor plans, which look down, as they were", () => {
    const m = view(wallWith({ heightMm: 2100 }), "floor_plan");
    expect(onFaces(m.head, "thin")).toEqual([]);
    expect(onFaces(m.head, "cut")).toEqual(BROKEN);
  });
});
