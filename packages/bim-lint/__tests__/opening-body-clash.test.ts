/**
 * @jest-environment node
 *
 * A door or window is tested by the part of its class body that stands out
 * of its wall. The lint draws a wall whole, its door and window holes
 * included, so a duct through a door was already the wall's clash. But a
 * door's body can reach well into the room: an overhead door's tracks run
 * back from the wall under the ceiling, and its counterbalance sits above
 * the opening. A test firm's add-on gives a door such a part (a track 4 ft
 * long at 8 ft), and a duct along the wall through it is reported against
 * the door. A built-in door, whose frame and leaf stay in the wall, adds no
 * body, so a duct through it is still reported once, against the wall. The
 * door's body follows its wall when the wall moves or its level does.
 *
 * Fails on the old code: `elementShape` had no case for an opening, so no
 * door or window was ever tested and the duct through the track was clear.
 */
import { CLASS_POINT, CLASS_SOLIDS_POINT, hostVoidsOf, withUpgradePolicy, type ClassSolidPart, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { elementShape } from "../src";
import { IndexState } from "../src/index-state";
import { config, engineFor, FT, IN, Model, SUPPLY } from "./fixtures";

const TRACK_REACH_MM = 4 * FT;

/** A door whose leaf stays in the wall and whose track runs 4 ft into the room, at 7'-6" to 8'-6" above the sill. */
const OVERHEAD = definePack({ id: "zzoh", name: "ZZ overhead doors", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [
  contribute(CLASS_POINT, [{ id: "zzoh.door", label: "Overhead doors (test)", parent: "arch.door", discipline: "architecture" }]),
  contribute(CLASS_SOLIDS_POINT, [
    {
      classId: "zzoh.door",
      label: "Leaf and track",
      solids(el, ctx) {
        if (el.kind !== "opening") return null;
        const v = hostVoidsOf(ctx.elements, el.hostId).find((x) => x.elementId === el.id);
        if (!v) return null;
        const xs = v.profile.map((p) => p.x);
        const ys = v.profile.map((p) => p.y);
        const [a, b, lo] = [Math.min(...xs), Math.max(...xs), Math.min(...ys)];
        const leaf: Vec2[] = [{ x: a, y: -20 }, { x: b, y: -20 }, { x: b, y: 20 }, { x: a, y: 20 }];
        const track: Vec2[] = [{ x: a, y: 150 }, { x: a + 60, y: 150 }, { x: a + 60, y: TRACK_REACH_MM }, { x: a, y: TRACK_REACH_MM }];
        const at = ctx.floorMm + lo;
        return [
          { shape: { form: "prism", outline: leaf, z0: at, z1: at + 7 * FT, category: "doors_windows", role: "architecture" } },
          { shape: { form: "prism", outline: track, z0: at + 7.5 * FT, z1: at + 8.5 * FT, category: "equipment", role: "equipment" } },
        ] satisfies ClassSolidPart[];
      },
    },
  ]),
]);

/** A 40 ft wall along x on Level 1 with a 10 ft x 7 ft door D1 at its middle, and a duct along `duct` at `elevationFt`. */
function building(duct: ReadonlyArray<readonly [number, number]>, elevationFt: number, classId?: string): Model {
  return withUpgradePolicy(
    () => true,
    () => {
      const m = new Model();
      m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "lvl-1", size: { thicknessMm: 200, heightMm: 12 * FT }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 40 * FT, y: 0 } } });
      m.ok({ type: "create_hosted", elementId: "d1", kind: "opening", openingType: "door", mark: "D1", hostId: "w", s: 20 * FT, side: 1, size: { widthMm: 10 * FT, heightMm: 7 * FT } });
      if (classId) m.ok({ type: "set_element_class", elementIds: ["d1"], classId });
      m.duct("sa", SUPPLY, duct, elevationFt, { shape: "rect", width: 12 * IN, height: 8 * IN });
      return m;
    },
  );
}

