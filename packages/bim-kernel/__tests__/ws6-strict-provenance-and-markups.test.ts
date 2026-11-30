/**
 * @jest-environment node
 *
 * WS-6 (#210) kernel tests:
 *   1. Strict Provenance Enforcement policy toggle (`model.settings.strictProvenance`)
 *   2. `lastReviewedRevision` persistence on `ViewProps`
 *   3. Open-source executable revision attachment on sheet markups (`markupKind`, `revision`, `revisionStatus`)
 */
import {
  DEFAULT_SETTINGS,
  GRAPH_DETERMINATIONS_FEATURE,
  SHEET_MARKUPS_FEATURE,
  directTouchedIdsOf,
  documentIndex,
  executeCommand,
  readModelSettings,
  withUpgradePolicy,
  type Command,
  type CommandContext,
  type ModelState,
  type PartTypeDefinition,
  type Revision,
} from "@permitzip/bim-kernel";

const FEATURES = new Set([GRAPH_DETERMINATIONS_FEATURE, SHEET_MARKUPS_FEATURE]);

function exec(model: ModelState, command: Command, context: CommandContext = {}) {
  return withUpgradePolicy((f) => FEATURES.has(f), () => executeCommand(model, command, context));
}

function mustExec(model: ModelState, command: Command, context: CommandContext = {}): ModelState {
  const res = exec(model, command, context);
  if (!res.ok) throw new Error(`${command.type} failed: ${res.error.message}`);
  return { ...res.model, revision: (model.revision + 1) as Revision };
}

