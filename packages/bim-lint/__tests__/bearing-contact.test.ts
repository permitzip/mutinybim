/** @jest-environment node */
import { connectorSchema, BUILTIN_SERVICE_REGISTRY, withUpgradePolicy, isKnownSystemKind, partConnectorServiceProblems, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { config, engineFor, Model } from "./fixtures";

const service = "struct.gravity_load";
function body(sign: number, depth = 0, pointX = 0): PartTypeDefinition {
  return {
    familyName: "Support", typeName: "Rail", category: "generic", typeParams: [], typeValues: {}, instanceParams: [],
    connectors: [connectorSchema.parse({ id: "face", label: "Bearing", domain: "member", shape: "none", systemKind: service, position: [pointX, 0, 0], direction: [0, 0, sign] })],
    geometry: [{ kind: "box", center: [0, 0, -sign * (20 - depth)], size: [200, 100, 40] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [200, 100] }], tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "test" },
  };
}

function pair(depth = 0, pointX = 0, joined = true) {
  const m = new Model();
  for (const [i, partType] of [body(1, 0, pointX), body(-1, depth, pointX)].entries()) {
    m.ok({ type: "place_part", partId: "rail" + i, typeId: "type" + i, partType, levelId: "lvl-1", position: { x: 1000, y: 2000 }, offsetMm: 3000 });
  }
  if (joined) withUpgradePolicy(() => true, () => m.ok({ type: "join_parts", a: { elementId: "rail0", port: "face" }, b: { elementId: "rail1", port: "face" } }));
  return engineFor(m.head).check({ config: config() }).filter(f => f.rule.startsWith("clash-")).map(f => f.rule);
}

it("allows bearing-only connectors without creating a routed system", () => {
  expect(isKnownSystemKind(service)).toBe(false);
  expect(partConnectorServiceProblems(body(1))).toEqual([]);
  expect(partConnectorServiceProblems(body(1), BUILTIN_SERVICE_REGISTRY)).toHaveLength(1);
  const bad = { ...body(1), connectors: [{ ...body(1).connectors[0]!, systemKind: "supply_air" }] };
  expect(partConnectorServiceProblems(bad)).toHaveLength(1);
  const m = new Model();
  expect(m.try({ type: "save_part_types", types: [{ typeId: "invalid", definition: bad }] })).toMatch(/member/);
  expect(m.head.elements["invalid"]).toBeUndefined();
});
it("checks real geometry even between joined members", () => {
  expect(pair(0, 0, false)).toEqual(["clash-soft"]);
  expect(pair()).toEqual([]);
  expect(pair(10)).toEqual(["clash-hard"]);
  expect(pair(-5)).toEqual(["clash-soft"]);
  expect(pair(0, 200)).toEqual(["clash-soft"]);
});
