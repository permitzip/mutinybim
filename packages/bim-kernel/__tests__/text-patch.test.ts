import {
  DEFAULT_SETTINGS,
  asElementId,
  asRevision,
  commandSchema,
  executeCommand,
  noteContentFingerprint,
  withUpgradePolicy,
  type DrawingItem,
  type ModelState,
  type PartInstance,
  type PartTypeElement,
  type Sheet,
  type ViewElement,
} from "../src";
import { FORM_SCHEDULE_POINT } from "../src/schedules/forms/evaluate";
import { empty as emptyForm } from "../src/schedules/forms/support";
import { PackSet, contribute, definePack, withPackSet } from "../src/packs";

function emptyModel(id: string): ModelState {
  return { modelId: id, revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

function run(model: ModelState, raw: Record<string, unknown> & { type: string }): ModelState {
  const parsed = commandSchema.parse(raw);
  const res = withUpgradePolicy(() => true, () => executeCommand(model, parsed));
  if (!res.ok) throw new Error(`Command ${raw.type} failed: ${res.error.message}`);
  return res.model;
}

function tryRun(model: ModelState, raw: Record<string, unknown> & { type: string }) {
  const parsed = commandSchema.parse(raw);
  return withUpgradePolicy(() => true, () => executeCommand(model, parsed));
}

function baseModelWithSheet(): ModelState {
  let m = emptyModel("text-patch-test");
  m = run(m, {
    type: "create_level",
    levelId: "lvl-1",
    name: "Level 1",
    elevationMm: 0,
  });
  m = run(m, {
    type: "create_sheet",
    sheetId: "sheet-1",
    number: "G-101",
    name: "General Notes",
    fields: { drawn_by: "K. Engineer", project_title: "North Tower Phase 1" },
  });
  m = run(m, {
    type: "set_sheet_properties",
    sheetId: "sheet-1",
    revisions: [
      { number: "1", date: "2026-11-01", description: "Issued for Permit" },
      { number: "2", date: "2026-12-01", description: "Addendum 1 Draft" },
    ],
  });
  return m;
}

describe("kernel unified text-patching across all text surfaces", () => {
  test("edit_text_note patches substrings across styled runs while preserving bold/italic/list formatting and supports append/insert/remove", () => {
    let m = baseModelWithSheet();
    m = run(m, {
      type: "create_text_note",
      itemId: "spec-note",
      ownerId: "sheet-1",
      at: { x: 40, y: 40 },
      width: 220,
      paragraphs: [
        { list: { kind: "numbered", level: 0 }, runs: [{ text: "Provide " }, { text: "Schedule 40", bold: true }, { text: " steel pipe for all risers." }] },
        { list: { kind: "numbered", level: 0 }, runs: [{ text: "Hydrostatic test at ", italic: true }, { text: "100 PSI", bold: true, italic: true }, { text: " for 2 hours." }] },
        { list: { kind: "numbered", level: 0 }, runs: [{ text: "Temporary note to delete." }] },
      ],
    });

    const noteEl = m.elements["spec-note"] as DrawingItem;
    const fp = noteContentFingerprint(noteEl);

    // Ambiguous match without all: true must refuse cleanly.
    const ambig = tryRun(m, {
      type: "edit_text_note",
      itemId: "spec-note",
      expectedContent: fp,
      replace: [{ old: "for", new: "FOR" }],
    });
    expect(ambig.ok).toBe(false);
    if (!ambig.ok) expect(ambig.error.message).toMatch(/matched.*2 times/i);

    // Targeted replace (preserving bold on "Schedule 80" and italic+bold on "150 PSI"),
    // plus remove paragraph 2, insert at 1, and append at end in a single atomic command.
    m = run(m, {
      type: "edit_text_note",
      itemId: "spec-note",
      expectedContent: fp,
      replace: [
        { old: "Schedule 40", new: "Schedule 80" },
        { old: "100 PSI", new: "150 PSI" },
      ],
      removeParagraphs: [2],
      insertParagraphs: [{ at: 1, paragraphs: [{ list: { kind: "numbered", level: 0 }, runs: [{ text: "Inserted seismic bracing requirement." }] }] }],
      appendParagraphs: [{ list: { kind: "numbered", level: 0 }, runs: [{ text: "ADDENDUM 1: Field verify clearances.", bold: true }] }],
    });

    const updated = m.elements["spec-note"] as DrawingItem;
    const paras = updated.note!.paragraphs;
    expect(paras).toHaveLength(4);
    // Bold run preserved on replaced substring!
    expect(paras[0]!.runs).toEqual([
      { text: "Provide " },
      { text: "Schedule 80", bold: true },
      { text: " steel pipe for all risers." },
    ]);
    expect(paras[0]!.list).toEqual({ kind: "numbered", level: 0 });
    expect(paras[1]!.runs[0]!.text).toBe("Inserted seismic bracing requirement.");
    expect(paras[2]!.runs).toEqual([
      { text: "Hydrostatic test at ", italic: true },
      { text: "150 PSI", bold: true, italic: true },
      { text: " for 2 hours." },
    ]);
    expect(paras[3]!.runs[0]!.bold).toBe(true);
    expect(paras[3]!.runs[0]!.text).toContain("ADDENDUM 1");
  });

  test("update_drawing_item patches plain text annotations with textReplace", () => {
    let m = baseModelWithSheet();
    m = run(m, {
      type: "add_drawing_item",
      itemId: "plain-label",
      ownerId: "sheet-1",
      shape: "text",
      points: [{ x: 100, y: 120 }],
      text: "SEE DETAIL 3/M-501 FOR CURB",
    });
    m = run(m, {
      type: "update_drawing_item",
      itemId: "plain-label",
      textReplace: [{ old: "3/M-501", new: "4/M-502" }],
    });
    expect((m.elements["plain-label"] as DrawingItem).text).toBe("SEE DETAIL 4/M-502 FOR CURB");
  });

  test("edit_field_block patches template text and individual keynotes via templateReplace and keynotePatch", () => {
    let m = baseModelWithSheet();
    m = run(m, {
      type: "add_field_block",
      itemId: "block-tpl",
      sheetId: "sheet-1",
      at: { x: 50, y: 50 },
      block: { template: "PROJECT: {project_name} — DRAFT REVIEW COPY" },
    });
    m = run(m, {
      type: "edit_field_block",
      itemId: "block-tpl",
      templateReplace: [{ old: "DRAFT REVIEW COPY", new: "ISSUED FOR CONSTRUCTION" }],
    });
    expect((m.elements["block-tpl"] as DrawingItem).block?.template).toBe("PROJECT: {project_name} — ISSUED FOR CONSTRUCTION");

    m = run(m, {
      type: "add_field_block",
      itemId: "block-keynotes",
      sheetId: "sheet-1",
      at: { x: 300, y: 50 },
      block: {
        template: "KEYNOTES",
        title: "KEYNOTES",
        table: {
          kind: "keynotes",
          sheetId: "sheet-1",
          table: {
            id: "kn-1",
            revision: 1,
            name: "Sheet Keynotes",
            keynotes: [
              { key: "1", text: "Provide 1-inch insulation on all supply runs.", group: "Piping" },
              { key: "2", text: "Verify damper access door clearance.", group: "Duct" },
              { key: "3", text: "Obsolete note." },
            ],
          },
        },
      },
    });
    m = run(m, {
      type: "edit_field_block",
      itemId: "block-keynotes",
      keynotePatch: {
        replace: [{ key: "1", replace: [{ old: "1-inch", new: "1.5-inch" }] }],
        remove: ["3"],
        upsert: [{ key: "4", text: "Coordinate seismic restraint at slab.", group: "General" }],
      },
    });
    const kn = (m.elements["block-keynotes"] as DrawingItem).block?.table;
    expect(kn?.kind).toBe("keynotes");
    if (kn?.kind === "keynotes") {
      expect(kn.table.keynotes).toEqual([
        { key: "1", text: "Provide 1.5-inch insulation on all supply runs.", group: "Piping" },
        { key: "2", text: "Verify damper access door clearance.", group: "Duct" },
        { key: "4", text: "Coordinate seismic restraint at slab.", group: "General" },
      ]);
    }
  });

  test("set_sheet_properties patches title-block fields and revision rows via fieldReplace and revisionPatch", () => {
    let m = baseModelWithSheet();
    m = run(m, {
      type: "set_sheet_properties",
      sheetId: "sheet-1",
      fieldReplace: { project_title: [{ old: "Phase 1", new: "Phase 2" }] },
      revisionPatch: {
        replace: [{ number: "2", replace: [{ old: "Draft", new: "Final" }] }],
        upsert: [{ number: "3", date: "2026-12-06", description: "Issued for Construction" }],
      },
    });
    const sheet = m.elements["sheet-1"] as Sheet;
    expect(sheet.props?.fields?.project_title).toBe("North Tower Phase 2");
    expect(sheet.props?.fields?.drawn_by).toBe("K. Engineer");
    expect(sheet.props?.revisions).toEqual([
      { number: "1", date: "2026-11-01", description: "Issued for Permit" },
      { number: "2", date: "2026-12-01", description: "Addendum 1 Final" },
      { number: "3", date: "2026-12-06", description: "Issued for Construction" },
    ]);
  });

  test("set_parameters and set_element_values support textReplace on schedule cells (instance, type, and generic values)", () => {
    let m = baseModelWithSheet();
    m = run(m, {
      type: "save_part_types",
      types: [
        {
          typeId: "type-unit",
          definition: {
            familyName: "Unit",
            typeName: "Unit-A",
            category: "mechanical_equipment",
            geometry: [{ kind: "box", center: [0, 0, 300], size: [600, 600, 600] }],
            symbol: [{ kind: "rect", center: [0, 0], size: [600, 600], pen: "medium" }],
            tagFields: ["mark"],
            source: { kind: "builtin", libraryVersion: "1.0.0" },
            connectors: [],
            typeParams: [{ name: "sequence", label: "Sequence", kind: "text", default: "Run at 40% minimum speed on occupied schedule." }],
            instanceParams: [{ name: "serves", label: "Serves", kind: "text", default: "Zones 1A and 1B" }],
            typeValues: { sequence: "Run at 40% minimum speed on occupied schedule." },
          },
        },
      ],
    });
    m = run(m, {
      type: "place_part",
      partId: "unit-1",
      typeId: "type-unit",
      levelId: "lvl-1",
      position: { x: 1000, y: 1000 },
      mark: "U-1",
      values: { serves: "Zones 1A, 1B & Corridor" },
    });

    // Patch type-level schedule cell string
    m = run(m, {
      type: "set_parameters",
      id: "unit-1",
      scope: "type",
      textReplace: { sequence: [{ old: "40%", new: "50%" }] },
    });
    expect((m.elements["type-unit"] as PartTypeElement).definition.typeValues.sequence).toBe(
      "Run at 50% minimum speed on occupied schedule.",
    );

    // Patch instance-level schedule cell string
    m = run(m, {
      type: "set_parameters",
      id: "unit-1",
      scope: "instance",
      textReplace: { serves: [{ old: "Corridor", new: "Lobby" }] },
    });
    expect((m.elements["unit-1"] as PartInstance).values.serves).toBe("Zones 1A, 1B & Lobby");

    // Patch element value via set_element_values (e.g., space/room/generic schedule remarks)
    m = run(m, {
      type: "create_space",
      spaces: [
        {
          spaceId: "sp-1",
          levelId: "lvl-1",
          name: "Room 101",
          number: "101",
          outline: [
            { x: 0, y: 0 },
            { x: 3000, y: 0 },
            { x: 3000, y: 3000 },
            { x: 0, y: 3000 },
          ],
        },
      ],
    });
    m = run(m, {
      type: "set_element_values",
      elementIds: ["sp-1"],
      values: { "notes.finish": "Epoxy floor with 4-inch rubber base." },
    });
    m = run(m, {
      type: "set_element_values",
      elementIds: ["sp-1"],
      textReplace: { "notes.finish": [{ old: "4-inch", new: "6-inch" }] },
    });
    const sp = m.elements[asElementId("sp-1")] as { values?: Record<string, unknown> };
    expect(sp.values?.["notes.finish"]).toBe("Epoxy floor with 6-inch rubber base.");
  });

  test("edit_schedule patches titles, headings, headers, and notes on BOTH list schedules and form schedules", () => {
    let m = baseModelWithSheet();
    // 1. List schedule (v2)
    m = run(m, {
      type: "create_view",
      viewId: "sched-list",
      viewType: "schedule",
      name: "Equipment Schedule",
      props: {
        scheduleV2: {
          name: "Equipment Schedule (Draft)",
          source: { kind: "classes", classes: ["mep.part"], includeSubclasses: false },
          columns: [
            { id: "mark", kind: "field", path: "mark", heading: "MARK" },
            { id: "flow", kind: "parameter", path: "flow", heading: "AIRFLOW (CFM)" },
          ],
          filters: [],
          sort: [],
          groups: [],
          grandTotals: false,
          itemize: true,
          display: { textSizeMm: 2.5, emptyText: "NONE" },
          presentation: { kind: "list" },
        },
      },
    });
    m = run(m, {
      type: "edit_schedule",
      viewId: "sched-list",
      steps: [
        { op: "patch_title", replace: [{ old: "(Draft)", new: "(Addendum 1)" }] },
        { op: "patch_column_heading", columnId: "flow", replace: [{ old: "CFM", new: "SCFM" }] },
      ],
    });
    const listView = m.elements["sched-list"] as ViewElement;
    expect(listView.props?.scheduleV2?.name).toBe("Equipment Schedule (Addendum 1)");
    expect(listView.props?.scheduleV2?.columns[1]?.heading).toBe("AIRFLOW (SCFM)");

    // 2. Form schedule (registered via FORM_SCHEDULE_POINT, e.g. panel/board/feeder schedules)
    const testFormSet = PackSet.create([
      definePack(
        { id: "zz_forms", name: "Test Form Schedules", version: "1.0.0", kernel: "^1.0.0" },
        [
          contribute(FORM_SCHEDULE_POINT, [
            {
              kind: "test_board",
              label: "Board schedule",
              source: { kind: "classes", classes: ["mep.part"], includeSubclasses: false },
              evaluate: (_m, def) => emptyForm(def, "", ""),
            },
          ]),
        ],
      ),
    ]);

    withPackSet(testFormSet, () => {
      let fm = run(m, {
        type: "create_view",
        viewId: "sched-form",
        viewType: "schedule",
        name: "Board Schedule",
        props: {
          formSchedule: {
            kind: "test_board",
            template: {
              name: "Standard Board",
              title: "BOARD {name} — DRAFT",
              header: {
                columns: 2,
                fields: [
                  { label: "SUPPLY", value: "{supply_from} (PRELIM)" },
                  { label: "RATING", value: "{bus}" },
                ],
              },
              body: {
                layout: "rows",
                columns: [
                  { heading: "CKT", value: "{mark}" },
                  { heading: "LOAD (KVA)", value: "{load}" },
                ],
              },
              notes: [
                { mark: "G", text: "Provide GFCI protection per code." },
                { mark: "X", text: "Temporary note." },
              ],
            },
          },
        },
      });
      fm = run(fm, {
        type: "edit_schedule",
        viewId: "sched-form",
        steps: [
          { op: "patch_title", replace: [{ old: "DRAFT", new: "ADDENDUM 1" }] },
          { op: "patch_form_header", label: "SUPPLY", replace: [{ old: "(PRELIM)", new: "(VERIFIED)" }] },
          { op: "patch_form_column_heading", columnIndex: 1, replace: [{ old: "KVA", new: "kVA" }] },
          { op: "patch_form_note", mark: "G", replace: [{ old: "per code", new: "per Article 210.8" }] },
          { op: "remove_form_note", mark: "X" },
          { op: "upsert_form_note", note: { mark: "A", text: "Added in Addendum 1." } },
        ],
      });
      const formView = fm.elements["sched-form"] as ViewElement;
      const tpl = formView.props?.formSchedule?.template;
      expect(tpl?.title).toBe("BOARD {name} — ADDENDUM 1");
      expect(tpl?.header.fields[0]?.value).toBe("{supply_from} (VERIFIED)");
      expect(tpl?.body.columns[1]?.heading).toBe("LOAD (kVA)");
      expect(tpl?.notes).toEqual([
        { mark: "G", text: "Provide GFCI protection per Article 210.8." },
        { mark: "A", text: "Added in Addendum 1." },
      ]);
    });
  });
});
