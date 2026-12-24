/**
 * @jest-environment node
 *
 * A room two ducted units supply, in the ventilation table: each unit's part
 * is read from the diffusers on its own ducts. Before this change the room was
 * counted whole for the unit whose zone holds it, and not at all for the other.
 */
import { resolve } from "node:path";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asElementId, elementsOfKind, registeredVentilationReader, zonesServedBy, type BimElement, type ModelState, type PartInstance } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { evaluateMultiZoneSystemFromModel, renderVentilationTable } from "@permitzip/bim-pack-mechanical";
import { KIT_EXAMPLE_SOURCES, RUNNER_CONTRACT } from "@permitzip/bim-script";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { runExample } from "../src/examples";

const REPO_ROOT = resolve(__dirname, "../../..");

describe("a room two ducted units supply", () => {
  let model: ModelState;
  beforeAll(async () => {
    installFirstPartyAddOns();
    const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, limits: RUNNER_CONTRACT });
    try {
      model = (await runExample(KIT_EXAMPLE_SOURCES["co2-outdoor-air-control"] ?? "", { repoRoot: REPO_ROOT, modelId: "shared-room", runner })).model;
      const rooms = elementsOfKind(model.elements, "space").filter((s) => s.number === "G101" || s.number === "G102");
      const zone: BimElement = { id: asElementId("t-zone"), kind: "zone", version: 1, authoredRev: {}, name: "Zone G", purpose: "thermal", spaceIds: rooms.map((s) => s.id), servedBy: at("RTU-G1").id };
      model = { ...model, elements: { ...model.elements, [zone.id]: zone } };
    } finally {
      runner.dispose();
    }
  }, 120_000);

  const at = (mark: string): PartInstance => {
    const found = elementsOfKind(model.elements, "part").find((p) => p.mark === mark);
    if (!found) throw new Error(`the example has no ${mark}`);
    return found;
  };
  /** RTU-G2 with one diffuser in the gym, and no zone of its own. */
  const withSecondUnit = (cfm: number, onFirstUnitsDuct = false): ModelState => {
    const first = at("RTU-G1");
    const { links: _ducts, ...loose } = first;
    const unit = onFirstUnitsDuct ? first : loose;
    const { links: _neck, ...diffuser } = at("SG-1");
    const [unitId, diffuserId, linkId] = [asElementId("t-g2"), asElementId("t-sg"), asElementId("t-link")];
    const added: Record<string, BimElement> = {
      [unitId]: { ...unit, id: unitId, mark: "RTU-G2", position: { ...unit.position, x: unit.position.x + 6000 } },
      [diffuserId]: { ...diffuser, id: diffuserId, mark: "SG-20", position: { ...diffuser.position, y: diffuser.position.y + 3000 }, values: { ...diffuser.values, airflow: cfm } },
      [linkId]: { id: linkId, kind: "service_link", version: 1, authoredRev: {}, ...(unit.partition ? { partition: unit.partition } : {}), trade: "mechanical", role: "branch", source: { elementId: unitId, port: "sa", positions: [] }, members: [{ elementId: diffuserId, connector: "neck" }], description: "" },
    };
    return { ...model, elements: { ...model.elements, ...added } };
  };
  const read = (m: ModelState) =>
    withModelStatePacks(m, () => {
      const unit = at("RTU-G1");
      const calc = evaluateMultiZoneSystemFromModel(m.elements, unit.id, { standard: "imc" });
      const zone = zonesServedBy(m.elements, unit.id)[0];
      if (!zone) throw new Error("no zone");
      return { calc, zone: registeredVentilationReader()?.zone(m.elements, zone.id), table: renderVentilationTable(m, { kind: "ventilation", scope: { kind: "model" } }) };
    });

  it("counts the share of the supply air the unit's own diffusers bring", () => {
    const before = read(model);
    const after = read(withSecondUnit(550));
    const total = (r: ReturnType<typeof read>): number => r.calc.zones.reduce((a, z) => a + z.vozCfm, 0);
    // The gym's 547.685 cfm × 1,650 / 2,200, and the office's 56.482 as before.
    expect(total(before)).toBeCloseTo(547.685 + 56.481667, 3);
    expect(total(after)).toBeCloseTo(547.685 * 0.75 + 56.481667, 3);
    // Its own supply air only: SG-20 isn't on RTU-G1's ducts.
    expect(after.calc.sumVpzCfm).toBe(2000);
    expect(after.zone?.systemNote).toMatch(/is shared with RTU-G2\. RTU-G1 brings 75% of the supply air there/);
    expect(after.table.dependsOn).toEqual(expect.arrayContaining(["t-g2", "t-sg", at("SG-1").id]));
  });

  it("counts the whole room when the other unit's diffuser states no airflow", () => {
    const after = read(withSecondUnit(0));
    expect(after.zone?.systemNote).toMatch(/gets outdoor air from RTU-G2 too\. Its whole need is counted for RTU-G1/);
    expect(after.zone?.servedBy?.comparison).not.toBe("short");
  });

  it("a diffuser both units blow through is neither one's, so no share is made up", () => {
    const after = read(withSecondUnit(550, true));
    expect(after.zone?.systemNote).toMatch(/Its whole need is counted for RTU-G1/);
  });
});
