/**
 * @jest-environment node
 *
 * Emergency lighting modelled as specified (idea bank #21): a fixture's
 * emergency source and its role are read separately. Synthetic fixtures only.
 *
 * Before: a fixture flagged emergency and fed from an inverter ("INV-1") was
 * read as a battery pack (derated to 60 % at 90 minutes), and a sign-only type
 * given the exit/emergency combo profile lit the floor as emergency heads.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, builtinPartType, executeCommand, withUpgradePolicy, type Command, type ModelState, type PartTypeDefinition, type Revision } from "@permitzip/bim-kernel";
import { collectPlacedLuminaires } from "@permitzip/bim-pack-electrical";

installFirstPartyAddOns();

const FT = 304.8;

const SIGN: PartTypeDefinition = {
  familyName: "Edge-lit exit",
  typeName: "EX1",
  category: "lighting_fixture",
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [],
  geometry: [{ kind: "box", center: [0, 0, 100], size: [300, 60, 200] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [300, 60] }],
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "test" },
};

function build(signRole: string | null): ModelState {
  const panel = builtinPartType("builtin:panelboard-225@1")!;
  const troffer = builtinPartType("builtin:troffer-2x4-led-em@1")!;
  const commands: Command[] = [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    // A 277/480 V lighting inverter, made from the built-in panelboard (synthetic).
    { type: "save_part_types", types: [{ typeId: "type-inv", definition: { ...panel.definition, familyName: "Lighting inverter", typeName: "277/480 V", typeValues: { ...panel.definition.typeValues, voltage: 480 } } }, { typeId: troffer.id, definition: troffer.definition }] },
    { type: "place_part", partId: "inv-1", typeId: "type-inv", levelId: "L1", position: { x: 0, y: 0 }, mark: "INV-1" },
    { type: "place_part", partId: "em-1", typeId: troffer.id, levelId: "L1", position: { x: 10 * FT, y: 3 * FT }, offsetMm: 9 * FT, mark: "EM-1", values: { "electrical.egress_fixture": true } },
    { type: "create_service_link", linkId: "inv-1-c1", sourceId: "inv-1", members: [{ elementId: "em-1" }] },
    {
      type: "place_part",
      partId: "ex-1",
      typeId: "type-ex1",
      partType: SIGN,
      levelId: "L1",
      position: { x: 20 * FT, y: 3 * FT },
      offsetMm: 8 * FT,
      mark: "EX-1",
      values: { "electrical.photometric_profile": "exit_combo_wall_pack", "electrical.egress_fixture": true, ...(signRole ? { "electrical.emergency_role": signRole } : {}) },
    },
  ];
  return withUpgradePolicy(
    () => true,
    () => {
      let m: ModelState = { modelId: "em-source-role", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
      for (const cmd of commands) {
        const r = executeCommand(m, cmd);
        if (!r.ok) throw new Error(`${cmd.type} failed: ${r.error.message}`);
        m = r.model;
      }
      return m;
    },
  );
}

const photoOf = (model: ModelState, id: string) => {
  const found = collectPlacedLuminaires(model).find((l) => l.id === id);
  if (!found) throw new Error(`no luminaire ${id}`);
  return found.photo;
};

describe("emergency source and role, read separately", () => {
  it("a fixture flagged emergency on an inverter's circuit runs on the inverter: full output, no battery derate", () => {
    const em = photoOf(build("exit_sign"), "em-1");
    expect({ mode: em.emergencyMode, scale: em.emergencyScale, endOfDischarge: em.endOfDischargeFactor, sign: em.isExitSignOnly }).toEqual({ mode: "inverter", scale: 1, endOfDischarge: 1, sign: false });
  });

  it("a sign stated as an exit sign lights no floor, even with the combo profile", () => {
    const ex = photoOf(build("exit_sign"), "ex-1");
    expect({ sign: ex.isExitSignOnly, heads: ex.isEmergencyOnly, scale: ex.emergencyScale }).toEqual({ sign: true, heads: false, scale: 0 });
  });

  it("with no role stated, the sign is still read from its name and profile as before", () => {
    const ex = photoOf(build(null), "ex-1");
    expect({ sign: ex.isExitSignOnly, heads: ex.isEmergencyOnly }).toEqual({ sign: false, heads: true });
    expect(ex.emergencyScale).toBeGreaterThan(0);
  });
});
