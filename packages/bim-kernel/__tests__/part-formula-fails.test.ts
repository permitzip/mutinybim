/**
 * @jest-environment node
 *
 * One part whose plan symbol or connector formula can't be worked out used to
 * stop its whole plan, and every sheet showing it. The edit is refused now, as
 * it is for 3D geometry, and a model that already holds such a part still
 * draws: that part is its own body with a note naming it, and the rest is as it was.
 */
import { asElementId, buildSheetSceneFor, buildViewScene, connectorLoadOf, executeCommand, openEndsOf, partTypeImportReport, previewTypeChangeImpact, resolveConnectors, terminalFlowOf, validateModel, withUpgradePolicy, type BimElement, type Command, type ModelState, type PartTypeDefinition } from "../src";
import { elementRecord } from "../src/schedules/records";
import { elementSolid } from "../src/drawing/solids";
import { Log, twoLevels } from "./a13a-fixtures";

const ratio = { formula: "gap / n" };
const duct = (over: Partial<PartTypeDefinition["connectors"][number]>): PartTypeDefinition["connectors"][number] => ({
  id: "out", label: "Outlet", domain: "duct", systemKind: "exhaust_air", position: [0, 200, 200], direction: [0, 1, 0], shape: "round", diameter: 100, ...over,
});
const type = (over: Partial<PartTypeDefinition> = {}): PartTypeDefinition => ({
  familyName: "Made up", typeName: "Unit", category: "generic", tagFields: ["mark"], source: { kind: "script" }, connectors: [],
  typeParams: [{ name: "gap", label: "Gap", kind: "length" }], typeValues: { gap: 100 },
  instanceParams: [{ name: "n", label: "Count", kind: "number", default: 2 }, { name: "load", label: "Load", kind: "number" }],
  geometry: [{ kind: "box", center: [0, 0, 200], size: [400, 400, 400] }], symbol: [{ kind: "circle", center: [0, 0], radius: 90 }],
  ...over,
});
const badSymbol = type({ symbol: [{ kind: "circle", center: [0, 0], radius: ratio }] });

