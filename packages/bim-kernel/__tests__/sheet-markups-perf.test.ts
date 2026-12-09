/**
 * @jest-environment node
 */
import {
  DEFAULT_SETTINGS,
  SHEET_MARKUPS_FEATURE,
  VIEW_TEMPLATES_FEATURE,
  asElementId,
  asRevision,
  buildSheetBaseScene,
  buildSheetSceneFor,
  commandSchema,
  documentIndex,
  draftElements,
  executeCommand,
  freezeElements,
  hitTestMarkups,
  lineJoinsOf,
  planCommit,
  resolveViewElement,
  sheetBaseSceneStats,
  sheetDependsOn,
  sheetMarkupPrimitives,
  simplifyStroke,
  warmModel,
  withUpgradePolicy,
  type Command,
  type DrawingItem,
  type ModelState,
} from "../src/index";

const actor = { id: "reviewer", name: "Reviewer", kind: "human" as const };

function run(model: ModelState, raw: Record<string, unknown>, key: string): ModelState {
  const cmd: Command = commandSchema.parse(raw);
  const res = withUpgradePolicy(
    (f) => f === SHEET_MARKUPS_FEATURE || f === VIEW_TEMPLATES_FEATURE,
    () => planCommit(model, [], { idempotencyKey: key, baseRevision: model.revision, actor, command: cmd }),
  );
  if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.message}`);
  return res.model;
}

function makeModelWithSheet(): ModelState {
  let m: ModelState = { modelId: "markup-perf-test", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = run(m, { type: "create_level", levelId: "l1", name: "Level 1", elevationMm: 0 }, "k1");
  m = run(
    m,
    {
      type: "add_architecture",
      levelId: "l1",
      walls: [
        { wallId: "w1", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, thicknessMm: 200, heightMm: 3000 },
        { wallId: "w2", start: { x: 6000, y: 0 }, end: { x: 6000, y: 4000 }, thicknessMm: 200, heightMm: 3000 },
      ],
    },
    "k2",
  );
  m = run(m, { type: "create_view", viewId: "v1", name: "Level 1 Plan", viewType: "floor_plan", crop: { min: { x: -1000, y: -1000 }, max: { x: 7000, y: 5000 } }, props: { level: "Level 1", scale: 100 } }, "k3");
  m = run(m, { type: "create_sheet", sheetId: "s1", number: "A-101", name: "Plan" }, "k4");
  m = run(m, { type: "place_viewport", viewportId: "vp1", sheetId: "s1", viewId: "v1", center: { x: 300, y: 250 } }, "k5");
  return m;
}

function makeTemplateLockedSheet() {
  let model = makeModelWithSheet();
  model = run(model, {
    type: "create_view_template",
    viewTemplateId: "vt-p",
    name: "Plumbing Plan",
    viewTypes: ["floor_plan"],
    locks: ["discipline"],
    props: { discipline: "plumbing" },
  }, "create-vt");
  model = run(model, {
    type: "set_view_properties", viewId: "v1", props: { discipline: "mechanical", viewTemplateId: "vt-p" },
  }, "bind-vt");
  model = run(model, {
    type: "route_run",
    idPrefix: "test-pipe",
    levelId: "l1",
    domain: "pipe",
    size: { shape: "pipe", nominalMm: 25, material: "copper" },
    elevationMm: 600,
    system: { id: "sys-cw", kind: "domestic_cold_water", name: "CW" },
    points: [{ x: 1000, y: 1000 }, { x: 3000, y: 1000 }],
  }, "add-pipe");
  model = run(model, {
    type: "route_run",
    idPrefix: "test-duct",
    levelId: "l1",
    domain: "duct",
    size: { shape: "rect", width: 400, height: 300 },
    elevationMm: 600,
    system: { id: "sys-sa", kind: "supply_air", name: "Supply" },
    points: [{ x: 1000, y: 3000 }, { x: 3000, y: 3000 }],
  }, "add-duct");
  const view = model.elements.v1;
  if (view?.kind !== "view") throw new Error("expected the bound plan");
  expect(view.props?.discipline).toBe("mechanical");
  expect(resolveViewElement(model.elements, view).props?.discipline).toBe("plumbing");
  return model;
}

describe("sheet markup kernel performance and base-scene caching", () => {
  it.each([
    { domain: "pipe", visible: true },
    { domain: "duct", visible: false },
  ] as const)("uses template-locked discipline for cached sheet edits ($domain visible: $visible)", ({ domain, visible }) => {
    const model = makeTemplateLockedSheet();
    const segment = Object.values(model.elements).find((el) => el.kind === "run_segment" && el.domain === domain);
    if (segment?.kind !== "run_segment") throw new Error(`expected the seeded ${domain}`);
    const title = { projectName: "Cache witness", projectNumber: "001", firmName: "MutinyBIM" };
    const before = buildSheetBaseScene(model, "s1", title);
    const moved = run(model, { type: "move_elements", ids: [segment.id], delta: { x: 0, y: 600 } }, `move-${domain}`);
    expect(moved.elements[segment.id]).not.toBe(segment);
    expect(moved.elements[segment.systemId]).toBe(model.elements[segment.systemId]);
    const cached = buildSheetBaseScene(moved, "s1", title);
    // A fresh elements map forces an uncached build of exactly the moved snapshot.
    const fresh = buildSheetBaseScene({ ...moved, elements: Object.assign({}, moved.elements) }, "s1", title);
    expect(JSON.stringify(fresh.primitives) !== JSON.stringify(before.primitives)).toBe(visible);
    expect(cached === before).toBe(!visible);
    expect(cached.primitives).toEqual(fresh.primitives);
  });

  it("carries the printable sheet base scene with 0 rebuilds across add/update/delete/clear markup edits", () => {
    let model = makeModelWithSheet();
    const title = { projectName: "Perf", projectNumber: "001", firmName: "MutinyBIM" };
    const base0 = buildSheetBaseScene(model, "s1", title);
    const beforeStats = sheetBaseSceneStats();

    // Add 10 markups, update one, delete one, clear all — printable base scene must never rebuild.
    for (let i = 0; i < 10; i++) {
      model = run(
        model,
        {
          type: "add_sheet_markup",
          itemId: `mk-${i}`,
          sheetId: "s1",
          points: [{ x: 40 + i * 10, y: 40 }, { x: 100 + i * 10, y: 80 }],
          markup: { tool: "marker", color: "#dc2626", widthMm: 2.4, status: "open" },
        },
        `add-${i}`,
      );
      const base = buildSheetBaseScene(model, "s1", title);
      expect(base).toBe(base0);
      // Full scene with markups still reflects every added stroke without rebuilding the base.
      const full = buildSheetSceneFor(model, "s1", { ...title, includeMarkups: true });
      expect(full.revision).toBe(model.revision);
      expect(sheetMarkupPrimitives(model, "s1")).toHaveLength(i + 1);
    }

    model = run(model, { type: "update_sheet_markup", itemId: "mk-0", status: "addressed", addressedNote: "Done" }, "upd-0");
    expect(buildSheetBaseScene(model, "s1", title)).toBe(base0);

    model = run(model, { type: "delete_drawing_item", itemId: "mk-1" }, "del-1");
    expect(buildSheetBaseScene(model, "s1", title)).toBe(base0);

    model = run(model, { type: "clear_sheet_markups", sheetId: "s1" }, "clr");
    expect(buildSheetBaseScene(model, "s1", title)).toBe(base0);

    const afterStats = sheetBaseSceneStats();
    expect(afterStats.builds - beforeStats.builds).toBe(0);
    expect(afterStats.hits - beforeStats.hits).toBeGreaterThanOrEqual(13);

    // A real printable edit on the sheet invalidates the cached base scene cleanly.
    const movedModel = run(model, { type: "move_elements", ids: ["w1"], delta: { x: 0, y: 500 } }, "move-w1");
    const rebuilt = buildSheetBaseScene(movedModel, "s1", title);
    expect(rebuilt).not.toBe(base0);
    expect(sheetBaseSceneStats().builds - afterStats.builds).toBe(1);
  });

  it("excludes review markups from sheetDependsOn when includeMarkups is false", () => {
    let model = makeModelWithSheet();
    model = run(
      model,
      { type: "add_sheet_markup", itemId: "mk-a", sheetId: "s1", points: [{ x: 50, y: 50 }, { x: 90, y: 90 }] },
      "mk-a",
    );
    const printableDepends = sheetDependsOn(model, "s1", { includeMarkups: false });
    const fullDepends = sheetDependsOn(model, "s1");
    expect(printableDepends("mk-a", model.elements["mk-a"])).toBe(false);
    expect(fullDepends("mk-a", model.elements["mk-a"])).toBe(true);
    expect(printableDepends("w1", model.elements["w1"])).toBe(true);
  });

  it("carries revision indexes through executeCommand(add_sheet_markup) local prediction without rescanning walls", () => {
    const model0 = makeModelWithSheet();
    const warm = draftElements(model0.elements);
    const wall = model0.elements["w1"];
    if (!wall || wall.kind !== "wall") throw new Error("expected wall");
    let reads = 0;
    for (let i = 0; i < 200; i++) {
      const id = asElementId(`extra-wall-${i}`);
      const x = 20_000 + i * 2000;
      warm[id] = {
        ...wall,
        id,
        end: { x: x + 1000, y: 0 },
        get start() {
          reads++;
          return { x, y: 0 };
        },
      };
    }
    const model: ModelState = { ...model0, elements: freezeElements(warm) };
    // Warm document/partition/validation/line-join indexes on the initial revision (just like a live loaded model).
    warmModel(model);
    documentIndex(model);
    lineJoinsOf(model.elements, "w1");
    expect(reads).toBeGreaterThanOrEqual(200);
    reads = 0;

    // Local prediction via executeCommand (no manual carryRevision) must carry lineJoinsOf intact.
    const predicted = withUpgradePolicy(
      (f) => f === SHEET_MARKUPS_FEATURE,
      () =>
        executeCommand(model, {
          type: "add_sheet_markup",
          itemId: "mk-pred",
          sheetId: "s1",
          points: [{ x: 80, y: 80 }, { x: 140, y: 95 }],
        }),
    );
    expect(predicted.ok).toBe(true);
    if (!predicted.ok) return;
    lineJoinsOf(predicted.model.elements, "w1");
    expect(reads).toBe(0);
  });

  it("simplifies dense 8,000-point freehand strokes iteratively within maxPoints without stack overflow", () => {
    const dense = Array.from({ length: 8000 }, (_, i) => ({
      x: 40 + (i % 400) * 1.5,
      y: 40 + Math.sin(i * 0.35) * 30 + Math.floor(i / 400) * 20,
    }));
    const out = simplifyStroke(dense, 0.5, 400);
    expect(out.length).toBeLessThanOrEqual(400);
    expect(out.length).toBeGreaterThan(10);
    expect(out[0]).toEqual({ x: 40, y: 40 });
  });

  it("hit-tests across 500 markups using cached AABB rejection accurately", () => {
    const strokes: DrawingItem[] = Array.from({ length: 500 }, (_, k) => ({
      id: asElementId(`mk-hit-${k}`),
      kind: "drawing_item",
      ownerId: asElementId("s1"),
      shape: "markup",
      version: 0,
      authoredRev: {},
      points: Array.from({ length: 100 }, (_, j) => ({ x: 20 + j * 2, y: 20 + k * 10 })),
      markup: { tool: "marker", color: "#dc2626", widthMm: 2.4, status: "open" },
    }));
    expect(hitTestMarkups(strokes, { x: 900, y: 900 }, 3)).toBeNull();
    const hit = hitTestMarkups(strokes, { x: 100, y: 20 + 42 * 10 }, 2);
    expect(hit?.id).toBe("mk-hit-42");
    const excluded = hitTestMarkups(strokes, { x: 100, y: 20 + 42 * 10 }, 2, new Set(["mk-hit-42"]));
    expect(excluded).toBeNull();
  });

  it("skips sheet base-scene rebuilds across 50 other-trade run edits on the same floor (cross-discipline speed & memory isolation)", () => {
    let model: ModelState = { modelId: "trade-iso-perf", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    model = run(model, { type: "create_level", levelId: "l1", name: "Level 1", elevationMm: 0 }, "ti-1");
    model = run(
      model,
      {
        type: "create_view",
        viewId: "v-mech",
        name: "Level 1 Mechanical",
        viewType: "floor_plan",
        crop: { min: { x: -1000, y: -1000 }, max: { x: 12000, y: 12000 } },
        props: { level: "Level 1", scale: 100, discipline: "mechanical" },
      },
      "ti-2",
    );
    model = run(model, { type: "create_sheet", sheetId: "m-201", number: "M-201", name: "HVAC Plans" }, "ti-3");
    model = run(model, { type: "place_viewport", viewportId: "vp-m", sheetId: "m-201", viewId: "v-mech", center: { x: 300, y: 250 } }, "ti-4");
    // Seed the plumbing system once (creating a brand-new system is a model-wide event);
    // subsequent plumbing pipe routes on Level 1 must never invalidate Mechanical M-201.
    model = run(
      model,
      {
        type: "route_run",
        idPrefix: "cw-seed",
        levelId: "l1",
        domain: "pipe",
        size: { shape: "pipe", nominalMm: 25, material: "copper" },
        elevationMm: 2600,
        system: { id: "sys-cw", kind: "domestic_cold_water", name: "DCW-1" },
        points: [{ x: 0, y: -400 }, { x: 2000, y: -400 }],
      },
      "ti-seed-cw",
    );

    const title = { projectName: "Demo", projectNumber: "001", firmName: "MutinyBIM" };
    const base0 = buildSheetBaseScene(model, "m-201", title);
    const before = sheetBaseSceneStats();
    const t0 = performance.now();

    // 50 plumbing pipe edits on Level 1 must never invalidate Mechanical M-201.
    for (let i = 0; i < 50; i++) {
      model = run(
        model,
        {
          type: "route_run",
          idPrefix: `cw-${i}`,
          levelId: "l1",
          domain: "pipe",
          size: { shape: "pipe", nominalMm: 25, material: "copper" },
          elevationMm: 2600,
          system: { id: "sys-cw", kind: "domestic_cold_water", name: "DCW-1" },
          points: [{ x: 0, y: i * 200 }, { x: 2000, y: i * 200 }],
        },
        `ti-other-${i}`,
      );
      const next = buildSheetBaseScene(model, "m-201", title);
      expect(next).toBe(base0);
    }

    const elapsedMs = performance.now() - t0;
    const afterOther = sheetBaseSceneStats();
    expect(afterOther.builds - before.builds).toBe(0);
    expect(afterOther.hits - before.hits).toBe(50);
    expect(elapsedMs).toBeLessThan(1500);

    // An actual mechanical duct edit on Level 1 MUST still invalidate and rebuild M-201.
    model = run(
      model,
      {
        type: "route_run",
        idPrefix: "mech-duct",
        levelId: "l1",
        domain: "duct",
        size: { shape: "rect", width: 400, height: 300 },
        elevationMm: 2800,
        system: { id: "sys-sa", kind: "supply_air", name: "Supply Air 1" },
        points: [{ x: 0, y: 1000 }, { x: 3000, y: 1000 }],
      },
      "ti-mech-1",
    );
    const afterMech = buildSheetBaseScene(model, "m-201", title);
    expect(afterMech).not.toBe(base0);
    expect(sheetBaseSceneStats().builds - afterOther.builds).toBe(1);
  });
});
