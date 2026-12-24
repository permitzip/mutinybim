/** @jest-environment node */
import { containsPoint, roomiestPoint, walkStart, type BimElement, type Vec2 } from "../src";

const rect = (x: number, y: number, w: number, h: number): Vec2[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
/** An L whose centroid falls outside it. */
const thinL: Vec2[] = [{ x: 0, y: 0 }, { x: 20000, y: 0 }, { x: 20000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 20000 }, { x: 0, y: 20000 }];

const model = (...items: object[]) => Object.fromEntries(items.map((e) => [(e as { id: string }).id, e])) as unknown as Record<string, BimElement>;
const level = (id: string, elevationMm: number) => ({ id, kind: "level", name: id.toUpperCase(), elevationMm });
const space = (id: string, levelId: string, outline: Vec2[]) => ({ id, kind: "space", number: "", name: id, levelId, bounds: { kind: "outline", outline } });
const slab = (id: string, outline: Vec2[]) => ({ id, kind: "slab", outline, thickness: 100, partition: { level: "L1" } });
const levels = [level("b1", -3000), level("l1", 0), level("l2", 4000)];

describe("where a walk starts", () => {
  it("is the ground floor's largest room when nothing in particular is in view", () => {
    const start = walkStart(model(...levels, space("closet", "l1", rect(0, 0, 1000, 1000)), space("hall", "l1", rect(2000, 0, 12000, 8000)), space("attic", "l2", rect(0, 0, 40000, 40000)), space("cellar", "b1", rect(0, 0, 40000, 40000))));
    expect(start).toMatchObject({ elementId: "hall", floorMm: 0 });
    expect(start?.at.x).toBeCloseTo(8000, -3);
    expect(start?.at.y).toBeCloseTo(4000, -2);
  });

  it("is the room being looked at, the inner one where two overlap", () => {
    const m = model(...levels, space("zone", "l1", rect(0, 0, 20000, 20000)), space("office", "l1", rect(1000, 1000, 3000, 3000)));
    expect(walkStart(m, { x: 2000, y: 2000 })?.elementId).toBe("office");
    expect(walkStart(m, { x: 15000, y: 15000 })?.elementId).toBe("zone");
    expect(walkStart(m, { x: 90000, y: 0 })?.elementId).toBe("zone");
  });

  it("stands clear of the walls of a bent room and looks down its length", () => {
    const start = walkStart(model(...levels, space("corridor", "l1", thinL)));
    expect(start).not.toBeNull();
    if (!start) return;
    expect(containsPoint(thinL, start.at)).toBe(true);
    const at = roomiestPoint(thinL);
    expect(at).toEqual(start.at);
    // Each leg is 2000 mm wide, so this is close to its middle.
    expect(Math.min(start.at.x, start.at.y)).toBeGreaterThan(800);
    expect(Math.hypot(start.toward.x - start.at.x, start.toward.y - start.at.y)).toBeGreaterThan(9000);
  });

  it("falls back to the floors, and to nothing in an empty model", () => {
    expect(walkStart(model(...levels, slab("pad", rect(0, 0, 9000, 6000))))).toMatchObject({ elementId: "pad" });
    expect(walkStart(model(...levels))).toBeNull();
    expect(walkStart(model())).toBeNull();
  });
});
