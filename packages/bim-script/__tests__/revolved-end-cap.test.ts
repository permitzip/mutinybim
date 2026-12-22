/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { MeshCache } from "@permitzip/bim-geometry";
import { partGeometryReady, setPartMeshProvider } from "@permitzip/bim-kernel";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { parts, units } from "../src";

installFirstPartyAddOns();
const { mm } = units;

function stub() {
  const part = parts.part("Turned stock", { type: "Diagonal", category: "generic" });
  part.revolve(parts.polygon([
    [mm(0), mm(0)], [mm(100), mm(100)], [mm(95), mm(105)], [mm(-5), mm(5)],
  ]), { on: "plan", at: mm(40), axis: [[mm(0), mm(0)], [mm(100), mm(100)]] });
  for (const [id, x, direction] of [["start", 0, -1], ["end", 100, 1], ["inward", 0, 1], ["buried", 50, -1]] as const) {
    part.connectorAt({
      id, label: id, domain: "pipe", systemKind: "other", shape: "round",
      diameter: mm(10 * Math.SQRT2), at: [mm(x), mm(x), mm(40)], facing: [direction, direction, 0],
    });
  }
  return part;
}

it("checks the true end caps of a diagonal revolve before the mesh provider is loaded", async () => {
  expect(partGeometryReady()).toBe(false);
  const before = stub().check().warnings;
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  try {
    const after = stub().check().warnings;
    expect(after).toEqual([expect.stringContaining("inward"), expect.stringContaining("buried")]);
    expect(before).toEqual(after);
  } finally {
    setPartMeshProvider(null);
  }
});

it("keeps the warning if another solid covers the end cap", () => {
  const part = stub();
  part.box({ length: mm(30), width: mm(30), height: mm(80) });
  expect(part.check().warnings).toContainEqual(expect.stringContaining("start is inside"));
});
