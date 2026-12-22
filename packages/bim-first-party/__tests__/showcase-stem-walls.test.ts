/**
 * @jest-environment node
 *
 * S-531: concrete stem walls on a perimeter of continuous footings.
 */
import { buildSheetSceneFor, buildViewScene, sceneToSvg, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { elementShape } from "@permitzip/bim-lint";
import { wallSupportStatus } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { STEM_WALLS_EXTRA_IDS, STEM_WALLS_FOOTINGS, STEM_WALLS_OFFSET_MM, STEM_WALLS_RING_IDS, STEM_WALLS_SHEET, STEM_WALLS_TOP_OFFSET_MM, STEM_WALLS_VIEWS } from "../src/seed/showcase-stem-walls";

let model: ModelState;
beforeAll(() => {
  model = createShowcaseDemoModel("stem-walls-showcase");
});

const wall = (id: string) => {
  const el = model.elements[id];
  if (el?.kind !== "wall") throw new Error(`${id} is not a wall`);
  return el;
};
const values = (el: BimElement) => (el as { values?: Record<string, unknown> }).values ?? {};

describe("S-531 stem walls", () => {
  it("has a perimeter of four footings with a stem wall on each, plus a flush wall and a fixed wall", () => {
    expect(STEM_WALLS_FOOTINGS.every((f) => model.elements[f.id]?.kind === "component")).toBe(true);
    for (const id of [...STEM_WALLS_RING_IDS, ...STEM_WALLS_EXTRA_IDS]) {
      expect(wall(id).classId).toBe("struct.stem_wall");
      expect(values(wall(id))["struct.wall_support_id"]).toMatch(/^s531-f/);
    }
    expect(values(wall("s531-sw-6"))["struct.wall_support_mode"]).toBe("fixed");
    expect(values(wall("s531-sw-5"))["struct.wall_alignment"]).toBe("left");
    // SW6 is off-center by a chosen distance, and its centerline really is that far from the footing's.
    expect(values(wall("s531-sw-6"))["struct.wall_alignment"]).toBe("offset");
    expect(wall("s531-sw-6").start.y - (model.elements["s531-fx"] as { placement: { position: { y: number } } }).placement.position.y).toBeCloseTo(STEM_WALLS_OFFSET_MM, 0);
  });

  it("stands every wall on its footing top, narrower than the footing, with the footing untouched and f'c left blank", () => {
    for (const id of [...STEM_WALLS_RING_IDS, ...STEM_WALLS_EXTRA_IDS]) {
      const w = wall(id);
      expect(w.thickness).toBeLessThan(24 * 25.4);
      const shape = elementShape(model.elements, w, () => 0);
      if (!shape) throw new Error(`${id} has no body`);
      expect(shape.box.min.z).toBeCloseTo(STEM_WALLS_TOP_OFFSET_MM, 0);
      expect(wallSupportStatus(model.elements, w).state).toBe("ok");
      expect(values(w)["struct.wall_fc"]).toBeUndefined();
      expect(values(w)["struct.wall_reinf_notes"]).toBeUndefined();
    }
  });

  it("draws the plan, the section through two walls and the 3D view, and prints on S-531", () => {
    expect(buildViewScene(model, STEM_WALLS_VIEWS.plan).scene.primitives.length).toBeGreaterThan(10);
    expect(buildViewScene(model, STEM_WALLS_VIEWS.section).scene.primitives.length).toBeGreaterThan(10);
    expect(buildViewScene(model, STEM_WALLS_VIEWS.threeD).scene.primitives.length).toBeGreaterThan(10);
    const svg = sceneToSvg(buildSheetSceneFor(model, STEM_WALLS_SHEET, { projectName: "Showcase" }));
    expect(svg).toContain("S-531");
    expect(svg).toContain("CONCRETE STEM WALLS");
  });
});
