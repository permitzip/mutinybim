import type { BimElement, ModelState } from "@permitzip/bim-kernel/types";
import { STEEL_BEAM_BODY } from "../src/bodies";
import { beamSectionUnresolved } from "../src/lint";
import { BEAM_SECTION_UNRESOLVED_RULE } from "../src/pack";

const beam = {
  id: "sample",
  kind: "beam",
  sectionName: "SYNTHETIC-UNKNOWN-260x310",
  start: { x: 0, y: 0 },
  end: { x: 6000, y: 0 },
  levelId: "L1",
} as unknown as BimElement;

const model = {
  elements: { sample: beam, L1: { id: "L1", kind: "level", name: "Level 1" } },
} as unknown as ModelState;

describe("unresolved steel beam sections", () => {
  it("omits clash geometry instead of guessing section dimensions", () => {
    const solids = STEEL_BEAM_BODY.solids(beam, { elements: model.elements, floorMm: 0 });
    expect(solids).toBeNull();
  });

  it("warns with the beam and unresolved section name", () => {
    expect(beamSectionUnresolved(model, beam)).toMatchObject({
      rule: "struct.beam_section_unresolved",
      severity: "warning",
      elementIds: ["sample"],
      message: expect.stringContaining('SYNTHETIC-UNKNOWN-260x310'),
    });
  });

  it("emits the warning from the registered pack lint rule", () => {
    const emit = jest.fn();
    BEAM_SECTION_UNRESOLVED_RULE.run({ model, emit } as never, beam);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      rule: "struct.beam_section_unresolved",
      severity: "warning",
      elementIds: ["sample"],
      message: expect.stringContaining("SYNTHETIC-UNKNOWN-260x310"),
    }));
  });

  it("keeps catalogue sections' normal clash body", () => {
    const known = { ...beam, sectionName: "W14X22" } as BimElement;
    const solids = STEEL_BEAM_BODY.solids(known, { elements: { ...model.elements, sample: known }, floorMm: 0 });
    const shape = solids?.[0]?.shape;
    expect(shape?.form).toBe("prisms");
    if (shape?.form === "prisms") expect(shape.blocks).toHaveLength(3);
    expect(beamSectionUnresolved({ ...model, elements: { ...model.elements, sample: known } }, known)).toBeNull();
  });
});
