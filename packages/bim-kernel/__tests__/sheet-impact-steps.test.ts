/**
 * @jest-environment node
 *
 * A page runs the sheet check a little at a time, so clicks get in between. It must pause at every sheet and viewport
 * and find what the same check finds in one go.
 */
import { asRevision, DEFAULT_SETTINGS, executeCommand, findImpactedSheets, impactedSheetsSteps, type Command, type ModelState } from "../src";

const run = (model: ModelState, command: Command): ModelState => {
  const result = executeCommand(model, command);
  if (!result.ok) throw new Error(result.error.message);
  return { ...result.model, revision: asRevision(Number(model.revision) + 1) };
};
const line = (itemId: string, ownerId: string): Command => ({ type: "add_drawing_item", itemId, ownerId, shape: "line", points: [{ x: 20, y: 20 }, { x: 25, y: 20 }] });

const SHEETS = 6;
const empty: ModelState = { modelId: "steps", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
/** Six sheets, each with one detail view. */
const before = Array.from({ length: SHEETS }, (_, i): readonly Command[] => [
  { type: "create_sheet", sheetId: `s${i}`, number: `G-00${i}`, name: `Sheet ${i}` },
  { type: "create_view", viewId: `v${i}`, name: `View ${i}`, viewType: "detail" },
  { type: "place_viewport", viewportId: `vp${i}`, viewId: `v${i}`, sheetId: `s${i}`, center: { x: 300, y: 250 } },
]).flat().reduce(run, empty);

/** Runs the steps to the end and counts the pauses. */
function counted(after: ModelState) {
  const steps = impactedSheetsSteps(before, after);
  let pauses = 0;
  for (;;) {
    const step = steps.next();
    if (step.done) return { pauses, sheets: step.value };
    pauses++;
  }
}

test("pauses at every sheet and viewport and finds the same sheets as the check in one go", () => {
  const after = [line("note", "s1"), line("detail", "v4")].reduce(run, before);
  const { pauses, sheets } = counted(after);
  expect(sheets.map((s) => s.number)).toEqual(["G-001", "G-004"]);
  expect(sheets).toEqual(findImpactedSheets(before, after));
  expect(pauses).toBeGreaterThanOrEqual(SHEETS * 2);
});

test("pauses at every sheet when it compares them as drawn", () => {
  const after = { ...before, settings: { ...before.settings, projectName: "Renamed" } };
  const fast = counted(before).pauses;
  expect(counted(after).pauses).toBeGreaterThanOrEqual(fast + SHEETS * 3);
  expect(counted(after).sheets).toEqual(findImpactedSheets(before, after));
});

test("no change, no work", () => {
  expect(counted(before)).toEqual({ pauses: 0, sheets: [] });
});
