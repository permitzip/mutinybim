/**
 * @jest-environment node
 *
 * A disconnect's every-rating callout used to be the mark, the voltage and
 * the enclosure. The switch ampacity and the fuse stayed on the equipment
 * and never reached the one-line. The rating line is the switch, and the
 * fuse when it differs.
 */
import { type ParamDef, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { electricalDiagramGraph } from "@permitzip/bim-pack-electrical";
import { Building } from "../../bim-kernel/__tests__/fixtures/electrical-building";

const num = (name: string, label: string, unit: "a" | "v"): ParamDef => ({ name, label, kind: "number", unit, min: 0 });
const text = (name: string, label: string): ParamDef => ({ name, label, kind: "text" });

function disconnectType(fused: boolean, amps: number, fuseA: number | null): PartTypeDefinition {
  return {
    familyName: fused ? "Disconnect switch, fused" : "Disconnect switch, non-fused",
    typeName: fused ? `${amps}A, ${fuseA}A fuses` : `${amps}A`,
    category: "electrical_equipment",
    typeParams: [
      num("bus_rating", "Switch rating", "a"),
      num("voltage", "Voltage", "v"),
      { name: "phases", label: "Phases", kind: "choice", choices: ["1", "3"] },
      text("enclosure", "Enclosure"),
      ...(fused ? [num("fuse_rating", "Fuses", "a")] : []),
    ],
    typeValues: { bus_rating: amps, voltage: 480, phases: "3", enclosure: "NEMA 3R", ...(fused && fuseA !== null ? { fuse_rating: fuseA } : {}) },
    instanceParams: [text("panel_name", "Name")],
    connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 300], size: [200, 150, 400] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [200, 150] }],
    tagFields: ["panel_name"],
    source: { kind: "builtin", libraryVersion: "test" },
  };
}

function linesOf(graph: ReturnType<typeof electricalDiagramGraph>, id: string): string[] {
  const walk = (nodes: typeof graph.roots): string[] | null => {
    for (const n of nodes) {
      if (n.elementId === id) return n.lines.map((l) => l.text);
      const found = walk(n.children);
      if (found) return found;
    }
    return null;
  };
  return walk(graph.roots) ?? [];
}

function place(b: Building, id: string, type: PartTypeDefinition, name: string): void {
  b.ok({ type: "place_part", partId: id, typeId: `t-${id}`, partType: type, levelId: "lvl-1", position: { x: 0, y: 0 }, mark: name, values: { panel_name: name } });
}

describe("a disconnect prints its rating on the one-line", () => {
  it("prints one fused line when the switch and the fuse are the same", () => {
    const b = new Building();
    place(b, "msd", disconnectType(true, 1200, 1200), "MSD-1");
    expect(linesOf(electricalDiagramGraph(b.head.elements, { detail: "full" }), "msd")).toEqual([
      "MSD-1",
      "1200A FUSED",
      "480Y/277V 3PH 4W",
      "NEMA 3R",
    ]);
  });

  it("prints the switch and a smaller fuse as two ratings", () => {
    const b = new Building();
    place(b, "ds", disconnectType(true, 100, 80), "DS-1");
    expect(linesOf(electricalDiagramGraph(b.head.elements), "ds")).toContain("100A, 80A FUSES");
  });

  it("prints the switch ampacity of a non-fused disconnect", () => {
    const b = new Building();
    place(b, "ds", disconnectType(false, 30, null), "DS-2");
    const lines = linesOf(electricalDiagramGraph(b.head.elements), "ds");
    expect(lines).toContain("30A");
    expect(lines.some((l) => l.includes("FUSE"))).toBe(false);
  });

  it("keeps the rating when the diagram is schematic", () => {
    const b = new Building();
    place(b, "msd", disconnectType(true, 1200, 1200), "MSD-1");
    expect(linesOf(electricalDiagramGraph(b.head.elements, { detail: "schematic" }), "msd")).toEqual(["MSD-1", "1200A FUSED"]);
  });

  it("leaves a custom equipment label as the engineer wrote it", () => {
    const b = new Building();
    place(b, "msd", disconnectType(true, 1200, 1200), "MSD-1");
    expect(linesOf(electricalDiagramGraph(b.head.elements, { labels: { equipment: ["{name}"] } }), "msd")).toEqual(["MSD-1"]);
  });
});
