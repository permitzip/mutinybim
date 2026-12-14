/**
 * @jest-environment node
 *
 * Wave 7 regression tests:
 * - #1069: Placed schedules never fail with `followCrop` / `keepViewportCenter`
 *   refusal when adding & removing columns on a 36" x 24" sheet.
 * - #1064: Branch merge (`threeWayMerge`), command rebase (`rebaseCommands`),
 *   and branch rebase (`computeBranchRebase`) detect and prevent duplicate or
 *   overlapping schedule views / viewports stacked on the same sheet.
 */
import {
  DEFAULT_SETTINGS,
  asBranchState,
  asElementId,
  asRevision,
  elementsOfKind,
  executeCommand,
  planCommit,
  rebaseCommands,
  resolveThreeWayMerge,
  threeWayMerge,
  withUpgradePolicy,
  type Actor,
  type BimElement,
  type BranchRef,
  type Changeset,
  type Command,
  type ElementId,
  type ModelState,
  type ScheduleDefinitionV2,
  type Viewport,
} from "../src/index";
import {
  InMemoryCommitStore,
  branchHistory,
  computeBranchRebase,
  storeHistory,
} from "@permitzip/bim-sync";

const ACTOR: Actor = { id: "user-1", name: "Engineer", kind: "human" };
const ARCH_D_WIDTH_MM = 36 * 25.4; // 914.4 mm
const ARCH_D_HEIGHT_MM = 24 * 25.4; // 609.6 mm

