/**
 * @jest-environment node
 *
 * A class body's run draws with its own direction and its own section. A
 * `KindSolidShape` run is "a straight run of one cross-section from a to b":
 * IFC export sweeps that section from a to b, and a `run_segment` draws tilted
 * to its fall, round as a cylinder. The 3D view drew a body's run as a level
 * square box `sizeMm` wide, whatever its rise and its section, so an overhead
 * door's sloped high-lift track lay flat, its round shaft was a square bar
 * and a rectangular track was as tall as it was wide.
 *
 * Fails on the old code: every run below came back as a level box with no
 * pitch and a square section.
 */
import { CLASS_POINT, CLASS_SOLIDS_POINT, hostVoidsOf, type ClassSolidPart, type ModelState } from "@permitzip/bim-kernel";
import { bindModelPacks, contribute, definePack, PackSet, unbindModelPacks } from "../../bim-kernel/src/packs";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { elementSolids } from "../src/native-geometry";

const MM = 0.001;
/** The sloped track's rise and plan run: a 5-12-13 triangle, 1300 mm long. */
const RISE = 500;
const RUN = 1200;
const SHAFT_DIAMETER = 40;
const TRACK = { shape: "rect", width: 60, height: 100 } as const;

const RUNS = definePack({ id: "zzrn", name: "ZZ overhead door runs", version: "1.0.0", kernel: "^1.12.0" }, [
  contribute(CLASS_POINT, [{ id: "zzrn.door", label: "Overhead doors (runs)", parent: "arch.door", discipline: "architecture" }]),
  contribute(CLASS_SOLIDS_POINT, [
    {
      classId: "zzrn.door",
      label: "Tracks and shaft",
      solids(el, ctx) {
        if (el.kind !== "opening") return null;
        const v = hostVoidsOf(ctx.elements, el.hostId).find((x) => x.elementId === el.id);
        if (!v) return null;
        const xs = v.profile.map((p) => p.x);
        const ys = v.profile.map((p) => p.y);
        const [a, b, lo] = [Math.min(...xs), Math.max(...xs), Math.min(...ys)];
        const at = ctx.floorMm + lo;
        return [
          // A high-lift track rising into the room.
          { shape: { form: "run", a: { x: a, y: 150, z: at + 2400 }, b: { x: a, y: 150 + RUN, z: at + 2400 + RISE }, size: TRACK, sizeMm: TRACK.width, category: "equipment", role: "equipment" } },
          // The counterbalance shaft across the opening.
          { shape: { form: "run", a: { x: a, y: 300, z: at + 3100 }, b: { x: b, y: 300, z: at + 3100 }, size: { shape: "round", diameter: SHAFT_DIAMETER }, sizeMm: SHAFT_DIAMETER, category: "equipment", role: "equipment" } },
          // A vertical track beside the opening.
          { shape: { form: "run", a: { x: a - 100, y: 100, z: at }, b: { x: a - 100, y: 100, z: at + 3000 }, size: TRACK, sizeMm: TRACK.width, category: "equipment", role: "equipment" } },
        ] satisfies ClassSolidPart[];
      },
    },
  ]),
]);

function wallWithDoor(): ModelState {
  const m = twoLevels("rn-model");
  m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "L1", size: { thicknessMm: 200, heightMm: 4000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
  m.ok({ type: "create_hosted", elementId: "d", kind: "opening", openingType: "door", mark: "D1", hostId: "w", s: 3000, side: 1, size: { widthMm: 3000, heightMm: 3000 } });
  m.ok({ type: "set_element_class", elementIds: ["d"], classId: "zzrn.door" });
  return m.head as ModelState;
}

afterEach(() => {
  unbindModelPacks("rn-model");
});

describe("a class body's run draws along its own direction with its own section", () => {
  it("a sloped track is tilted to its rise, a round shaft is a cylinder and an upright track stands up", () => {
    bindModelPacks("rn-model", PackSet.create([RUNS]));
    const model = wallWithDoor();
    const el = model.elements.d;
    if (!el) throw new Error("no door");
    const [track, shaft, upright] = elementSolids(el, undefined, model);

    expect(track?.shape).toBe("box");
    expect(track?.pitch).toBeCloseTo(Math.atan2(RISE, RUN), 6);
    // Length along the slope, then the section's height and width.
    expect(track?.size[0]).toBeCloseTo(1300 * MM, 6);
    expect(track?.size[1]).toBeCloseTo(TRACK.height * MM, 6);
    expect(track?.size[2]).toBeCloseTo(TRACK.width * MM, 6);

    expect(shaft?.shape).toBe("cylinder");
    expect(shaft?.pitch).toBeUndefined();
    expect(shaft?.size[0]).toBeCloseTo(3000 * MM, 6);
    expect(shaft?.size[1]).toBeCloseTo(SHAFT_DIAMETER * MM, 6);
    expect(shaft?.size[2]).toBeCloseTo(SHAFT_DIAMETER * MM, 6);

    expect(upright?.shape).toBe("box");
    expect(upright?.yaw).toBe(0);
    expect(upright?.size[0]).toBeCloseTo(TRACK.width * MM, 6);
    expect(upright?.size[1]).toBeCloseTo(3000 * MM, 6);
    expect(upright?.size[2]).toBeCloseTo(TRACK.height * MM, 6);
  });
});
