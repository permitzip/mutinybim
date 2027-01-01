/** @jest-environment node */
import {
  canonicalJson, connectorAccepts, DEFAULT_SETTINGS, partConnector, planCommit, resolveConnectors, resolveField,
  withUpgradePolicy, type Changeset, type Command, type ModelState, type RunSize,
} from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { FIRST_PARTY_ADDONS } from "@permitzip/bim-first-party";
import {
  CONNECTED_LOAD_ONLY, ELECTRICAL_SCRIPT_READS, ElectricalLoadEngine, electricalCheck, powerPickable, racewayProductDefinition, uncircuitedLoads, type RacewayProduct,
} from "@permitzip/bim-pack-electrical";

// Synthetic fixtures exercise the drawing and routing contract. These are not catalog records.
const sample = {
  maker: "Synthetic", catalog: "test", source: "Synthetic test drawing, revision A, page 2",
  conduitType: "emt", tradeInches: 0.75, outsideDiameterMm: 23.42, internalAreaMm2: 343,
} as const;
type Body = Extract<RacewayProduct, { kind: "LB" | "LL" | "LR" | "T" | "C" }>;
function body(kind: Body["kind"], ...faces: Body["hubs"][number]["face"][]): Body {
  return {
    ...sample, kind, widthMm: 48, lengthMm: 160, depthMm: 55,
    hubs: faces.map((face) => ({ face, offsetMm: [0, 0], diameterMm: 30, projectionMm: 20 })),
  };
}
const sweep = { ...sample, kind: "sweep", radiusMm: 157, angleDeg: 90, inletStraightMm: 30, outletStraightMm: 50 } as const;
const coupling = {
  ...sample, kind: "coupling", lengthMm: 52, outerDiameterMm: 28, insertionDepthMm: 22, couplingStyle: "set_screw",
} as const;
const connector = {
  ...sample, kind: "connector", bodyLengthMm: 34, bodyDiameterMm: 30, threadLengthMm: 14, threadDiameterMm: 26.6,
  insertionDepthMm: 22, connectorStyle: "insulated_throat",
} as const;
const size: RunSize = { shape: "conduit", tradeSizeMm: 19.05, conduitType: "emt" };