function drawn(definition: PartTypeDefinition): Log {
  const m = twoLevels("part-formula-fails");
  m.ok({ type: "save_part_types", label: "Made-up part", types: [{ typeId: "t", definition }] });
  m.ok({ type: "place_part", partId: "good", typeId: "t", levelId: "L1", position: { x: -1000, y: 0 }, mark: "U-1" });
  m.ok({ type: "place_part", partId: "bad", typeId: "t", levelId: "L1", position: { x: 1000, y: 0 }, mark: "U-2" });
  m.ok({ type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", crop: { min: { x: -2000, y: -2000 }, max: { x: 2000, y: 2000 } }, props: { discipline: "architecture", level: "Level 1", scale: 48 } });
  m.ok({ type: "create_sheet", sheetId: "s", number: "A-1", name: "Plan" });
  m.ok({ type: "place_viewport", viewportId: "vp", sheetId: "s", viewId: "plan", center: { x: 300, y: 300 } });
  return m;
}
/** The model as an older version saved it: the value is there, and no edit was checked. */
const held = (m: ModelState, values: Record<string, number>, id = "bad"): ModelState => ({ ...m, elements: { ...m.elements, [id]: { ...m.elements[id], values } as BimElement } });
const set = (n: number): Command => ({ type: "set_parameters", id: "bad", scope: "instance", values: { n } });
const refusal = (m: ModelState, command: Command): string => {
  const r = withUpgradePolicy(() => true, () => executeCommand(m, command));
  return r.ok ? "" : r.error.message;
};
const plan = (m: ModelState) => {
  const { primitives } = buildViewScene(m, "plan").scene;
  return { lines: primitives.filter((p) => p.kind === "line").length, words: primitives.flatMap((p) => (p.kind === "text" ? [p.text] : [])) };
};

describe("an edit that leaves a formula with no answer", () => {
  it.each<[string, PartTypeDefinition, string]>([
    ["a symbol", badSymbol, "U-2: with these values its plan symbol can't be worked out: Division by zero"],
    ["a connector's size", type({ connectors: [duct({ diameter: ratio })] }), 'U-2: with these values its connector "Outlet" can\'t be worked out: Division by zero'],
    ["a connector's position", type({ connectors: [duct({ position: [ratio, 0, 0] })] }), 'U-2: with these values its connector "Outlet" can\'t be worked out: Division by zero'],
    ["a connector's flow", type({ connectors: [duct({ flow: ratio })] }), 'U-2: with these values its connector "Outlet" can\'t be worked out: Division by zero'],
    ["a connector's voltage", type({ connectors: [duct({ voltage: ratio })] }), 'U-2: with these values its connector "Outlet" can\'t be worked out: Division by zero'],
    ["a connector's horsepower", type({ connectors: [duct({ motorHp: ratio })] }), 'U-2: with these values its connector "Outlet" can\'t be worked out: Division by zero'],
    ["the 3D geometry, as before", type({ geometry: [{ kind: "box", center: [0, 0, 200], size: [ratio, 400, 400] }] }), "U-2: with these values its geometry is invalid: Division by zero"],
  ])("is refused for %s", (_name, definition, message) => {
    const m = drawn(definition);
    expect(refusal(m.head, set(0))).toBe(message);
    expect(refusal(m.head, set(4))).toBe("");
  });

  it("is refused when a type edit leaves a placed part so, and when a new part is placed so", () => {
    const m = drawn(type());
    expect(refusal(m.head, { type: "save_part_types", label: "Edit", types: [{ typeId: "t", definition: { ...badSymbol, typeValues: { gap: 100 }, instanceParams: [{ name: "n", label: "Count", kind: "number", default: 0 }] } }] })).toMatch(/plan symbol can't be worked out: Division by zero$/);
    const ok = drawn(badSymbol);
    expect(refusal(ok.head, { type: "place_part", partId: "new", typeId: "t", levelId: "L1", position: { x: 0, y: 0 }, mark: "U-3", values: { n: 0 } })).toBe("U-3: with these values its plan symbol can't be worked out: Division by zero");
  });

  it("isn't refused for a rating whose load isn't given yet, or for a symbol line these values don't show", () => {
    expect(plan(drawn(type({ connectors: [duct({ flow: { formula: "load * 2" } })] })).head).words).toEqual(["U-1", "U-2"]);
    const m = drawn(type({ instanceParams: [{ name: "n", label: "Count", kind: "number", default: 2 }], symbol: [{ kind: "circle", center: [0, 0], radius: 90 }, { kind: "circle", center: [0, 0], radius: ratio, when: { param: "n", truthy: true } }] }));
    expect(refusal(m.head, set(0))).toBe("");
  });

  it("a type whose defaults give no answer can still be saved, and placed with a value that works", () => {
    const m = twoLevels("part-formula-fails-default");
    m.ok({ type: "save_part_types", label: "Made-up part", types: [{ typeId: "t", definition: { ...badSymbol, connectors: [duct({ diameter: ratio })], instanceParams: [{ name: "n", label: "Count", kind: "number" }] } }] });
    m.ok({ type: "place_part", partId: "p", typeId: "t", levelId: "L1", position: { x: 0, y: 0 }, values: { n: 4 } });
  });
});

describe("a model that already holds such a part", () => {
  it("draws the plan and its sheet: the good part as before, the other as its body, named", () => {
    const before = drawn(badSymbol).head;
    const model = held(before, { n: 0 });
    // Each circle is 24 or 32 lines; the bad part is its box's four sides instead.
    const circle = plan(before).lines / 2;
    expect(plan(model)).toEqual({ lines: circle + 4, words: expect.arrayContaining(["U-1", "U-2", "U-2: FIX FORMULA"]) });
    const sheet = buildSheetSceneFor(model, "s", { projectName: "Synthetic", projectNumber: "1", firmName: "Test" });
    expect(sheet.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []))).toContain("U-2: FIX FORMULA");
  });

  it("keeps a healthy medium symbol on plan and sheet when only its fine detail fails", () => {
    const def = type({ symbol: [
      { kind: "circle", center: [0, 0], radius: 90, detailLevels: ["medium"] },
      { kind: "circle", center: [0, 0], radius: ratio, detailLevels: ["fine"] },
    ] });
    const before = drawn(def).head;
    const model = held(before, { n: 0 });
    const symbols = (m: ModelState) => buildViewScene(m, "plan").scene.primitives.filter((p) => p.kind === "circle");
    expect(symbols(before)).toHaveLength(2);
    expect(symbols(model)).toEqual(symbols(before));
    expect(plan(model)).toEqual(plan(before));
    const sheet = (m: ModelState) => buildSheetSceneFor(m, "s", { projectName: "Synthetic", projectNumber: "1", firmName: "Test" }).primitives;
    expect(sheet(model)).toEqual(sheet(before));
    // A future fine view still needs a valid radius.
    expect(refusal(before, set(0))).toMatch(/U-2: .*plan symbol.*Division by zero$/);
  });

  it("names a part with no mark by its type", () => {
    const m = drawn(badSymbol).head;
    const model = held({ ...m, elements: { ...m.elements, bad: { ...m.elements["bad"], mark: "" } as BimElement } }, { n: 0 });
    expect(plan(model).words).toContainEqual(expect.stringMatching(/^Made up: FIX FORMULA$/));
  });

  it("draws the part and builds its solid when only a connector's size fails", () => {
    const before = drawn(type({ connectors: [duct({ diameter: ratio })] })).head;
    const model = held(before, { n: 0 });
    expect(plan(model)).toEqual(plan(before));
    expect(elementSolid(model, model.elements["bad"]!, 0)?.pieces).toHaveLength(1);
  });

  it("leaves off a hood whose opening has no size, and says so", () => {
    const before = drawn(type({ connectors: [duct({ diameter: ratio, intake: "hood" })] })).head;
    const model = held(before, { n: 0 });
    expect(elementSolid(before, before.elements["bad"]!, 0)?.pieces).toHaveLength(2);
    expect(elementSolid(model, model.elements["bad"]!, 0)?.pieces).toHaveLength(1);
    expect(plan(model).words).toEqual(expect.arrayContaining(["U-2: FIX FORMULA"]));
  });

  it("takes the edit that puts it right, and draws as before", () => {
    const before = drawn(badSymbol).head;
    const model = held(before, { n: 0 });
    const fixed = executeCommand(model, set(2));
    if (!fixed.ok) throw new Error(fixed.error.message);
    expect(plan(fixed.model)).toEqual(plan(before));
  });
});

/** Good edits to what a bad part shares with the good ones. */
const shared = (definition: PartTypeDefinition): Command[] => [
  { type: "update_level", levelId: "L1", name: "Ground" },
  { type: "update_level", levelId: "L1", elevationMm: 100 },
  { type: "save_part_types", label: "Edit", types: [{ typeId: "t", definition: { ...definition, typeName: "Renamed", connectors: definition.connectors.map((c) => ({ ...c, label: `${c.label} air` })) } }] },
  { type: "set_parameters", id: "t", scope: "type", values: { gap: 100.5 } },
] as Command[];

/** Deleting the part, putting it right and (with one) deleting its duct each undo to the model as it was held, and redo. */
function undoes(model: ModelState, definition: PartTypeDefinition, run?: string): void {
  const repaired = { ...definition, instanceParams: definition.instanceParams.map((p) => (p.name === "n" ? { ...p, default: 2 } : p)), symbol: type().symbol, connectors: definition.connectors.map((c) => duct({ id: c.id })) };
  const edits: Command[] = [
    { type: "delete_elements", ids: [asElementId("bad")], policy: "disconnect" },
    set(2),
    { type: "save_part_types", label: "Fix", types: [{ typeId: "t", definition: repaired }] } as Command,
    ...(run ? [{ type: "delete_elements", ids: [asElementId(run)], policy: "disconnect" } as Command, { type: "delete_elements", ids: [asElementId("bad"), asElementId(run)], policy: "disconnect" } as Command] : []),
  ];
  for (const edit of edits) {
    const m = new Log(model);
    const done = m.ok(edit);
    const after = m.head;
    const back = m.ok({ type: "undo", revision: done.revision });
    const at = (s: ModelState) => ({ part: s.elements["bad"] && { ...s.elements["bad"], version: 0, authoredRev: {} }, type: { ...s.elements["t"], version: 0, authoredRev: {} } });
    expect(at(m.head)).toEqual(at(model));
    expect(validateModel(m.head).map((i) => i.message)).toEqual(validateModel(model).map((i) => i.message));
    m.ok({ type: "undo", revision: back.revision });
    expect(at(m.head)).toEqual(at(after));
  }
}

describe("good edits beside a saved part with no answer", () => {
  const FAILS: [string, PartTypeDefinition][] = [
    ["symbol", badSymbol],
    ["connector size", type({ connectors: [duct({ diameter: ratio })] })],
    ["connector flow", type({ connectors: [duct({ flow: ratio })] })],
  ];

  it.each(FAILS)("a level, a type and another value can be edited, and the part moved, when its %s fails", (_what, definition) => {
    const model = held(drawn(definition).head, { n: 0 });
    const own: Command[] = [{ type: "move_elements", ids: [asElementId("bad")], delta: { x: 10, y: 0 } }, { type: "set_parameters", id: "bad", scope: "instance", values: { load: 5 } }];
    for (const edit of [...shared(definition), ...own]) expect(refusal(model, edit)).toBe("");
  });

  it.each(FAILS)("deleting it and putting it right undo and redo when its %s fails", (_what, definition) => {
    undoes(held(drawn(definition).head, { n: 0 }), definition);
  });

  it("still refuses an edit that makes something else of it fail, a copy of it, or the same failure on a good part", () => {
    const model = held(drawn(badSymbol).head, { n: 0 });
    const second = { ...badSymbol, connectors: [duct({ flow: ratio })] };
    expect(refusal(model, { type: "save_part_types", label: "Edit", types: [{ typeId: "t", definition: second }] } as Command)).toBe('U-2: with these values its connector "Outlet" can\'t be worked out: Division by zero');
    const both = type({ connectors: [duct({ flow: ratio, diameter: { formula: "gap / (load - 5)" } })] });
    expect(refusal(held(drawn(type()).head, {}), { type: "save_part_types", label: "Edit", types: [{ typeId: "t", definition: both }] } as Command)).toMatch(/load has no value$/);
    expect(refusal(model, { type: "copy_elements", ids: [asElementId("bad")], newIds: ["copy"], delta: { x: 0, y: 900 } } as Command)).toMatch(/plan symbol can't be worked out: Division by zero$/);
    expect(refusal(model, { type: "set_parameters", id: "good", scope: "instance", values: { n: 0 } })).toBe("U-1: with these values its plan symbol can't be worked out: Division by zero");
  });

  it("refuses a second broken dimension even when the first has the same error", () => {
    const def = type({
      instanceParams: [...badSymbol.instanceParams, { name: "m", label: "Other count", kind: "number", default: 2 }],
      symbol: [{ kind: "rect", center: [0, 0], size: [ratio, { formula: "gap / m" }] }],
    });
    const model = held(drawn(def).head, { n: 0, m: 2 });
    const change = (m: number): Command => ({ type: "set_parameters", id: "bad", scope: "instance", values: { m } });
    expect(refusal(model, change(3))).toBe("");
    expect(refusal(model, change(0))).toMatch(/U-2: .*plan symbol.*Division by zero$/);
    // Repairing either dimension must still be possible on an older model.
    expect(refusal(held(model, { n: 0, m: 0 }), set(2))).toBe("");
  });

  it("refuses an undo that would make a failure the model never held", () => {
    const m = drawn(type({ instanceParams: [{ name: "n", label: "Count", kind: "number", default: 0 }] }));
    const given = m.ok({ type: "set_parameters", id: "bad", scope: "instance", values: { n: 2 } });
    m.ok({ type: "set_parameters", id: "good", scope: "instance", values: { n: 2 } });
    m.ok({ type: "save_part_types", label: "Edit", types: [{ typeId: "t", definition: { ...badSymbol, instanceParams: [{ name: "n", label: "Count", kind: "number", default: 0 }] } }] });
    expect(m.refused({ type: "undo", revision: given.revision })).toBe("U-2: with these values its plan symbol can't be worked out: Division by zero");
  });
});

describe("with a duct on the part", () => {
  const waiting = { formula: "load * 2" };
  const NAMED = 'U-2: with these values its connector "Outlet" can\'t be worked out: ';
  const unit = (over: Partial<PartTypeDefinition["connectors"][number]>, more: Partial<PartTypeDefinition> = {}): PartTypeDefinition =>
    type({ category: "mechanical_equipment", connectors: [duct(over)], ...more });
  const route = (partId = "bad"): Command => ({
    type: "route_run", idPrefix: "d", levelId: "L1", domain: "duct", size: { shape: "round", diameter: 100 }, elevationMm: 200,
    system: { id: "sys", kind: "exhaust_air", name: "EA" }, from: { kind: "part", partId, connectorId: "out" }, points: [{ x: 1000, y: 3000 }],
  }) as Command;
  const routed = (definition: PartTypeDefinition): Log => {
    const m = drawn(definition);
    // Its own count, so a type edit's new default reaches only the part with the duct.
    m.ok({ type: "set_parameters", id: "good", scope: "instance", values: { n: 2 } });
    m.ok(route());
    return m;
  };
  const ductOf = (m: ModelState) => Object.values(m.elements).find((el) => el.kind === "run_segment")!;
  /** The type again with a default of none, which the placed part takes. */
  const noneByDefault = (definition: PartTypeDefinition): Command =>
    ({ type: "save_part_types", label: "Edit", types: [{ typeId: "t", definition: { ...definition, instanceParams: [{ name: "n", label: "Count", kind: "number", default: 0 }, definition.instanceParams[1]!] } }] }) as Command;

  describe.each<[string, PartTypeDefinition, string[]]>([
    ["size", unit({ diameter: { formula: "gap / n * 2" } }), [`${NAMED}Division by zero`]],
    ["position", unit({ position: [{ formula: "0 * gap / n" }, 200, 200] }), [`${NAMED}Division by zero`]],
    // Whether the duct meets and fits doesn't turn on the flow. The model check names the part (bim-lint's part-formula-fails).
    ["flow", unit({ flow: ratio }), []],
  ])("whose connector's %s fails", (_what, definition, joint) => {
    it("refuses the value edit and the type edit, naming the part, and changes nothing", () => {
      const m = routed(definition);
      const before = m.head;
      expect(refusal(m.head, set(0))).toBe(`${NAMED}Division by zero`);
      expect(m.refused(set(0))).toBe(`${NAMED}Division by zero`);
      expect(refusal(m.head, noneByDefault(definition))).toContain(`${NAMED}Division by zero`);
      expect(m.refused(noneByDefault(definition))).toContain(`${NAMED}Division by zero`);
      expect(m.head).toBe(before);
    });

    it("keeps its plan, a sheet, the duct and every other edit when it was saved so, and takes the edit that puts it right", () => {
      const before = routed(definition).head;
      const model = held(before, { n: 0 });
      expect(plan(model)).toEqual(plan(before));
      expect(buildSheetSceneFor(model, "s", { projectName: "Synthetic", projectNumber: "1", firmName: "Test" }).primitives.length).toBeGreaterThan(0);
      expect([...new Set(validateModel(model).map((i) => i.message))]).toEqual(joint);
      expect(() => openEndsOf(model.elements)).not.toThrow();
      const move = (...ids: string[]): Command => ({ type: "move_elements", ids: ids.map(asElementId), delta: { x: 10, y: 0 } });
      expect(refusal(model, move("good"))).toBe("");
      // Nothing can say whether the duct still meets a connector with no place or size, so that part stays put.
      for (const ids of [["bad"], ["good", "bad"]]) expect(refusal(model, move(...ids))).toEqual(joint.length ? expect.stringContaining(joint[0]!) : "");
      const fixed = executeCommand(model, set(2));
      if (!fixed.ok) throw new Error(fixed.error.message);
      expect(plan(fixed.model)).toEqual(plan(before));
    });
  });

  it("reports a failed port without discarding the sizes of the other ports", () => {
    const def = unit({}, { connectors: [duct({}), duct({ id: "other", label: "Other", diameter: { formula: "gap / (n - 2)" } })] });
    const missing = partTypeImportReport(def).problems.filter((item) => item.check === "missing_size");
    expect(missing.map((item) => item.connectorId)).toEqual(["other"]);
    expect(missing[0]?.message).toMatch(/Division by zero/);
  });

  it.each([waiting, { param: "load" }])("keeps opening sizes in an import report with pending rating %p", (flow) => {
    const def = unit({}, { connectors: [duct({ flow }), duct({ id: "other", label: "Other", diameter: undefined })] });
    const missing = partTypeImportReport(def).problems.filter((item) => item.check === "missing_size");
    expect(missing.map((item) => item.connectorId)).toEqual(["other"]);
  });

  it.each([waiting, { param: "load", scale: 2 }])("routes to a part with a pending rating %p and counts it once given", (flow) => {
    const m = routed(unit({ flow, role: "load" }));
    const run = ductOf(m.head);
    const part = () => m.head.elements["bad"] as Extract<BimElement, { kind: "part" }>;
    expect(connectorLoadOf(m.head.elements, part(), "out")).toEqual({ value: 0, known: false, role: "load" });
    expect(terminalFlowOf(m.head.elements, part(), "out").scheduledFlow).toBeNull();
    const given = m.ok({ type: "set_parameters", id: "bad", scope: "instance", values: { load: 150 } });
    expect(connectorLoadOf(m.head.elements, part(), "out")).toEqual({ value: 300, known: true, role: "load" });
    expect(ductOf(m.head)).toMatchObject({ flow: 300 });
    m.ok({ type: "undo", revision: given.revision });
    expect(connectorLoadOf(m.head.elements, part(), "out").known).toBe(false);
    expect(ductOf(m.head).id).toBe(run.id);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("schedules no airflow for a part with one it can't work out: not zero, and not the sum of the others", () => {
    const two = (flow: PartTypeDefinition["connectors"][number]["flow"]) => drawn(unit({}, { connectors: [duct({ flow: 100 }), duct({ id: "b", label: "Second", flow })] })).head;
    const airflow = (m: ModelState) => elementRecord(m, m.elements["bad"]!, new Map())?.numbers["cfm"];
    expect(airflow(two(50))).toBe(150);
    expect(airflow(held(two(waiting), { load: 25 }))).toBe(150);
    expect(airflow(two(waiting))).toBeUndefined();
  });

  it.each([waiting, { param: "load", scale: 2 }])("previews a pending type rating %p without calling it zero", (flow) => {
    const m = drawn(unit({ flow }, {
      typeParams: [{ name: "load", label: "Load", kind: "number" }], typeValues: {},
      instanceParams: [],
    }));
    const impact = previewTypeChangeImpact(m.head, { typeId: "t", values: { load: 0 } });
    expect(impact.changed).toHaveLength(2);
    for (const part of impact.changed) {
      expect(part.changes).toContainEqual(expect.objectContaining({ name: "connector:out.flow", before: null, after: 0 }));
    }
    expect(previewTypeChangeImpact(m.head, { typeId: "t", values: { load: 15 } }).changed[0]?.changes)
      .toContainEqual(expect.objectContaining({ name: "connector:out.flow", before: null, after: 30 }));
  });

  it("refuses a genuine formula failure during a type preview", () => {
    const m = drawn(unit({ flow: ratio }));
    expect(() => previewTypeChangeImpact(held(m.head, { n: 0 }), { typeId: "t", values: { gap: 120 } })).toThrow(/zero/i);
  });

  it("reads a connector's place and service without its flow, and never reads the flow as a number", () => {
    const [c] = resolveConnectors(unit({ flow: waiting }), {});
    expect([c!.position, c!.diameter, c!.systemKind]).toEqual([[0, 200, 200], 100, "exhaust_air"]);
    expect(() => c!.flow).toThrow("load has no value");
  });

  it("moves with the group it is in, one saved with no flow too", () => {
    const m = routed(unit({ flow: ratio }));
    const all = Object.values(m.head.elements).filter((el) => ["part", "run_segment", "run_fitting"].includes(el.kind)).map((el) => el.id);
    const move: Command = { type: "move_elements", ids: all, delta: { x: 500, y: 0 } };
    expect(refusal(m.head, move)).toBe("");
    expect(refusal(held(m.head, { n: 0 }), move)).toBe("");
  });

  it.each<[string, PartTypeDefinition]>([
    ["symbol", unit({}, { symbol: badSymbol.symbol })],
    ["flow", unit({ flow: ratio })],
    ["size", unit({ diameter: { formula: "gap / n * 2" } })],
    ["position", unit({ position: [{ formula: "0 * gap / n" }, 200, 200] })],
  ])("whose %s failed when it was saved, lets its duct be deleted or disconnected, and its level and type be edited", (_what, definition) => {
    const model = held(routed(definition).head, { n: 0 });
    const run = ductOf(model).id;
    expect(shared(definition).map((edit) => refusal(model, edit))).toEqual(shared(definition).map(() => ""));
    expect(refusal(model, { type: "delete_elements", ids: [run], policy: "disconnect" })).toBe("");
    expect(refusal(model, { type: "disconnect_run", elementId: run, port: "start" })).toBe("");
    undoes(model, definition, run);
  });

  it.each<[string, Partial<PartTypeDefinition["connectors"][number]>]>([
    ["size", { diameter: { formula: "gap / n * 2" } }],
    ["position", { position: [{ formula: "0 * gap / n" }, 200, 200] }],
  ])("whose %s failed when it was saved, still refuses a type edit that takes its joined connector off the duct's service", (_what, over) => {
    const model = held(routed(unit(over)).head, { n: 0 });
    const serving = (systemKind: "supply_air" | "exhaust_air"): Command => ({ type: "save_part_types", label: "Edit", types: [{ typeId: "t", definition: unit({ ...over, systemKind }, { typeName: "Renamed" }) }] }) as Command;
    expect(refusal(model, serving("supply_air"))).toContain("U-2's outlet is supply air; this run is EA");
    expect(refusal(model, serving("exhaust_air"))).toBe("");
  });

  it("joins a part's good connector when another fails, and says why the failed one can't be", () => {
    const facing = (over: Partial<PartTypeDefinition["connectors"][number]>) => duct({ id: "b", label: "Second", position: [0, -200, 200], direction: [0, -1, 0], ...over });
    const m = drawn(unit({}, { connectors: [duct({}), facing({ diameter: { formula: "gap / n * 2" } })] }));
    m.ok({ type: "save_part_types", label: "Plain", types: [{ typeId: "plain", definition: unit({}, { connectors: [duct({}), facing({})] }) }] });
    m.ok({ type: "place_part", partId: "north", typeId: "plain", levelId: "L1", position: { x: 1000, y: 400 }, mark: "U-3" });
    m.ok({ type: "place_part", partId: "south", typeId: "plain", levelId: "L1", position: { x: 1000, y: -400 }, mark: "U-4" });
    const model = held(m.head, { n: 0 });
    const join = (port: string, elementId: string, other: string): Command => ({ type: "join_parts", a: { elementId: "bad", port }, b: { elementId, port: other } });
    expect(refusal(model, join("out", "north", "b"))).toBe("");
    expect(refusal(model, join("b", "south", "out"))).toBe('U-2: with these values its connector "Second" can\'t be worked out: Division by zero');
    expect(refusal(model, join("c", "south", "out"))).toBe("U-2 has no connector c");
  });
});