function hardClashes(model: ModelState) {
  return engineFor(model)
    .check({ config: config({ ruleset: "issue" }) })
    .filter((f) => f.rule === "clash-hard")
    .map((f) => ({ ids: [...f.elementIds].sort(), message: f.message }));
}

const levelOf = (n: string) => (n === "Level 1" ? 0 : null);

describe("a door or window is tested by what its class body puts out of the wall", () => {
  it("a duct through an overhead door's track is reported against the door", () => {
    withPackSet(PackSet.create([OVERHEAD]), () => {
      // Along the wall, 2 ft into the room, at the track's height: it misses the wall and crosses the track.
      const m = building([[5, 2], [35, 2]], 8, "zzoh.door");
      const door = m.head.elements.d1;
      if (!door) throw new Error("no door");
      const shape = elementShape(m.head.elements, door, levelOf);
      // Only the track: the leaf is in the wall.
      expect(shape?.pieces()).toHaveLength(1);
      expect(shape?.box.min.y).toBeCloseTo(150, 0);
      const clashes = hardClashes(m.head);
      expect(clashes).toHaveLength(1);
      expect(clashes[0]?.ids).toEqual(["d1", "sa-s1"]);
      expect(clashes[0]?.message).toContain("door D1");
    });
  });

  it("a door that stays in its wall adds no body: a duct through it is the wall's clash, reported once", () => {
    // The first-party door: frame and leaf, closed, in the wall's thickness.
    const m = building([[18, -10], [18, 10]], 4);
    const door = m.head.elements.d1;
    if (!door) throw new Error("no door");
    expect(elementShape(m.head.elements, door, levelOf)).toBeNull();
    expect(hardClashes(m.head).map((c) => c.ids)).toEqual([["sa-s1", "w"]]);
  });

  it("the door's body follows its wall when the wall moves and when its level does", () => {
    withPackSet(PackSet.create([OVERHEAD]), () => {
      const m = building([[5, 2], [35, 2]], 8, "zzoh.door");
      const state = new IndexState(m.head.elements);
      state.buildAll();
      const steps = [
        () => m.ok({ type: "move_elements", ids: ["w"], delta: { x: 0, y: 3 * FT } }),
        () => m.ok({ type: "update_level", levelId: "lvl-1", elevationMm: 2 * FT }),
      ];
      for (const step of steps) {
        const before = state.body("d1")?.box;
        const changed = withUpgradePolicy(() => true, step);
        state.apply(m.head.elements, changed);
        const fresh = new IndexState(m.head.elements);
        fresh.buildAll();
        expect(state.body("d1")?.box).toEqual(fresh.body("d1")?.box);
        expect(state.body("d1")?.box).not.toEqual(before);
      }
    });
  });

  it("excludes the in-wall portion of a protruding track so an in-wall duct reports only the wall once", () => {
    const THROUGH_WALL_TRACK = definePack({ id: "zztw", name: "ZZ through-wall track (test)", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [
      contribute(CLASS_POINT, [{ id: "zztw.door", label: "Overhead doors with wall-centreline track (test)", parent: "arch.door", discipline: "architecture" }]),
      contribute(CLASS_SOLIDS_POINT, [
        {
          classId: "zztw.door",
          label: "Track starting at wall centreline and counterbalance above wall",
          solids(el, ctx) {
            if (el.kind !== "opening") return null;
            const v = hostVoidsOf(ctx.elements, el.hostId).find((x) => x.elementId === el.id);
            if (!v) return null;
            const xs = v.profile.map((p) => p.x);
            const ys = v.profile.map((p) => p.y);
            const [a, b, lo] = [Math.min(...xs), Math.max(...xs), Math.min(...ys)];
            // Track starts at y=0 (wall centreline, inside the 200 mm wall) and extends 4 ft into the room.
            const track: Vec2[] = [{ x: a, y: 0 }, { x: a + 60, y: 0 }, { x: a + 60, y: TRACK_REACH_MM }, { x: a, y: TRACK_REACH_MM }];
            // Hood sits above the 12 ft wall (12'-6" to 13'-6"), centred over the wall thickness.
            const hood: Vec2[] = [{ x: a, y: -80 }, { x: b, y: -80 }, { x: b, y: 80 }, { x: a, y: 80 }];
            const at = ctx.floorMm + lo;
            return [
              { shape: { form: "prism", outline: track, z0: at + 7.5 * FT, z1: at + 8.5 * FT, category: "equipment", role: "equipment" } },
              { shape: { form: "prism", outline: hood, z0: at + 12.5 * FT, z1: at + 13.5 * FT, category: "equipment", role: "equipment" } },
            ] satisfies ClassSolidPart[];
          },
        },
      ]),
    ]);

    withPackSet(PackSet.create([THROUGH_WALL_TRACK]), () => {
      // Paired case 1: 2 in. duct centred 50 mm off wall centreline, strictly inside the 200 mm wall.
      // Must report ONE hard clash (against the wall only, never duplicated against door D1).
      const mIn = withUpgradePolicy(() => true, () => {
        const m = new Model();
        m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "lvl-1", size: { thicknessMm: 200, heightMm: 12 * FT }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 40 * FT, y: 0 } } });
        m.ok({ type: "create_hosted", elementId: "d1", kind: "opening", openingType: "door", mark: "D1", hostId: "w", s: 20 * FT, side: 1, size: { widthMm: 10 * FT, heightMm: 7 * FT } });
        m.ok({ type: "set_element_class", elementIds: ["d1"], classId: "zztw.door" });
        m.duct("sa", SUPPLY, [[5, 50 / FT], [35, 50 / FT]], 8, { shape: "rect", width: 2 * IN, height: 2 * IN });
        return m;
      });
      expect(hardClashes(mIn.head).map((c) => c.ids)).toEqual([["sa-s1", "w"]]);

      // Paired case 2: same duct moved 2 ft into the room hits the protruding track — ONE clash against door D1 only.
      const mOut = withUpgradePolicy(() => true, () => {
        const m = new Model();
        m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "lvl-1", size: { thicknessMm: 200, heightMm: 12 * FT }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 40 * FT, y: 0 } } });
        m.ok({ type: "create_hosted", elementId: "d1", kind: "opening", openingType: "door", mark: "D1", hostId: "w", s: 20 * FT, side: 1, size: { widthMm: 10 * FT, heightMm: 7 * FT } });
        m.ok({ type: "set_element_class", elementIds: ["d1"], classId: "zztw.door" });
        m.duct("sa", SUPPLY, [[5, 2], [35, 2]], 8, { shape: "rect", width: 2 * IN, height: 2 * IN });
        return m;
      });
      expect(hardClashes(mOut.head).map((c) => c.ids)).toEqual([["d1", "sa-s1"]]);

      // Paired case 3: duct running above the wall at 13 ft still clashes with the hood above the wall top.
      const mAbove = withUpgradePolicy(() => true, () => {
        const m = new Model();
        m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "lvl-1", size: { thicknessMm: 200, heightMm: 12 * FT }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 40 * FT, y: 0 } } });
        m.ok({ type: "create_hosted", elementId: "d1", kind: "opening", openingType: "door", mark: "D1", hostId: "w", s: 20 * FT, side: 1, size: { widthMm: 10 * FT, heightMm: 7 * FT } });
        m.ok({ type: "set_element_class", elementIds: ["d1"], classId: "zztw.door" });
        m.duct("sa", SUPPLY, [[5, 0], [35, 0]], 13, { shape: "rect", width: 6 * IN, height: 6 * IN });
        return m;
      });
      expect(hardClashes(mAbove.head).map((c) => c.ids)).toEqual([["d1", "sa-s1"]]);
    });
  });
});
