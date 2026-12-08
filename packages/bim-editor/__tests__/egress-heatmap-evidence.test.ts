/** @jest-environment node */
import { DEFAULT_SETTINGS, executeCommand, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { buildPhotometricsHeatmap } from "../src/editor/electrical/photometrics-heatmap";

it("does not paint an unchecked corridor as measured dark cells", () => {
  const commands: Command[] = [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "add_architecture", levelId: "L1", walls: [], openings: [], casework: [],
      rooms: [{ roomId: "corridor", number: "01", name: "Egress Corridor",
        outline: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 1500 }, { x: 0, y: 1500 }] }] },
  ];
  let model: ModelState = { modelId: "dark-corridor", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const command of commands) {
    const edited = executeCommand(model, command);
    if (!edited.ok) throw new Error(edited.error.message);
    model = edited.model;
  }
  expect(buildPhotometricsHeatmap(model, "egress", "L1")).toMatchObject({
    overlay: null, pass: false, summary: expect.stringMatching(/not checked.*emergency fixture evidence/i),
  });
});
