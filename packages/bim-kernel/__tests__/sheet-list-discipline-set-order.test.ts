/**
 * @jest-environment node
 *
 * A live sheet list can sort by the sheets' place in the set, and print a
 * heading for each discipline. It could only sort by number (A before C before
 * G) and refused both fields.
 */
import { buildSheetSceneFor, commandSchema, DEFAULT_SETTINGS, executeCommand, fieldProviderRegistry, type ModelState, type Primitive, type ScheduleDefinitionV2 } from "../src";
import { evaluateScheduleV2 } from "../src/schedules/paper";
import { scheduleRowsOf } from "../src/schedules/rows";

function run(model: ModelState, command: unknown): ModelState {
  const r = executeCommand(model, commandSchema.parse(command), { id: "a", kind: "human", name: "A" });
  if (!r.ok) throw new Error(r.error.message);
  return { ...r.model, revision: (model.revision + 1) as ModelState["revision"] };
}

type SheetSpec = readonly [number: string, name: string, more?: { readonly discipline?: string; readonly sortOrder?: number }];
const SET: readonly SheetSpec[] = [
  ["Z-9", "Loose sketch"],
  ["C-101", "Site plan"],
  ["A-201", "Elevations"],
  ["S-101", "Framing plan"],
  ["A-101", "Floor plan"],
  ["G-001", "Cover"],
  ["A-10", "Demolition plan"],
];

function set(sheets: readonly SheetSpec[] = SET): ModelState {
  const empty: ModelState = { modelId: "set", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return sheets.reduce((m, [number, name, more]) => run(m, { type: "create_sheet", sheetId: number, number, name, ...more }), empty);
}

const list = (more: Partial<ScheduleDefinitionV2> = {}): ScheduleDefinitionV2 => ({
  name: "Drawing index",
  source: { kind: "classes", classes: ["doc.sheet"], includeSubclasses: true },
  columns: [{ id: "number", kind: "field", path: "number" }, { id: "name", kind: "field", path: "name" }],
  filters: [],
  sort: [{ path: "set_order", direction: "asc" }],
  groups: [],
  grandTotals: false,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.5, emptyText: "NONE" },
  ...more,
});
const HEADINGS = [{ path: "discipline", header: true, footer: false, totals: false }];

const rowsOf = (m: ModelState, def: ScheduleDefinitionV2) => scheduleRowsOf(m, def).rows;
/** Headings and sheet numbers, top to bottom. */
function read(m: ModelState, def: ScheduleDefinitionV2): string[] {
  const rows = rowsOf(m, def);
  return rows.rowKeys.flatMap((key, i) => [...(rows.groups ?? []).filter((g) => g.start === i).map((g) => `# ${g.label}`), key]);
}

describe("a live sheet list by discipline and set order", () => {
  it("sorts by the set, not by letter, and puts a sheet given its own order first", () => {
    expect(read(set(), list({ sort: [{ path: "number", direction: "asc" }] }))[0]).toBe("A-10");
    expect(read(set(), list())).toEqual(["G-001", "C-101", "S-101", "A-10", "A-101", "A-201", "Z-9"]);
    const own = set([...SET, ["A-001", "Read me first", { sortOrder: 1 }]]);
    expect(read(own, list())[0]).toBe("A-001");
  });

  it("heads each discipline by the name people read, in set order, and keeps a sheet that has none", () => {
    expect(read(set(), list({ groups: HEADINGS }))).toEqual(["# General", "G-001", "# Civil", "C-101", "# Structural", "S-101", "# Architectural", "A-10", "A-101", "A-201", "# Other", "Z-9"]);
  });

  it("prints the headings as rows on the sheet", () => {
    let m = run(set(), { type: "create_view", viewId: "list", name: "Index", viewType: "schedule", props: { scheduleV2: list({ groups: HEADINGS }) } });
    m = run(m, { type: "place_viewport", viewportId: "vp", sheetId: "G-001", viewId: "list", center: { x: 200, y: 150 } });
    const words = (model: ModelState) => buildSheetSceneFor(model, "G-001", { projectName: "T" }).primitives.filter((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text").sort((a, b) => a.at.y - b.at.y).map((p) => p.text);
    const headings = (model: ModelState) => words(model).filter((t) => ["GENERAL", "CIVIL", "STRUCTURAL", "ARCHITECTURAL", "OTHER"].includes(t));
    expect(headings(m)).toEqual(["GENERAL", "CIVIL", "STRUCTURAL", "ARCHITECTURAL", "OTHER"]);
    expect(words(m).join(" ")).not.toMatch(/DISCIPLINE:|\(NONE\)/);
    // A new sheet takes its place in the printed list.
    expect(words(run(m, { type: "create_sheet", sheetId: "S-001", number: "S-001", name: "Structural notes" }))).toContain("S-001");
  });

  it("keeps the headings in set order when the sheets inside go by title", () => {
    expect(read(set(), list({ groups: HEADINGS, sort: [{ path: "name", direction: "asc" }] }))).toEqual(["# General", "G-001", "# Civil", "C-101", "# Structural", "S-101", "# Architectural", "A-10", "A-201", "A-101", "# Other", "Z-9"]);
  });

  it("goes by the discipline a sheet was given before the one its number suggests, under one heading", () => {
    const m = set([["A-101", "Floor plan"], ["C-101", "Site plan"], ["A-102", "Paving", { discipline: "civil" }], ["X-1", "Odd one", { discipline: "structure" }]]);
    expect(read(m, list({ groups: HEADINGS }))).toEqual(["# Civil", "C-101", "A-102", "# Architectural", "A-101", "# Structural", "X-1"]);
  });

  it("prints both as columns, filters by discipline, and won't total a place in the set", () => {
    const columns: ScheduleDefinitionV2["columns"] = [{ id: "at", kind: "field", path: "set_order" }, { id: "d", kind: "field", path: "discipline" }, { id: "number", kind: "field", path: "number" }];
    const def = list({ columns, filters: [{ path: "discipline", op: "equals", value: "architectural" }] });
    expect(evaluateScheduleV2(rowsOf(set(), def), def).rows).toEqual([["4", "Architectural", "A-10"], ["5", "Architectural", "A-101"], ["6", "Architectural", "A-201"]]);
    expect(() => rowsOf(set(), list({ columns: [{ id: "at", kind: "field", path: "set_order", total: true }] }))).toThrow(/total/i);
  });

  it("offers both fields for sheets, and only for sheets", () => {
    const registry = fieldProviderRegistry();
    expect(registry.fieldsFor("doc.sheet").map((f) => f.path)).toEqual(expect.arrayContaining(["discipline", "set_order"]));
    expect(registry.fieldsFor("arch.wall").some((f) => f.path === "set_order")).toBe(false);
    expect(() => rowsOf(set(), list({ sort: [{ path: "sort_order", direction: "asc" }] }))).toThrow(/Did you mean "set_order"/);
  });
});
