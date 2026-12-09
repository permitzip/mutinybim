/**
 * @jest-environment node
 *
 * A class body from an add-on the open model pins draws in 3D. The host binds
 * each open model to its add-ons (`bindModelPacks`), and engine reads run
 * inside `withModelPacks`. The 3D view read class bodies with whatever set was
 * in force when it was called, which is the built-ins when the viewer redraws:
 * the model's louvre had no body in 3D, though the model's lint, schedules and
 * sections saw the add-on. `elementSolids` and `modelSolids` now read with the
 * model's add-ons in force, and the packs they read with stay part of the
 * reuse check, so unbinding the model takes the body away again.
 *
 * Fails on the old code: with the add-on bound to the model and no scope around
 * the call, the louvre had no solids.
 */
import { CLASS_POINT, CLASS_SOLIDS_POINT, hostVoidsOf, type ClassSolidPart, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import { bindModelPacks, contribute, definePack, PackSet, unbindModelPacks } from "../../bim-kernel/src/packs";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { elementSolids, modelSolids } from "../src/native-geometry";

const BLADES = 3;

const LOUVRE = definePack({ id: "zzmp", name: "ZZ louvres (model pin)", version: "1.0.0", kernel: "^1.12.0" }, [
  contribute(CLASS_POINT, [{ id: "zzmp.louvre", label: "Louvres", discipline: "general", recognize: { elementKinds: ["opening"], where: [{ path: "openingType", op: "equals", value: "louver" }] } }]),
  contribute(CLASS_SOLIDS_POINT, [
    {
      classId: "zzmp.louvre",
      label: "Louvre blades",
      solids(el, ctx) {
        if (el.kind !== "opening") return null;
        const v = hostVoidsOf(ctx.elements, el.hostId).find((x) => x.elementId === el.id);
        if (!v) return null;
        const xs = v.profile.map((p) => p.x);
        const ys = v.profile.map((p) => p.y);
        const [a, b, lo, hi] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        const out: ClassSolidPart[] = [];
        for (let i = 0; i < BLADES; i++) {
          const z = lo + ((i + 0.5) * (hi - lo)) / BLADES;
          const outline: Vec2[] = [{ x: a, y: -40 }, { x: b, y: -40 }, { x: b, y: 40 }, { x: a, y: 40 }];
          out.push({ shape: { form: "prism", outline, z0: ctx.floorMm + z - 10, z1: ctx.floorMm + z + 10, category: "equipment", role: "equipment" } });
        }
        return out;
      },
    },
  ]),
]);

function wallWithLouvre(modelId: string): ModelState {
  const m = twoLevels(modelId);
  m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "L1", size: { thicknessMm: 200, heightMm: 3000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
  m.ok({ type: "create_hosted", elementId: "o", kind: "opening", openingType: "louver", mark: "L1", hostId: "w", s: 3000, side: 1, size: { widthMm: 600, heightMm: 600 } });
  return m.head as ModelState;
}

const louvreSolids = (model: ModelState) => modelSolids(model).filter((s) => s.elementId === "o");

afterEach(() => {
  unbindModelPacks("mp-pinned");
});

describe("a class body from an add-on the model pins draws in 3D", () => {
  it("is drawn with the model's add-ons bound and no scope around the call", () => {
    const model = wallWithLouvre("mp-pinned");
    const el = model.elements.o;
    if (!el) throw new Error("no louvre");
    expect(elementSolids(el, undefined, model)).toEqual([]);
    bindModelPacks("mp-pinned", PackSet.create([LOUVRE]));
    const solids = elementSolids(el, undefined, model);
    expect(solids.map((s) => s.group)).toEqual(["equipment"]);
    expect(solids[0]?.mesh?.positions.length).toBe(BLADES * 24 * 3);
    expect(louvreSolids(model)).toHaveLength(1);
  });

  it("is not drawn for another model that does not pin the add-on", () => {
    bindModelPacks("mp-pinned", PackSet.create([LOUVRE]));
    const other = wallWithLouvre("mp-other");
    const el = other.elements.o;
    if (!el) throw new Error("no louvre");
    expect(elementSolids(el, undefined, other)).toEqual([]);
    expect(louvreSolids(other)).toEqual([]);
  });

  it("goes when the model is unbound: the reused scene follows the packs it was read with", () => {
    const model = wallWithLouvre("mp-pinned");
    bindModelPacks("mp-pinned", PackSet.create([LOUVRE]));
    expect(louvreSolids(model)).toHaveLength(1);
    unbindModelPacks("mp-pinned");
    expect(louvreSolids(model)).toEqual([]);
  });
});