const GENERIC_TYPE: PartTypeDefinition = {
  familyName: "Equipment",
  typeName: "Generic Unit",
  category: "generic",
  typeParams: [],
  instanceParams: [{ name: "rating", label: "Rating", kind: "number", default: 10 }],
  typeValues: {},
  geometry: [{ kind: "box", center: [0, 0, 500], size: [600, 600, 1000] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
  tagFields: [],
  connectors: [],
  source: { kind: "builtin", libraryVersion: "1.0.0" },
};

function setupModel(): ModelState {
  let m: ModelState = {
    modelId: "ws6-kernel-test",
    revision: 0 as Revision,
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  m = mustExec(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  m = mustExec(m, {
    type: "place_part",
    partId: "eq-1",
    typeId: "type-generic",
    partType: GENERIC_TYPE,
    levelId: "lvl-1",
    position: { x: 1000, y: 1000 },
    mark: "EQ-1",
    values: { rating: 10 },
  });
  m = mustExec(m, {
    type: "place_part",
    partId: "eq-2",
    typeId: "type-generic",
    levelId: "lvl-1",
    position: { x: 3000, y: 1000 },
    mark: "EQ-2",
    values: { rating: 10 },
  });
  m = mustExec(m, {
    type: "record_determination",
    determinationId: "det-eq1-basis",
    subject: { kind: "element", id: "eq-1" },
    key: "sizing_basis",
    value: 10,
    title: "EQ-1 Approved Capacity Basis",
    reasoning: "Owner basis of design signed off at schematic review.",
    decidedBy: "EOR",
    confidence: "high",
  });
  return m;
}

describe("WS-6 Strict Provenance Enforcement", () => {
  it("defaults strictProvenance to off and round-trips through readModelSettings", () => {
    expect(DEFAULT_SETTINGS.strictProvenance).toBeUndefined();
    expect(readModelSettings(DEFAULT_SETTINGS).strictProvenance).toBeUndefined();
    expect(readModelSettings({ ...DEFAULT_SETTINGS, strictProvenance: true }).strictProvenance).toBe(true);
    expect(readModelSettings({ ...DEFAULT_SETTINGS, strictProvenance: false }).strictProvenance).toBe(false);
  });

  it("allows editing governed elements when strictProvenance is off (backward compatible)", () => {
    const m = setupModel();
    const res = exec(m, { type: "set_parameters", id: "eq-1", scope: "instance", values: { rating: 20 } });
    expect(res.ok).toBe(true);
  });

  it("refuses editing a governed element when strictProvenance is on, naming determination id and title", () => {
    let m = setupModel();
    m = mustExec(m, { type: "set_strict_provenance", enabled: true });
    expect(m.settings.strictProvenance).toBe(true);

    const refused = exec(m, { type: "set_parameters", id: "eq-1", scope: "instance", values: { rating: 20 } });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.code).toBe("forbidden");
    expect(refused.error.message).toContain("det-eq1-basis");
    expect(refused.error.message).toContain("EQ-1 Approved Capacity Basis");
    expect(refused.error.elementIds).toContain("det-eq1-basis");

    // Ungoverned element eq-2 can still be edited freely
    const allowedOther = exec(m, { type: "set_parameters", id: "eq-2", scope: "instance", values: { rating: 25 } });
    expect(allowedOther.ok).toBe(true);
  });

  it("allows editing when overrideDeterminationIds is passed via CommandContext or batch_edits", () => {
    let m = setupModel();
    m = mustExec(m, { type: "set_strict_provenance", enabled: true });

    const okViaContext = exec(
      m,
      { type: "set_parameters", id: "eq-1", scope: "instance", values: { rating: 20 } },
      { overrideDeterminationIds: ["det-eq1-basis"] },
    );
    expect(okViaContext.ok).toBe(true);

    const okViaBatch = exec(m, {
      type: "batch_edits",
      label: "Explicit override batch",
      overrideDeterminationIds: ["det-eq1-basis"],
      commands: [{ type: "set_parameters", id: "eq-1", scope: "instance", values: { rating: 30 } }],
    });
    expect(okViaBatch.ok).toBe(true);
  });

  it("allows editing in a batch that includes supersede_determination (before or after the edit step)", () => {
    let m = setupModel();
    m = mustExec(m, { type: "set_strict_provenance", enabled: true });

    // Edit BEFORE supersede in the same atomic batch
    const editThenSupersede = exec(m, {
      type: "batch_edits",
      label: "Update EQ-1 and supersede prior basis",
      commands: [
        { type: "set_parameters", id: "eq-1", scope: "instance", values: { rating: 20 } },
        {
          type: "supersede_determination",
          determinationId: "det-eq1-basis",
          newDeterminationId: "det-eq1-basis-v2",
          value: 20,
          title: "EQ-1 Revised Capacity Basis",
          reasoning: "Updated per owner addendum.",
          decidedBy: "EOR",
          confidence: "high",
        },
      ],
    });
    expect(editThenSupersede.ok).toBe(true);

    // Supersede BEFORE edit in the same atomic batch
    const supersedeThenEdit = exec(m, {
      type: "batch_edits",
      label: "Supersede prior basis then update EQ-1",
      commands: [
        {
          type: "supersede_determination",
          determinationId: "det-eq1-basis",
          newDeterminationId: "det-eq1-basis-v2",
          value: 20,
          title: "EQ-1 Revised Capacity Basis",
          reasoning: "Updated per owner addendum.",
          decidedBy: "EOR",
          confidence: "high",
        },
        { type: "set_parameters", id: "eq-1", scope: "instance", values: { rating: 20 } },
      ],
    });
    expect(supersedeThenEdit.ok).toBe(true);
  });
});

describe("WS-6 ViewProps lastReviewedRevision & executable sheet markup revisions", () => {
  it("stores and clears lastReviewedRevision on detail views", () => {
    let m = setupModel();
    m = mustExec(m, {
      type: "create_view",
      viewId: "det-1",
      name: "Equipment Mounting Detail",
      viewType: "detail",
      props: { linkedElementIds: ["eq-1"], lastReviewedRevision: 3 },
    });
    const created = m.elements["det-1"];
    expect(created?.kind === "view" && created.props?.lastReviewedRevision).toBe(3);

    m = mustExec(m, { type: "set_view_properties", viewId: "det-1", props: { lastReviewedRevision: 9 } });
    const updated = m.elements["det-1"];
    expect(updated?.kind === "view" && updated.props?.lastReviewedRevision).toBe(9);

    m = mustExec(m, { type: "set_view_properties", viewId: "det-1", props: { lastReviewedRevision: null } });
    const cleared = m.elements["det-1"];
    expect(cleared?.kind === "view" && cleared.props?.lastReviewedRevision).toBeUndefined();
  });

  it("attaches, transitions, and clears open-source executable revisions on sheet markups", () => {
    let m = setupModel();
    m = mustExec(m, { type: "create_sheet", sheetId: "sh-1", number: "A-101", name: "PLAN" });
    m = mustExec(m, {
      type: "add_sheet_markup",
      itemId: "mk-exec-1",
      sheetId: "sh-1",
      points: [{ x: 100, y: 100 }, { x: 140, y: 120 }],
      markup: {
        tool: "marker",
        color: "#dc2626",
        widthMm: 1.8,
        markupKind: "callout",
        note: "Upsize EQ-1 rating to 20",
        revision: {
          summary: "Update EQ-1 rating parameter from 10 to 20",
          label: "Update EQ-1 rating",
          scriptSource: "export default defineScript({ kind: 'edit', reads: { kinds: ['part'] }, parameters: {}, run() {} })",
          commands: [{ type: "set_part_values", partId: "eq-1", values: { rating: 20 } }],
          targetElementIds: ["eq-1"],
          proposedBy: "Review Agent",
        },
      },
    });

    const added = documentIndex(m).markupsBySheet.get("sh-1")?.[0];
    expect(added?.markup?.markupKind).toBe("callout");
    expect(added?.markup?.revisionStatus).toBe("proposed");
    expect(added?.markup?.revision?.summary).toBe("Update EQ-1 rating parameter from 10 to 20");
    expect(added?.markup?.revision?.commands).toHaveLength(1);

    m = mustExec(m, {
      type: "update_sheet_markup",
      itemId: "mk-exec-1",
      revisionStatus: "accepted",
      status: "addressed",
      addressedNote: "Applied revision at rev 6",
    });
    const accepted = documentIndex(m).markupsBySheet.get("sh-1")?.[0];
    expect(accepted?.markup?.revisionStatus).toBe("accepted");
    expect(accepted?.markup?.status).toBe("addressed");

    m = mustExec(m, {
      type: "update_sheet_markup",
      itemId: "mk-exec-1",
      revision: null,
    });
    const cleared = documentIndex(m).markupsBySheet.get("sh-1")?.[0];
    expect(cleared?.markup?.revision).toBeUndefined();
    expect(cleared?.markup?.revisionStatus).toBeUndefined();
  });

  test("finishDocs and batch_edits propagate directTouchedIdsOf so unrelated document edits never trigger false strictProvenance refusals", () => {
    let m = setupModel();
    m = mustExec(m, {
      type: "record_determination",
      determinationId: "det-eq-1",
      subject: { kind: "element", id: "eq-1" },
      key: "equipment.rating",
      value: "10",
      reasoning: "Locked rating",
      publicNote: "Locked at 10 per design basis.",
      decidedBy: "PE",
      confidence: "high",
    });
    m = mustExec(m, { type: "set_strict_provenance", enabled: true });

    const sheetRes = exec(m, {
      type: "create_sheet",
      sheetId: "sh-direct-test",
      number: "G-901",
      name: "Direct Touched Sheet",
      discipline: "architecture",
    });
    expect(sheetRes.ok).toBe(true);
    if (sheetRes.ok) {
      expect(directTouchedIdsOf(sheetRes)).toEqual(["sh-direct-test"]);
    }

    const batchRes = exec(m, {
      type: "batch_edits",
      label: "Create sheet in batch",
      commands: [
        {
          type: "create_sheet",
          sheetId: "sh-direct-batch",
          number: "G-902",
          name: "Direct Touched Batch Sheet",
          discipline: "architecture",
        },
      ],
    });
    expect(batchRes.ok).toBe(true);
    if (batchRes.ok) {
      expect(directTouchedIdsOf(batchRes)).toEqual(["sh-direct-batch"]);
    }
  });
});
