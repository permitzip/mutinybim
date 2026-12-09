/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { extractStairs3D } from "../src/photometrics/stairs";

installFirstPartyAddOns();

it.each([
  ["ordinary stair", false, false, "L2", 3600],
  ["implicit top with a non-story mezzanine", true, false, "L2", 3600],
  ["explicit top at a non-story mezzanine", true, true, "M", 1800],
] as const)("%s agrees with the architecture stair", (_name, mezzanine, explicitTop, topLevelId, riseMm) => {
  let model: ModelState = { modelId: "stair-level-parity", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const commands: Command[] = [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    ...(mezzanine ? [{ type: "create_level" as const, levelId: "M", name: "Mezzanine", elevationMm: 1800, buildingStory: false }] : []),
    { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 3600 },
    {
      type: "create_element", elementId: "stair", kind: "architecture.stair", levelId: "L1",
      placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } },
      size: { widthMm: 1200 },
      ...(explicitTop ? { values: { "architecture.top_level": "M" } } : {}),
    },
  ];
  for (const command of commands) {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
  }

  expect(extractStairs3D(model)).toEqual([
    expect.objectContaining({
      topLevelId, topLevelElevationMm: riseMm,
      flights: [expect.objectContaining({ z1: riseMm })],
    }),
  ]);
});
