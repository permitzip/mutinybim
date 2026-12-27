/**
 * @jest-environment node
 *
 * A damaged file can lose what a pipe joins. The sewer walk and the water
 * riser must stop and say so. Quietly leaving that branch out would pass a
 * drain nobody walked, or draw a riser without its fixtures.
 */
import { asElementId, type DiagramNode, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyPacks } from "@permitzip/bim-kernel/packs";
import { PLUMBING_GAS_PACK, outfallWalk } from "../src";
import { layoutWaterRiser } from "../src/diagrams/water-riser-layout";
import { SewerSite } from "./p13-fixtures";

describe("damaged connections", () => {
  beforeAll(() => installFirstPartyPacks([PLUMBING_GAS_PACK]));

  it("stops the sewer walk at a fitting whose connection doesn't say what it joins", () => {
    const s = new SewerSite();
    s.manhole({ invertFt: -12, rimFt: -14 });
    s.drawDrain();
    s.slope([[-300, -400], [-400, -500]]);
    s.linkToPart("mh-1");
    const [, last] = s.segments;
    if (!last) throw new Error("no drain");
    const damaged: ModelState = JSON.parse(JSON.stringify(s.model()), (_key, value) => {
      if (value?.kind !== "run_fitting") return value;
      const [first, ...rest] = value.ports;
      return { ...value, ports: [{ ...first, link: { port: first.link.port } }, ...rest] };
    });
    expect(() => outfallWalk(damaged, last)).toThrow(/^Drain fitting .+ has a connection that doesn't say what it joins\.$/);
  });

  it("stops the water riser at a tee whose first branch is missing", () => {
    const node = (id: string, role: NonNullable<DiagramNode["role"]>, children: readonly DiagramNode[]): DiagramNode => ({
      id, elementId: asElementId(id), kind: "equipment", labelKind: "equipment", name: id.toUpperCase(), lines: [],
      levelId: asElementId("lvl-1"), service: "domestic_cold_water", role, at: { x: 0, y: 0, z: 0 }, children,
    });
    const root = node("meter", "source", [node("tee", "branch", [node("lost", "terminal", []), node("sink", "terminal", [])])]);
    const levels = [{ id: asElementId("lvl-1"), name: "Level 1", elevationMm: 0 }];
    expect(layoutWaterRiser([root], levels).nodes.map((n) => n.id)).toContain("sink");
    const damaged: DiagramNode = JSON.parse(JSON.stringify(root), (_key, value) => (value?.id === "lost" ? null : value));
    expect(() => layoutWaterRiser([damaged], levels)).toThrow("The first branch after TEE on the water riser is missing.");
  });
});