it("offers the same validated body, sweep, coupling and connector to scripts without reading or editing a model", () => {
  const read = ELECTRICAL_SCRIPT_READS.find((r) => r.id === "electrical.raceway_product");
  expect(read).toBeDefined();
  const model: ModelState = { modelId: "products", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const ll = body("LL", "top", "left");
  for (const record of [ll, sweep, coupling, connector]) {
    expect(read?.run(model, record)).toEqual(racewayProductDefinition(record));
  }
  expect(read?.run(model, { ...sweep, source: "" })).toMatchObject({ refused: expect.any(String) });
  expect(read?.run(model, { ...sweep, radiusMm: 9 })).toEqual({ refused: expect.stringContaining("radius") });
  expect(read?.run(model, { ...ll, extraHub: true })).toMatchObject({ refused: expect.any(String) });
  expect(read?.run(model, body("LL", "top", "right"))).toEqual({ refused: expect.stringContaining("left") });
  expect(read?.run(model, { ...coupling, insertionDepthMm: 26 })).toEqual({ refused: expect.stringContaining("center stop") });
  expect(read?.run(model, { ...connector, threadDiameterMm: 18 })).toEqual({ refused: expect.stringContaining("threaded hub") });
  expect(model.elements).toEqual({});
});

it("preserves the view facing the cover, hub offsets, material and separate pull point documentation", () => {
  for (const [record, port] of [
    [body("LL", "top", "left"), [-44, 0, 0]],
    [body("LR", "top", "right"), [44, 0, 0]],
    [body("LB", "top", "back"), [0, 0, -47.5]],
    [body("C", "top", "bottom"), [0, -100, 0]],
    [body("T", "top", "bottom", "left"), [0, -100, 0]],
  ] as const) {
    record.hubs[0]!.offsetMm = [2, 4];
    const definition = racewayProductDefinition(record);
    const ports = resolveConnectors(definition, {});
    expect(ports).toHaveLength(record.kind === "T" ? 3 : 2);
    expect(ports[0]?.position).toEqual([2, 100, 4]);
    expect(ports[1]?.position).toEqual(port);
    expect(ports[0]?.values?.["electrical.pull_point_source"]).toBeUndefined();
    expect(connectorAccepts(ports[0]!, size)).toBe(true);
    expect(connectorAccepts(ports[0]!, { ...size, conduitType: "pvc" })).toBe(false);
  }
  const documented = racewayProductDefinition({ ...body("C", "top", "bottom"), pullPointSource: "Test access detail 12" });
  expect(documented.connectors[0]?.values?.["electrical.pull_point_source"]).toBe("Test access detail 12");
});

it("rejects an unverified shape, a bad fit and unsupported size without substituting nominal data", () => {
  for (const bad of [
    { ...sweep, source: " " }, { ...sweep, radiusMm: 9 }, { ...sweep, angleDeg: 105 },
    { ...sweep, tradeInches: 0.751 }, { ...sweep, tradeInches: 6 }, { ...sweep, conduitType: "ser" as const },
    { ...sweep, internalAreaMm2: 500 }, { ...sweep, outletStraightMm: -1 },
    body("LL", "top", "right"), body("LR", "right", "right"), body("T", "top", "bottom"),
    { ...body("LB", "top", "back"), widthMm: 20 },
  ]) expect(() => racewayProductDefinition(bad)).toThrow();
});

it("checks hub envelopes against standard diameters without treating an upper bound as a measured size", () => {
  const ll = body("LL", "top", "left");
  const small = {
    ...ll, outsideDiameterMm: 19.5, internalAreaMm2: 200,
    hubs: ll.hubs.map((hub) => ({ ...hub, diameterMm: hub.face === "left" ? 20 : 30 })),
  };
  // The supplied OD fits inside 20 mm, but the same 3/4-inch EMT drawn by the router cannot.
  expect(() => racewayProductDefinition(small)).toThrow(/left hub.*standard outside diameter for 3\/4" EMT/);
  const atDiameter = (diameterMm: number) => racewayProductDefinition({
    ...small, hubs: small.hubs.map((hub) => hub.face === "left" ? { ...hub, diameterMm } : hub),
  });
  expect(() => atDiameter(23.418)).toThrow(/left hub/);
  expect(() => atDiameter(23.419)).not.toThrow();
  expect(() => racewayProductDefinition({ ...small, conduitType: "fmc" })).not.toThrow();
  expect(() => racewayProductDefinition({ ...small, conduitType: "imc" })).not.toThrow();
  // A supplied diameter above the standard must still fit the actual hub.
  expect(() => racewayProductDefinition({ ...ll, outsideDiameterMm: 31 })).toThrow(/hub does not fit/);
});

it("connects a reversed sweep, refuses wrong material and size, reads quantities after reopen and undoes the joined run", () => {
  const set = PackSet.create(FIRST_PARTY_ADDONS);
  let model: ModelState = { modelId: "products", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const log: Changeset[] = [];
  let n = 0;
  function edit(command: Command, refusal?: RegExp) {
    const result = withPackSet(set, () => withUpgradePolicy(() => true, () => planCommit(model, [], {
      idempotencyKey: "p-" + ++n, baseRevision: model.revision, actor: { id: "eng", name: "Engineer", kind: "human" }, command,
    }, () => "2026-12-16T00:00:00Z", log)));
    if (refusal) {
      if (result.ok) throw new Error("Expected a refused edit");
      expect(result.error.message).toMatch(refusal);
      return;
    }
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
    log.push(result.changeset);
  }
  edit({ type: "create_level", levelId: "level", name: "Level 1", elevationMm: 0 });
  edit({ type: "save_part_types", types: [
    { typeId: "type-ll", definition: racewayProductDefinition(body("LL", "top", "left")) },
    { typeId: "type-bend", definition: racewayProductDefinition(sweep) },
  ] });
  edit({ type: "place_part", partId: "ll", typeId: "type-ll",
    levelId: "level", position: { x: 0, y: 0 }, offsetMm: 1000, mark: "LL-1" });
  edit({ type: "place_part", partId: "bend", typeId: "type-bend",
    levelId: "level", position: { x: -1500, y: 0 }, rotationDeg: 180, offsetMm: 1000, mark: "SW-1" });
  const route: Extract<Command, { type: "route_run" }> = {
    type: "route_run", domain: "conduit", idPrefix: "wire", levelId: "level", system: { kind: "power", name: "Power", id: "power" },
    elevationMm: 1000, size, points: [], from: { kind: "part", partId: "ll", connectorId: "left" },
    to: { kind: "part", partId: "bend", connectorId: "inlet" },
  };
  edit({ ...route, size: { shape: "conduit", conduitType: "pvc", tradeSizeMm: 19.05 } }, /requires EMT/);
  edit({ ...route, size: { shape: "conduit", conduitType: "emt", tradeSizeMm: 25.4 } }, /size|transition|fit/);
  edit(route);
  edit({ type: "resize_stretch", segmentIds: ["wire-s1"], idPrefix: "resize",
    size: { shape: "conduit", conduitType: "pvc", tradeSizeMm: 19.05 } }, /requires EMT.*PVC/);
  const reopened: ModelState = JSON.parse(canonicalJson(model));
  const e = reopened.elements;
  const type = e["type-bend"], bend = e.bend, ll = e.ll;
  if (type?.kind !== "part_type" || bend?.kind !== "part" || ll?.kind !== "part") throw new Error("Missing placed product");
  expect(partConnector(bend, type, "outlet")?.position).toEqual({ x: -1687, y: -207, z: 1000 });
  expect(powerPickable(e, bend)).toBe(false);
  expect(powerPickable(e, ll)).toBe(false);
  expect(uncircuitedLoads(reopened)).toEqual([]);
  const checks = electricalCheck(new ElectricalLoadEngine(CONNECTED_LOAD_ONLY), reopened);
  expect(checks.some((item) => item.kind === "uncircuited")).toBe(false);
  expect(bend.links?.inlet?.elementId).toBeDefined();
  expect(bend.links?.inlet?.elementId).toBe(ll.links?.left?.elementId);
  expect(type.definition.source).toEqual({ kind: "cut_sheet", fileName: sweep.source });
  expect(resolveField(e, "bend", "param.internal_area").value).toBe(343);
  expect(resolveField(e, "ll", "param.outside_diameter").value).toBe(23.42);
  edit({ type: "undo", revision: reopened.revision });
  expect(Object.values(model.elements).filter((v) => v.kind === "run_segment")).toHaveLength(0);
  expect(model.elements.ll?.kind === "part" && model.elements.ll.links?.left).toBeUndefined();
});

it("validates coupling and connector geometry, connects reversed fittings, reads quantities after reopen and undoes cleanly (#1160)", () => {
  // Reject impossible coupling and connector geometry, standard OD mismatch, and invalid styles/sizes
  for (const bad of [
    { ...coupling, outerDiameterMm: 23.418 },
    { ...coupling, outsideDiameterMm: 29 },
    { ...coupling, insertionDepthMm: 26 },
    { ...coupling, conduitType: "ser" as const },
    { ...connector, bodyDiameterMm: 23.418 },
    { ...connector, outsideDiameterMm: 31 },
    { ...connector, insertionDepthMm: 34 },
    { ...connector, threadDiameterMm: 20.8 },
    { ...connector, source: "   " },
  ]) {
    expect(() => racewayProductDefinition(bad)).toThrow();
  }
  // IMC upper-bound clearance and FMC un-tabulated OD do not substitute for a standard OD fit check
  expect(() => racewayProductDefinition({ ...coupling, conduitType: "imc", outsideDiameterMm: 21, internalAreaMm2: 200, outerDiameterMm: 22 })).not.toThrow();
  expect(() => racewayProductDefinition({ ...connector, conduitType: "fmc", outsideDiameterMm: 21, internalAreaMm2: 200, bodyDiameterMm: 22 })).not.toThrow();

  const couplingDef = racewayProductDefinition(coupling);
  const connectorDef = racewayProductDefinition(connector);
  const couplingPorts = resolveConnectors(couplingDef, {});
  const connectorPorts = resolveConnectors(connectorDef, {});
  expect(couplingPorts.map((p) => [p.id, p.position, p.direction])).toEqual([
    ["inlet", [-26, 0, 0], [-1, 0, 0]],
    ["outlet", [26, 0, 0], [1, 0, 0]],
  ]);
  expect(couplingPorts[0]?.values?.["electrical.coupling_style"]).toBe("set_screw");
  expect(connectorPorts.map((p) => [p.id, p.position, p.direction])).toEqual([
    ["raceway", [-34, 0, 0], [-1, 0, 0]],
    ["enclosure", [14, 0, 0], [1, 0, 0]],
  ]);
  expect(connectorPorts[0]?.values?.["electrical.connector_style"]).toBe("insulated_throat");
  expect(connectorPorts[1]?.values?.["electrical.port_kind"]).toBe("enclosure_knockout");
  expect(connectorPorts[1]?.values?.["electrical.thread_diameter_mm"]).toBe(26.6);
  expect(connectorAccepts(couplingPorts[0]!, size)).toBe(true);
  expect(connectorAccepts(couplingPorts[0]!, { ...size, conduitType: "pvc" })).toBe(false);
  expect(connectorAccepts(connectorPorts[0]!, size)).toBe(true);
  expect(connectorAccepts(connectorPorts[1]!, size)).toBe(false);
  expect(connectorAccepts(connectorPorts[1]!, { ...size, conduitType: "pvc" })).toBe(false);
  expect(connectorAccepts(connectorPorts[0]!, { ...size, conduitType: "rmc" })).toBe(false);

  // Connected end-to-end model run: coupling (rotated 180°) -> EMT run -> connector (rotated 0°), bad connections, reopen & undo
  const set = PackSet.create(FIRST_PARTY_ADDONS);
  let model: ModelState = { modelId: "fittings", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const log: Changeset[] = [];
  let n = 0;
  function edit(command: Command, refusal?: RegExp) {
    const result = withPackSet(set, () => withUpgradePolicy(() => true, () => planCommit(model, [], {
      idempotencyKey: "f-" + ++n, baseRevision: model.revision, actor: { id: "eng", name: "Engineer", kind: "human" }, command,
    }, () => "2027-01-01T18:00:00Z", log)));
    if (refusal) {
      if (result.ok) throw new Error("Expected a refused edit");
      expect(result.error.message).toMatch(refusal);
      return;
    }
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
    log.push(result.changeset);
  }

  edit({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  edit({ type: "save_part_types", types: [
    { typeId: "type-cp", definition: couplingDef },
    { typeId: "type-cn", definition: connectorDef },
  ] });
  // Reversed coupling (180°): inlet now faces +X at x = 26, outlet faces -X at x = -26
  edit({ type: "place_part", partId: "cp1", typeId: "type-cp", levelId: "L1", position: { x: 0, y: 0 }, rotationDeg: 180, offsetMm: 1000, mark: "CP-1" });
  // Connector at x = 1000: raceway hub faces -X at x = 966, enclosure knockout hub faces +X at x = 1014
  edit({ type: "place_part", partId: "cn1", typeId: "type-cn", levelId: "L1", position: { x: 1000, y: 0 }, rotationDeg: 0, offsetMm: 1000, mark: "CN-1" });

  const join: Extract<Command, { type: "route_run" }> = {
    type: "route_run", domain: "conduit", idPrefix: "emt-fit", levelId: "L1",
    system: { kind: "power", name: "Power", id: "power" }, elevationMm: 1000, size, points: [],
    from: { kind: "part", partId: "cp1", connectorId: "inlet" },
    to: { kind: "part", partId: "cn1", connectorId: "raceway" },
  };
  // The enclosure thread mates with the box. It must never start a second run or a reducer.
  const beforeMount = canonicalJson(model);
  edit({ ...join, to: { kind: "part", partId: "cn1", connectorId: "enclosure" } }, /mounting port/);
  edit({ ...join, size: { ...size, tradeSizeMm: 25.4 }, from: { kind: "part", partId: "cn1", connectorId: "enclosure" } }, /mounting port/);
  expect(canonicalJson(model)).toBe(beforeMount);
  // Wrong material and wrong trade size refused cleanly
  edit({ ...join, size: { shape: "conduit", conduitType: "pvc", tradeSizeMm: 19.05 } }, /requires EMT/);
  edit({ ...join, size: { shape: "conduit", conduitType: "emt", tradeSizeMm: 25.4 } }, /size|transition|fit/);
  edit(join);

  const reopened: ModelState = JSON.parse(canonicalJson(model));
  const e = reopened.elements;
  const tCp = e["type-cp"], tCn = e["type-cn"], pCp = e.cp1, pCn = e.cn1;
  if (tCp?.kind !== "part_type" || tCn?.kind !== "part_type" || pCp?.kind !== "part" || pCn?.kind !== "part") {
    throw new Error("Missing saved fitting");
  }
  expect(partConnector(pCp, tCp, "inlet")?.position).toEqual({ x: 26, y: 0, z: 1000 });
  expect(partConnector(pCp, tCp, "outlet")?.position).toEqual({ x: -26, y: 0, z: 1000 });
  expect(partConnector(pCn, tCn, "raceway")?.position).toEqual({ x: 966, y: 0, z: 1000 });
  expect(partConnector(pCn, tCn, "enclosure")?.position).toEqual({ x: 1014, y: 0, z: 1000 });
  expect(powerPickable(e, pCp)).toBe(false);
  expect(powerPickable(e, pCn)).toBe(false);
  expect(uncircuitedLoads(reopened)).toEqual([]);
  expect(pCp.links?.inlet?.elementId).toBeDefined();
  expect(pCp.links?.inlet?.elementId).toBe(pCn.links?.raceway?.elementId);
  expect(resolveField(e, "cp1", "param.trade_size").value).toBeCloseTo(19.05, 4);
  expect(resolveField(e, "cp1", "param.length").value).toBe(52);
  expect(resolveField(e, "cp1", "param.outer_diameter").value).toBe(28);
  expect(resolveField(e, "cp1", "param.insertion_depth").value).toBe(22);
  expect(resolveField(e, "cn1", "param.body_length").value).toBe(34);
  expect(resolveField(e, "cn1", "param.thread_length").value).toBe(14);
  expect(resolveField(e, "cn1", "param.thread_diameter").value).toBe(26.6);
  expect(resolveField(e, "cn1", "param.internal_area").value).toBe(343);

  // Undo restores clean state without orphan run segments or links
  edit({ type: "undo", revision: reopened.revision });
  expect(Object.values(model.elements).filter((v) => v.kind === "run_segment")).toHaveLength(0);
  expect(model.elements.cp1?.kind === "part" && model.elements.cp1.links?.inlet).toBeUndefined();
  expect(model.elements.cn1?.kind === "part" && model.elements.cn1.links?.raceway).toBeUndefined();
});
