/** @jest-environment node */
import { DEFAULT_SETTINGS, executeCommand, fieldProviderRegistry, measuredValue, withUpgradePolicy, type ModelState, type Revision, type Vec2 } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK } from "../src";

const packs = PackSet.create([ARCHITECTURE_PACK]);
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

function slabs(): ModelState {
  return withUpgradePolicy(() => true, () => withPackSet(packs, () => {
    let model: ModelState = { modelId: "slab-area", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const step = (command: Parameters<typeof executeCommand>[1]) => {
      const r = executeCommand(model, command);
      if (!r.ok) throw new Error(r.error.message);
      model = r.model;
    };
    step({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    step({ type: "create_element", elementId: "plain", kind: "slab", levelId: "L1", placement: { kind: "area", outline: rect(0, 0, 9000, 7000) }, size: { thickness: 137 } });
    step({ type: "create_element", elementId: "holed", kind: "slab", levelId: "L1", placement: { kind: "area", outline: rect(0, 0, 9000, 7000), holes: [rect(1100, 1300, 2800, 3400).reverse()] }, size: { thickness: 137 } });
    return model;
  }));
}

it("a slab's area field is net of its holes and matches its quantity", () => {
  withPackSet(packs, () => {
    const model = slabs();
    const field = fieldProviderRegistry().field("arch.slab", "area");
    const read = (id: string) => field?.read?.(model.elements[id]!, { elements: model.elements });
    expect(read("plain")).toBeCloseTo(63, 9);
    expect(read("holed")).toBeCloseTo(59.43, 9);
    expect(read("holed")).toBe(measuredValue(model.elements, "holed", "qto.area"));
  });
});