function emptyModel(modelId: string): ModelState {
  return {
    modelId,
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

function runCmd(model: ModelState, command: Command): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (!res.ok) throw new Error(`Command ${command.type} refused: ${res.error.message}`);
  return { ...res.model, revision: asRevision(model.revision + 1) };
}

function commitStep(
  model: ModelState,
  history: Changeset[],
  command: Command,
  key: string,
): { readonly model: ModelState; readonly history: Changeset[] } {
  const decision = withUpgradePolicy(() => true, () =>
    planCommit(model, [], {
      idempotencyKey: key,
      baseRevision: model.revision,
      actor: ACTOR,
      command,
    }),
  );
  if (!decision.ok) throw new Error(`Commit ${command.type} refused: ${decision.error.message}`);
  return {
    model: decision.model,
    history: [...history, decision.changeset],
  };
}

function lightingScheduleV2(name: string, columns: ScheduleDefinitionV2["columns"]): ScheduleDefinitionV2 {
  return {
    name,
    source: { kind: "classes", classes: ["mep.lighting_fixture"], includeSubclasses: true },
    columns,
    filters: [],
    sort: [],
    groups: [],
    grandTotals: false,
    itemize: true,
    presentation: { kind: "list" },
    display: { textSizeMm: 2.5, emptyText: "NONE" },
  };
}

describe("#1069: placed schedule editing never fails with followCrop / keepViewportCenter refusal", () => {
  const initialColumns: ScheduleDefinitionV2["columns"] = [
    { id: "mark", kind: "field", path: "mark", heading: "TYPE", widthMm: 20 },
    { id: "family", kind: "field", path: "family", heading: "MANUFACTURER", widthMm: 28 },
    { id: "type", kind: "field", path: "type", heading: "MODEL", widthMm: 28 },
    { id: "level", kind: "field", path: "level", heading: "LEVEL", widthMm: 20 },
  ];

  function modelWithEdgeSchedule(): ModelState {
    let m = emptyModel("sched-crop-test");
    m = runCmd(m, {
      type: "create_sheet",
      sheetId: "s-e201",
      number: "E-201",
      name: "Lighting Schedules",
      titleBlock: "arch_d_mutinybim",
    });
    m = runCmd(m, {
      type: "create_view",
      viewId: "v-lighting",
      name: "Lighting Fixture Schedule",
      viewType: "schedule",
      props: { scheduleV2: lightingScheduleV2("Lighting Fixture Schedule", initialColumns) },
    });
    // Place near the right/bottom edge of the 36" x 24" (914.4 x 609.6 mm) sheet.
    m = runCmd(m, {
      type: "place_viewport",
      viewportId: "vp-lighting",
      sheetId: "s-e201",
      viewId: "v-lighting",
      center: { x: 860, y: 540 },
    });
    return m;
  }

  test("adding 6 wide columns and removing 2 columns in ONE set_view_properties without keepViewportCenter commits cleanly", () => {
    const before = modelWithEdgeSchedule();
    const vpBefore = before.elements["vp-lighting"] as Viewport;
    expect(vpBefore.center).toEqual({ x: 860, y: 540 });

    // Remove 2 columns ("family", "type") and add 6 wide columns in one atomic command, WITHOUT keepViewportCenter.
    const nextColumns: ScheduleDefinitionV2["columns"] = [
      { id: "mark", kind: "field", path: "mark", heading: "TYPE", widthMm: 20 },
      { id: "level", kind: "field", path: "level", heading: "LEVEL", widthMm: 20 },
      { id: "col_voltage", kind: "field", path: "type", heading: "VOLTAGE", widthMm: 45 },
      { id: "col_watts", kind: "field", path: "family", heading: "INPUT WATTS", widthMm: 45 },
      { id: "col_lumens", kind: "field", path: "mark", heading: "DELIVERED LUMENS", widthMm: 50 },
      { id: "col_cct", kind: "field", path: "level", heading: "COLOR TEMP (K)", widthMm: 45 },
      { id: "col_mounting", kind: "field", path: "family", heading: "MOUNTING", widthMm: 45 },
      { id: "col_notes", kind: "field", path: "type", heading: "REMARKS", widthMm: 55 },
    ];

    const res = withUpgradePolicy(() => true, () =>
      executeCommand(before, {
        type: "set_view_properties",
        viewId: "v-lighting",
        props: { scheduleV2: lightingScheduleV2("Lighting Fixture Schedule", nextColumns) },
      }),
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const vpAfter = res.model.elements["vp-lighting"] as Viewport;
    expect(vpAfter.center).toEqual({ x: 860, y: 540 });
    expect(vpAfter.center.x).toBeGreaterThanOrEqual(0);
    expect(vpAfter.center.x).toBeLessThanOrEqual(ARCH_D_WIDTH_MM);
    expect(vpAfter.center.y).toBeGreaterThanOrEqual(0);
    expect(vpAfter.center.y).toBeLessThanOrEqual(ARCH_D_HEIGHT_MM);
    expect(vpAfter.size.x).toBeGreaterThan(vpBefore.size.x);

    const viewAfter = res.model.elements["v-lighting"];
    expect(viewAfter?.kind).toBe("view");
    if (viewAfter?.kind === "view") {
      expect(viewAfter.props?.scheduleV2?.columns).toHaveLength(8);
    }
  });

  test("edit_schedule removing 2 columns and adding 6 wide columns on an edge-placed schedule commits cleanly", () => {
    const before = modelWithEdgeSchedule();
    const res = withUpgradePolicy(() => true, () =>
      executeCommand(before, {
        type: "edit_schedule",
        viewId: "v-lighting",
        steps: [
          { op: "remove_column", columnId: "family" },
          { op: "remove_column", columnId: "type" },
          { op: "add_column", column: { id: "c1", kind: "field", path: "family", heading: "VOLTAGE", widthMm: 45 } },
          { op: "add_column", column: { id: "c2", kind: "field", path: "type", heading: "WATTS", widthMm: 45 } },
          { op: "add_column", column: { id: "c3", kind: "field", path: "mark", heading: "LUMENS", widthMm: 50 } },
          { op: "add_column", column: { id: "c4", kind: "field", path: "level", heading: "CCT", widthMm: 45 } },
          { op: "add_column", column: { id: "c5", kind: "field", path: "family", heading: "MOUNTING", widthMm: 45 } },
          { op: "add_column", column: { id: "c6", kind: "field", path: "type", heading: "NOTES", widthMm: 55 } },
        ],
      }),
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const vpAfter = res.model.elements["vp-lighting"] as Viewport;
    expect(vpAfter.center).toEqual({ x: 860, y: 540 });
    expect(vpAfter.center.x).toBeLessThanOrEqual(ARCH_D_WIDTH_MM);
  });
});

describe("#1064: detect & prevent duplicate overlapping schedules/viewports during branch merge & rebase", () => {
  const cols: ScheduleDefinitionV2["columns"] = [
    { id: "mark", kind: "field", path: "mark", heading: "TYPE", widthMm: 30 },
    { id: "type", kind: "field", path: "type", heading: "DESCRIPTION", widthMm: 80 },
    { id: "level", kind: "field", path: "level", heading: "LEVEL", widthMm: 40 },
  ];

  function baseWithSheetE201(): ModelState {
    let m = emptyModel("dedupe-test");
    m = runCmd(m, {
      type: "create_sheet",
      sheetId: "s-e201",
      number: "E-201",
      name: "Electrical Schedules",
      titleBlock: "arch_d_mutinybim",
    });
    return m;
  }

  test("threeWayMerge detects duplicate schedule views & overlapping viewports independently placed on E-201", () => {
    const base = baseWithSheetE201();

    let main = runCmd(base, {
      type: "create_view",
      viewId: "v-sched-main",
      name: "Lighting Fixture Schedule",
      viewType: "schedule",
      props: { scheduleV2: lightingScheduleV2("Lighting Fixture Schedule", cols) },
    });
    main = runCmd(main, {
      type: "place_viewport",
      viewportId: "vp-sched-main",
      sheetId: "s-e201",
      viewId: "v-sched-main",
      center: { x: 240, y: 200 },
    });

    let branch = runCmd(base, {
      type: "create_view",
      viewId: "v-sched-branch",
      name: "Lighting Fixture Schedule",
      viewType: "schedule",
      props: { scheduleV2: lightingScheduleV2("Lighting Fixture Schedule", cols) },
    });
    branch = runCmd(branch, {
      type: "place_viewport",
      viewportId: "vp-sched-branch",
      sheetId: "s-e201",
      viewId: "v-sched-branch",
      center: { x: 245, y: 205 },
    });

    const at = (m: ModelState) => (id: ElementId): BimElement | null => m.elements[id] ?? null;
    const changedOnMain = [asElementId("v-sched-main"), asElementId("vp-sched-main"), asElementId("s-e201")];
    const changedOnBranch = [asElementId("v-sched-branch"), asElementId("vp-sched-branch"), asElementId("s-e201")];

    const out = threeWayMerge(at(base), at(main), at(branch), changedOnBranch, changedOnMain);

    const viewConflict = out.conflicts.find((c) => c.elementId === asElementId("v-sched-branch"));
    const vpConflict = out.conflicts.find((c) => c.elementId === asElementId("vp-sched-branch"));
    expect(viewConflict).toBeDefined();
    expect(viewConflict?.kind).toBe("duplicate_document");
    expect(viewConflict?.duplicateOfElementId).toBe(asElementId("v-sched-main"));

    expect(vpConflict).toBeDefined();
    expect(vpConflict?.kind).toBe("duplicate_document");
    expect(vpConflict?.duplicateOfElementId).toBe(asElementId("vp-sched-main"));

    // Neither the duplicate schedule view nor the duplicate viewport may be silently written.
    expect(out.writes.map((w) => w.elementId)).not.toContain(asElementId("v-sched-branch"));
    expect(out.writes.map((w) => w.elementId)).not.toContain(asElementId("vp-sched-branch"));

    // Choosing "ours" resolves the duplicate cleanly without writing a second viewport.
    const resolved = resolveThreeWayMerge(at(base), at(main), at(branch), changedOnBranch, changedOnMain, [
      { elementId: asElementId("v-sched-branch"), choose: "ours" },
      { elementId: asElementId("vp-sched-branch"), choose: "ours" },
      { elementId: asElementId("s-e201"), choose: "ours" },
    ]);
    expect(resolved.conflicts).toHaveLength(0);
    expect(resolved.writes).toHaveLength(0);
  });

  test("threeWayMerge detects overlapping same-category schedule viewports even when named slightly differently", () => {
    const base = baseWithSheetE201();

    let main = runCmd(base, {
      type: "create_view",
      viewId: "v-light-main",
      name: "Lighting Schedule",
      viewType: "schedule",
      props: { scheduleV2: lightingScheduleV2("Lighting Schedule", cols) },
    });
    main = runCmd(main, {
      type: "place_viewport",
      viewportId: "vp-light-main",
      sheetId: "s-e201",
      viewId: "v-light-main",
      center: { x: 240, y: 200 },
    });

    let branch = runCmd(base, {
      type: "create_view",
      viewId: "v-light-branch",
      name: "Lighting Fixture Schedule",
      viewType: "schedule",
      props: { scheduleV2: lightingScheduleV2("Lighting Fixture Schedule", cols) },
    });
    branch = runCmd(branch, {
      type: "place_viewport",
      viewportId: "vp-light-branch",
      sheetId: "s-e201",
      viewId: "v-light-branch",
      center: { x: 250, y: 205 },
    });

    const at = (m: ModelState) => (id: ElementId): BimElement | null => m.elements[id] ?? null;
    const out = threeWayMerge(
      at(base),
      at(main),
      at(branch),
      [asElementId("v-light-branch"), asElementId("vp-light-branch")],
      [asElementId("v-light-main"), asElementId("vp-light-main")],
    );

    const vpConflict = out.conflicts.find((c) => c.elementId === asElementId("vp-light-branch"));
    expect(vpConflict?.kind).toBe("duplicate_document");
    expect(vpConflict?.duplicateOfElementId).toBe(asElementId("vp-light-main"));
    expect(out.writes.map((w) => w.elementId)).not.toContain(asElementId("vp-light-branch"));
  });

  test("threeWayMerge allows distinct non-overlapping schedules on the same sheet without false duplicate conflicts", () => {
    const base = baseWithSheetE201();

    let main = runCmd(base, {
      type: "create_view",
      viewId: "v-light-main",
      name: "Lighting Schedule",
      viewType: "schedule",
      props: { scheduleV2: lightingScheduleV2("Lighting Schedule", cols) },
    });
    main = runCmd(main, {
      type: "place_viewport",
      viewportId: "vp-light-main",
      sheetId: "s-e201",
      viewId: "v-light-main",
      center: { x: 180, y: 200 },
    });

    const equipSchedule: ScheduleDefinitionV2 = {
      ...lightingScheduleV2("Equipment Schedule", cols),
      source: { kind: "classes", classes: ["mep.mechanical_equipment"], includeSubclasses: true },
    };
    let branch = runCmd(base, {
      type: "create_view",
      viewId: "v-equip-branch",
      name: "Equipment Schedule",
      viewType: "schedule",
      props: { scheduleV2: equipSchedule },
    });
    branch = runCmd(branch, {
      type: "place_viewport",
      viewportId: "vp-equip-branch",
      sheetId: "s-e201",
      viewId: "v-equip-branch",
      center: { x: 640, y: 200 },
    });

    const at = (m: ModelState) => (id: ElementId): BimElement | null => m.elements[id] ?? null;
    const out = threeWayMerge(
      at(base),
      at(main),
      at(branch),
      [asElementId("v-equip-branch"), asElementId("vp-equip-branch")],
      [asElementId("v-light-main"), asElementId("vp-light-main")],
    );

    expect(out.conflicts).toHaveLength(0);
    expect(out.writes.map((w) => w.elementId)).toEqual([asElementId("v-equip-branch"), asElementId("vp-equip-branch")]);
  });

  test("rebaseCommands refuses replaying create_view + place_viewport when head already placed an overlapping schedule on E-201", () => {
    const base = baseWithSheetE201();

    let head = runCmd(base, {
      type: "create_view",
      viewId: "v-main-sched",
      name: "Lighting Schedule",
      viewType: "schedule",
      props: { scheduleV2: lightingScheduleV2("Lighting Schedule", cols) },
    });
    head = runCmd(head, {
      type: "place_viewport",
      viewportId: "vp-main-sched",
      sheetId: "s-e201",
      viewId: "v-main-sched",
      center: { x: 240, y: 200 },
    });

    // Even when the branch named its schedule slightly differently, replaying place_viewport
    // on E-201 at an overlapping position must conflict instead of stacking two viewports.
    const branchCommands: Command[] = [
      {
        type: "create_view",
        viewId: "v-branch-sched",
        name: "Lighting Fixture Schedule",
        viewType: "schedule",
        props: { scheduleV2: lightingScheduleV2("Lighting Fixture Schedule", cols) },
      },
      {
        type: "place_viewport",
        viewportId: "vp-branch-sched",
        sheetId: "s-e201",
        viewId: "v-branch-sched",
        center: { x: 245, y: 205 },
      },
    ];

    const rebased = rebaseCommands(base, head, branchCommands, { upgradePolicy: () => true });
    expect(rebased.status).toBe("conflict");
    expect(rebased.rebasedAfter).toBeNull();
    expect(rebased.conflicts).toHaveLength(1);
    expect(rebased.conflicts[0]?.code).toBe("duplicate_document");
    expect(rebased.conflicts[0]?.commandType).toBe("place_viewport");
  });

  test("computeBranchRebase does not stack duplicate overlapping schedule viewports on E-201 when Main already added & placed one", async () => {
    // Base Rev 1: sheet E-201 exists.
    let mainState = emptyModel("site-dedupe");
    let mainLog: Changeset[] = [];
    ({ model: mainState, history: mainLog } = commitStep(
      mainState,
      mainLog,
      {
        type: "create_sheet",
        sheetId: "s-e201",
        number: "E-201",
        name: "Electrical Schedules",
        titleBlock: "arch_d_mutinybim",
      },
      "base-sheet-e201",
    ));
    const baseRev = mainState.revision;

    // Fork branch at baseRev.
    const branchRef: BranchRef = {
      branchId: "br-lighting",
      modelId: "site-dedupe~br-lighting",
      baseModelId: "site-dedupe",
      baseRevision: baseRev,
      name: "Lighting branch",
      createdBy: ACTOR.id,
      createdAt: "2026-12-14T12:00:00.000Z",
      state: "open",
    };
    let branchState = asBranchState(mainState, branchRef.modelId);
    let branchLog: Changeset[] = [];

    // Main independently creates & places Lighting Fixture Schedule on E-201.
    ({ model: mainState, history: mainLog } = commitStep(
      mainState,
      mainLog,
      {
        type: "create_view",
        viewId: "v-main-lighting",
        name: "Lighting Fixture Schedule",
        viewType: "schedule",
        props: { scheduleV2: lightingScheduleV2("Lighting Fixture Schedule", cols) },
      },
      "main-create-lighting-sched",
    ));
    ({ model: mainState, history: mainLog } = commitStep(
      mainState,
      mainLog,
      {
        type: "place_viewport",
        viewportId: "vp-main-lighting",
        sheetId: "s-e201",
        viewId: "v-main-lighting",
        center: { x: 240, y: 200 },
      },
      "main-place-lighting-sched",
    ));

    // Branch independently creates & places the same Lighting Fixture Schedule on E-201.
    ({ model: branchState, history: branchLog } = commitStep(
      branchState,
      branchLog,
      {
        type: "create_view",
        viewId: "v-branch-lighting",
        name: "Lighting Fixture Schedule",
        viewType: "schedule",
        props: { scheduleV2: lightingScheduleV2("Lighting Fixture Schedule", cols) },
      },
      "branch-create-lighting-sched",
    ));
    ({ model: branchState, history: branchLog } = commitStep(
      branchState,
      branchLog,
      {
        type: "place_viewport",
        viewportId: "vp-branch-lighting",
        sheetId: "s-e201",
        viewId: "v-branch-lighting",
        center: { x: 242, y: 202 },
      },
      "branch-place-lighting-sched",
    ));

    const mainStore = new InMemoryCommitStore(mainState, mainLog);
    const branchStore = new InMemoryCommitStore(branchState, branchLog);
    const mainHist = storeHistory(mainStore);
    const branchHist = branchHistory(branchRef, branchStore, mainHist);

    // Without resolution: rebase refuses with structured duplicate_document conflicts instead of stacking two viewports.
    const blocked = await computeBranchRebase({
      branch: branchRef,
      mainHeadModel: mainState,
      branchHeadModel: branchState,
      mainHistory: mainHist,
      branchHistory: branchHist,
      actor: ACTOR,
      upgradePolicy: () => true,
    });

    expect(blocked.status).toBe("conflict");
    expect(blocked.conflicts.some((c) => c.elementId === asElementId("v-branch-lighting") && c.kind === "duplicate_document")).toBe(true);
    expect(blocked.conflicts.some((c) => c.elementId === asElementId("vp-branch-lighting") && c.kind === "duplicate_document")).toBe(true);

    // With explicit "ours" resolutions: rebase succeeds cleanly with ONLY ONE viewport on E-201.
    const resolved = await computeBranchRebase({
      branch: branchRef,
      mainHeadModel: mainState,
      branchHeadModel: branchState,
      mainHistory: mainHist,
      branchHistory: branchHist,
      actor: ACTOR,
      upgradePolicy: () => true,
      resolutions: [
        { elementId: asElementId("v-branch-lighting"), choose: "ours" },
        { elementId: asElementId("vp-branch-lighting"), choose: "ours" },
        { elementId: asElementId("s-e201"), choose: "ours" },
      ],
    });

    expect(resolved.status).toBe("rebased");
    if (resolved.status !== "rebased") return;
    const liveViewportsOnE201 = elementsOfKind(resolved.model.elements, "viewport").filter(
      (vp) => !vp.deleted && vp.sheetId === asElementId("s-e201"),
    );
    expect(liveViewportsOnE201).toHaveLength(1);
    expect(liveViewportsOnE201[0]?.id).toBe(asElementId("vp-main-lighting"));
  });
});
