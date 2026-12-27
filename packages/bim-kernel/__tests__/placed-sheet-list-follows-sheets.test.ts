/**
 * @jest-environment node
 *
 * A live list of the sheets, placed on a cover sheet, follows them. Once it
 * had been drawn, adding, renaming, renumbering or removing another sheet left
 * the old list on the cover: only the older kind of sheet list was redrawn.
 */
import { buildSheetSceneFor, commandSchema, DEFAULT_SETTINGS, executeCommand, sheetBaseSceneStats, sheetDependsOn, type ModelState, type ViewProps } from "../src";

function run(model: ModelState, command: unknown): ModelState {
  const r = executeCommand(model, commandSchema.parse(command));
  if (!r.ok) throw new Error(r.error.message);
  return { ...r.model, revision: (model.revision + 1) as ModelState["revision"] };
}

const live = (cls: string): ViewProps => ({
  scheduleV2: {
    name: "Index",
    source: { kind: "classes", classes: [cls], includeSubclasses: true },
    columns: [{ id: "name", kind: "field", path: cls === "doc.sheet" ? "number" : "mark" }],
    filters: [],
    sort: [],
    groups: [],
    grandTotals: false,
    itemize: true,
    presentation: { kind: "list" },
    display: { textSizeMm: 2.5, emptyText: "NONE" },
  },
});
const OLD_LIST: ViewProps = { schedule: { category: "sheet_list", columns: [{ field: "number" }] } };

/** A cover with `props`' schedule on it, drawn once. */
function cover(props: ViewProps): ModelState {
  let m: ModelState = { modelId: "cover", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = run(m, { type: "create_sheet", sheetId: "G", number: "G-001", name: "Cover" });
  m = run(m, { type: "create_sheet", sheetId: "A", number: "A-101", name: "Floor plan" });
  m = run(m, { type: "create_view", viewId: "list", name: "Index", viewType: "schedule", props });
  m = run(m, { type: "place_viewport", viewportId: "vp", sheetId: "G", viewId: "list", center: { x: 200, y: 150 } });
  listed(m);
  return m;
}
const listed = (m: ModelState): string[] => buildSheetSceneFor(m, "G", { projectName: "T" }).primitives.flatMap((p) => (p.kind === "text" && p.size === 2.5 ? [p.text] : [])).filter((t) => /^[AGS]-\d/.test(t)).sort();

describe.each([["a live list", live("doc.sheet")], ["the older sheet list", OLD_LIST]])("%s of the sheets on a cover that was already drawn", (_name, props) => {
  it("shows a sheet that was added, renumbered or removed since", () => {
    let m = cover(props);
    expect(listed(m)).toEqual(["A-101", "G-001"]);
    m = run(m, { type: "create_sheet", sheetId: "S", number: "S-101", name: "Framing plan" });
    expect(listed(m)).toEqual(["A-101", "G-001", "S-101"]);
    m = run(m, { type: "set_sheet_properties", sheetId: "A", number: "A-102" });
    expect(listed(m)).toEqual(["A-102", "G-001", "S-101"]);
    m = run(m, { type: "delete_sheet", sheetId: "S" });
    expect(listed(m)).toEqual(["A-102", "G-001"]);
  });
});

it("warns that another sheet's unsaved change prints on the cover", () => {
  const m = cover(live("doc.sheet"));
  expect(sheetDependsOn(m, "G")("A", m.elements.A)).toBe(true);
});

it("a schedule that lists no sheets isn't redrawn when one is renamed", () => {
  const m = cover(live("arch.wall"));
  const builds = sheetBaseSceneStats().builds;
  listed(run(m, { type: "set_sheet_properties", sheetId: "A", name: "Ground floor plan" }));
  expect(sheetBaseSceneStats().builds).toBe(builds);
});
