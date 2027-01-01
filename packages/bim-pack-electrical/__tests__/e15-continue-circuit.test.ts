/**
 * @jest-environment node
 *
 * Round 15 lane E15 (E2): keep adding devices to one circuit while placing.
 * AUDIT §5 E2: "Circuiting is after the fact; no 'keep adding to this
 * circuit' while placing." Electrical › Circuits › Continue circuit › L1 ›
 * place 4 receptacles → all four on one circuit, each placement one edit.
 *
 * Each device joins through Electrical's connect face (the "+" grip's), and
 * the face now reads positions a circuit already holds as "join that
 * circuit". Fails on the old code: the face started a second circuit on
 * those spaces (or refused: they were taken), and `planContinueCircuit` did
 * not exist.
 */
import { asElementId, builtinPartType, commandSchema, sourceTradeOf, validateModel, withUpgradePolicy, type ElementId, type PartConnector, type ServiceLink } from "@permitzip/bim-kernel";
import { electricalConnect, newUncircuitedDevices, panelCircuits, planCircuitDrop, planContinueCircuit, planRemoveFromCircuits, SUPPLY_STANDARD_NAME, type ContinueCircuitTarget } from "../src";
import { Building, loadType, TYPES } from "../../bim-kernel/__tests__/fixtures/electrical-building";

function linkOf(b: Building, partId: string): string | null {
  const p = b.head.elements[partId];
  if (p?.kind !== "part") return null;
  return Object.values(p.served ?? {})[0] ?? null;
}

function runAll(b: Building, commands: readonly Parameters<Building["ok"]>[0][]): void {
  for (const c of commands) b.ok(c);
}

describe("circuit membership is one edit", () => {
  function connected() {
    const b = new Building();
    b.place("l1", "panel208", { panel_name: "L1" }, "L1");
    for (const [i, elementId] of ["a", "b", "c"].entries()) {
      b.place(elementId, "receptacle", { voltage: 120, load_va: 180 });
      b.ok({ type: "create_service_link", linkId: "c-" + elementId, sourceId: "l1", positions: [1 + 2 * i], members: [{ elementId }] });
    }
    return b;
  }

  it.each(["new", "existing", "remove"])("undo restores both source circuits after one %s operation", (operation) => {
    const b = connected();
    const before = b.head.revision;
    const plan = operation === "remove"
      ? planRemoveFromCircuits(b.head, ["a", "b"])
      : planCircuitDrop(b.head, ["a", "b"], { panelId: "l1", ...(operation === "existing" ? { linkId: "c-c" } : { slot: 7 }) }, "new");
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.commands).toHaveLength(1);
    const edit = commandSchema.parse(plan.commands[0]);
    expect(edit).toMatchObject({ type: "batch_service_links", label: plan.label });
    b.ok(edit);
    const destination = operation === "remove" ? null : operation === "existing" ? "c-c" : "new";
    expect(b.head.revision).toBe(before + 1);
    expect(["a", "b", "c"].map((id) => linkOf(b, id))).toEqual([destination, destination, "c-c"]);
    b.ok({ type: "undo", revision: b.head.revision });
    expect(["a", "b", "c"].map((id) => linkOf(b, id))).toEqual(["c-a", "c-b", "c-c"]);
    expect(panelCircuits(b.head, "l1").map((c) => [c.linkId, c.members])).toEqual([["c-a", 1], ["c-b", 1], ["c-c", 1]]);
  });

  it("leaves the same device's other services alone when moving or removing its power connection", () => {
    const b = connected();
    const source = b.el("l1");
    const device = b.el("a");
    const power = b.el("c-a");
    if (source.kind !== "part" || device.kind !== "part" || power.kind !== "service_link") throw new Error("Expected the connected device");
    const signal: ServiceLink = {
      ...power, trade: "mechanical", adapter: "mechanical", id: asElementId("signal"),
      source: { ...power.source, positions: [] }, members: [{ elementId: device.id, connector: "controls" }],
    };
    const model = { ...b.head, elements: {
      ...b.head.elements, signal,
      l1: { ...source, feeds: [...(source.feeds ?? []), signal.id] },
      a: { ...device, served: { ...device.served, controls: signal.id } },
    } };
    expect(validateModel(model)).toEqual([]);
    const remove = planRemoveFromCircuits(model, ["a"]);
    expect(remove).toMatchObject({ ok: true, commands: [{ type: "remove_link_members", linkId: "c-a" }] });
    const move = planCircuitDrop(model, ["a"], { panelId: "l1", linkId: "c-b" }, "new");
    expect(move).toMatchObject({ ok: true, commands: [{ type: "batch_service_links", commands: [
      { type: "remove_link_members", linkId: "c-a" }, { type: "add_link_members", linkId: "c-b" },
    ] }] });
  });

  it("refuses an air handler before a powered air terminal loses its circuit", () => {
    const b = connected();
    const duct = (id: string, systemKind: string, x: number, out = false): PartConnector => ({
      id, label: id, domain: "duct", systemKind, position: [x, 0, 300], direction: [out ? 1 : -1, 0, 0],
      shape: "round", diameter: 300, flowDirection: out ? "out" : "in",
    });
    const base = loadType("Supply diffuser", "air_terminal", 1);
    b.ok({ type: "place_part", partId: "device", typeId: "diffuser", levelId: "lvl-1", position: { x: 4900, y: 0 },
      partType: { ...base, connectors: [...base.connectors, duct("neck", "supply_air", 0)] }, values: { voltage: 120, load_va: 180 } });
    b.ok({ type: "place_part", partId: "ahu", typeId: "rooftop", levelId: "lvl-1", position: { x: 6400, y: 0 },
      partType: { ...loadType("Rooftop unit", "mechanical_equipment", 1),
        connectors: [duct("supply", "supply_air", 300, true), duct("return", "return_air", -300), duct("oa", "outside_air", 0)] } });
    b.ok({ type: "add_link_members", linkId: "c-a", members: [{ elementId: "device" }] });
    const ahu = b.el("ahu");
    expect(ahu.kind === "part" && sourceTradeOf(b.head.elements, ahu)?.adapter.trade).toBe("mechanical");
    expect(planCircuitDrop(b.head, ["device"], { panelId: "ahu" }, "fresh")).toMatchObject({ ok: false, reason: expect.stringMatching(/electrical/i) });
    expect(linkOf(b, "device")).toBe("c-a");

    // The destination can change from a panel to an air source after preview.
    b.ok({ type: "place_part", partId: "l2", typeId: "second", levelId: "lvl-1", position: { x: 8100, y: 0 },
      partType: { ...TYPES.panel208, typeName: "Second panel" }, values: { panel_name: "L2" } });
    const move = planCircuitDrop(b.head, ["device"], { panelId: "l2" }, "fresh");
    if (!move.ok) throw new Error(move.reason);
    const command = commandSchema.parse(move.commands[0]);
    const rooftop = b.el("rooftop");
    if (rooftop.kind !== "part_type") throw new Error("Missing test type");
    withUpgradePolicy(() => true, () => b.ok({ type: "save_part_types", types: [{ typeId: "second",
      definition: { ...rooftop.definition, typeName: "Replacement unit", instanceParams: TYPES.panel208.instanceParams } }] }));
    const after = b.el("l2");
    expect(after.kind === "part" && sourceTradeOf(b.head.elements, after)?.adapter.trade).toBe("mechanical");
    expect(b.refused(command)).toMatch(/source|trade/);
    expect(linkOf(b, "device")).toBe("c-a");
    expect(b.head.elements.fresh).toBeUndefined();
  });

  it("rejects removed positions at preview and commit, including a move already in flight", () => {
    const b = connected();
    b.ok({ type: "create_service_link", linkId: "spare", sourceId: "l1", positions: [24], members: [] });
    const move = () => planCircuitDrop(b.head, ["a"], { panelId: "l1", linkId: "spare" }, "fresh");
    const plan = move();
    if (!plan.ok) throw new Error(plan.reason);
    const type = b.el("type-panel208");
    if (type.kind !== "part_type") throw new Error("missing panel type");
    b.ok({ type: "save_part_types", types: [{ typeId: type.id,
      definition: { ...type.definition, typeValues: { ...type.definition.typeValues, circuits: 18 } } }] });
    const before = b.head;
    expect(move()).toMatchObject({ ok: false, reason: expect.stringContaining("no circuit 24") });
    expect(b.refused(plan.commands[0])).toMatch(/no circuit 24/);
    expect(b.head).toBe(before);
    expect(linkOf(b, "a")).toBe("c-a");
    expect(planCircuitDrop(b.head, ["a"], { panelId: "l1", linkId: "c-c" }, "fresh").ok).toBe(true);
  });

  it("keeps power when an explicit adapter would switch to logical ports in transit", () => {
    const b = connected();
    withUpgradePolicy(() => true, () => {
      b.ok({ type: "create_service_link", linkId: "spare", sourceId: "l1", positions: [24], adapter: "electrical", members: [] });
      const plan = planCircuitDrop(b.head, ["a"], { panelId: "l1", linkId: "spare" }, "fresh");
      if (!plan.ok) throw new Error(plan.reason);
      const command = commandSchema.parse(plan.commands[0]);
      b.ok({ type: "save_catalog_entry",
        entry: { type: "electrical_supply_standard", name: SUPPLY_STANDARD_NAME, standard: "iec_400_230" } });
      const before = b.head;
      expect(b.refused(command)).toMatch(/physical/i);
      expect(b.head).toBe(before);
      expect(linkOf(b, "a")).toBe("c-a");
      expect(b.el("spare")).toMatchObject({ members: [] });
    });
  });

  it.each([
    ["supply standard", "builtin:generator-150kw-480@1", undefined],
    ["voltage", "builtin:generator-150kw-480@1", undefined],
    ["voltage", "builtin:generator-150kw-480@2", "output"],
    ["missing phases", "builtin:generator-150kw-480@2", "output"],
    ["missing phases", "builtin:generator-150kw-480@2", undefined],
    ["missing phases", "builtin:generator-150kw-480@1", undefined],
    ["missing phases", "builtin:wire-trough-480@1", undefined],
    ["missing phases", "meter-section", undefined],
    ["missing phases", "fed-meter-section", undefined],
    ["missing phases", "ct-meter-section", undefined],
  ] as const)("can remove a physical branch after a change to its source (%s on %s, port %s)", (field, typeId, sourcePort) => {
    const b = new Building();
    const terminal = typeId === "meter-section" ? "bus_in" : "feeder";
    const source = typeId.endsWith("meter-section") ? {
      ...TYPES.panel480, familyName: typeId === "ct-meter-section" ? "Meter and CT cabinet" : "Switchboard", typeName: "Meter Section",
      typeParams: TYPES.panel480.typeParams.map(p => p.name === "bus_rating" ? { ...p, name: "amps" } : p),
      typeValues: { voltage: 480, phases: "3", amps: 1200 },
      connectors: TYPES.panel480.connectors.map(c => ({ ...c, id: terminal })),
    } : builtinPartType(typeId)?.definition;
    if (!source) throw new Error("Missing distribution equipment");
    b.ok({ type: "place_part", partId: "supply", typeId, partType: source, levelId: "lvl-1", position: { x: 0, y: 0 } });
    b.place("device", "mech3", { voltage: 480, load_va: 180 });
    withUpgradePolicy(() => true, () => {
      if (typeId.endsWith("meter-section")) {
        b.place("main", "panel480", { panel_name: "Main" });
        b.ok({ type: "create_service_link", sourceId: "main", linkId: "tie", members: [{ elementId: "supply", connector: terminal }] });
      }
      b.ok({ type: "create_service_link", sourceId: "supply", sourcePort, adapter: "electrical", linkId: "load", members: [{ elementId: "device" }] });
      if (field === "voltage" || field === "missing phases") {
        const { typeParams, typeValues } = source;
        const definition = field === "missing phases"
          ? { ...source, typeParams: typeParams.filter(p => p.name !== "phases"),
              typeValues: Object.fromEntries(Object.entries(typeValues).filter(([key]) => key !== "phases")) }
          : { ...source, typeValues: { ...typeValues, voltage: 4160 } };
        b.ok({ type: "save_part_types", types: [{ typeId, definition }] });
      } else {
        b.ok({ type: "save_catalog_entry", entry: { type: "electrical_supply_standard", name: SUPPLY_STANDARD_NAME, standard: "iec_400_230" } });
      }
    });
    if (typeId === "ct-meter-section") expect(b.el("tie")).toMatchObject({ role: "feeder" });
    expect(b.el("load")).toMatchObject({ role: "branch", source: { positions: [] } });
    if (field !== "supply standard") {
      b.place("dest", "panel480", { panel_name: "Dest" });
      const definition = { ...TYPES.mech3, connectors: TYPES.mech3.connectors.map(port => ({ ...port, id: "electrical1" })) };
      withUpgradePolicy(() => true, () => b.ok({ type: "save_part_types", types: [{ typeId: "type-mech3", definition }] }));
      expect(planCircuitDrop(b.head, ["device"], { panelId: "dest", slot: 1 }, "new")).toMatchObject({ ok: false, reason: expect.stringContaining("connector") });
      withUpgradePolicy(() => true, () => b.ok({ type: "save_part_types", types: [{ typeId: "type-mech3", definition: TYPES.mech3 }] }));
    }
    const plan = planRemoveFromCircuits(b.head, ["device"]);
    if (!plan.ok) throw new Error(plan.reason);
    b.ok(plan.commands[0]);
    expect(linkOf(b, "device")).toBeNull();
  });

  it("can remove a physical branch with an explicit adapter after the panel standard changes", () => {
    const b = new Building();
    b.ok({ type: "place_part", partId: "panel", typeId: "rack", levelId: "lvl-1", position: { x: 0, y: 0 },
      partType: { ...TYPES.panel208, typeValues: { voltage: 208, phases: "3", circuits: 12 } } });
    b.place("device", "receptacle", { voltage: 120, load_va: 180 });
    withUpgradePolicy(() => true, () => {
      b.ok({ type: "create_service_link", sourceId: "panel", adapter: "electrical", positions: [1], linkId: "load", members: [{ elementId: "device" }] });
      b.ok({ type: "save_catalog_entry", entry: { type: "electrical_supply_standard", name: SUPPLY_STANDARD_NAME, standard: "iec_400_230" } });
    });
    const plan = planRemoveFromCircuits(b.head, ["device"]);
    if (!plan.ok) throw new Error(plan.reason);
    b.ok(plan.commands[0]);
    expect(linkOf(b, "device")).toBeNull();
  });

  it("can remove devices after the supply standard changes without accepting the old panel as a destination", () => {
    const b = connected();
    withUpgradePolicy(() => true, () => b.ok({ type: "save_catalog_entry",
      entry: { type: "electrical_supply_standard", name: SUPPLY_STANDARD_NAME, standard: "iec_400_230" } }));
    b.valid();
    expect(planCircuitDrop(b.head, ["a"], { panelId: "l1", linkId: "c-b" }, "fresh").ok).toBe(false);
    const plan = planRemoveFromCircuits(b.head, ["a", "b"]);
    if (!plan.ok) throw new Error(plan.reason);
    b.ok(plan.commands[0]);
    expect(["a", "b", "c"].map(id => linkOf(b, id))).toEqual([null, null, "c-c"]);
    b.ok({ type: "undo", revision: b.head.revision });
    expect(["a", "b"].map(id => linkOf(b, id))).toEqual(["c-a", "c-b"]);
  });

  it("keeps an ordinary circuit usable when an old member no longer has a power connector", () => {
    const b = connected();
    b.place("unit", "mech1", { voltage: 120, load_va: 180 });
    b.ok({ type: "add_link_members", linkId: "c-a", members: [{ elementId: "unit" }] });
    const type = b.el("type-mech1");
    if (type.kind !== "part_type") throw new Error("Missing equipment type");
    const model = { ...b.head, elements: { ...b.head.elements, [type.id]: { ...type,
      definition: { ...type.definition, category: "electrical_device" as const, connectors: [] } } } };
    expect(planCircuitDrop(model, ["b"], { panelId: "l1", linkId: "c-a" }, "new").ok).toBe(true);
    expect(planRemoveFromCircuits(model, ["unit"]).ok).toBe(true);
  });

  it("a medium-voltage nameplate alone does not turn a load into distribution equipment", () => {
    const b = connected();
    const type = b.el("type-receptacle");
    const part = b.el("a");
    if (type.kind !== "part_type" || part.kind !== "part") throw new Error("Missing load");
    const model = { ...b.head, elements: { ...b.head.elements, [type.id]: { ...type,
      definition: { ...loadType("Motor", "electrical_equipment", 3), typeValues: { phases: 3 },
        typeParams: [{ name: "phases", label: "Phases", kind: "number" as const, unit: "count" as const }] } },
      a: { ...part, values: { voltage: 4160, load_va: 180 } } } };
    expect(planRemoveFromCircuits(model, ["a"]).ok).toBe(true);
  });

  it.each([
    ["Fire alarm control panel", "circuits", 8],
    ["Switchgear space heater", "circuits", 1],
    ["Pump controller", "main_breaker", 20],
    ["Motor starter", "secondary_voltage", 120],
  ] as const)("treats a %s with only power demand as a load, including on an existing circuit", (family, key, value) => {
    const b = connected();
    b.ok({ type: "place_part", partId: "control", typeId: "alarm", levelId: "lvl-1", position: { x: 5000, y: 0 },
      partType: { ...loadType(family, "electrical_equipment", 1),
        typeParams: [
          { name: key, label: key, kind: "number", unit: key === "main_breaker" ? "a" : key === "secondary_voltage" ? "v" : "count" },
          { name: "mains", label: "Supply", kind: "text" },
        ], typeValues: { [key]: value, mains: "120 VAC" } }, values: { voltage: 120, load_va: 180 } });
    const put = (id: string, linkId: string) => {
      const plan = planCircuitDrop(b.head, [id], { panelId: "l1", linkId }, "unused");
      if (!plan.ok) throw new Error(plan.reason);
      b.ok(plan.commands[0]);
    };
    put("control", "c-a");
    put("b", "c-a");
    put("control", "c-c");
    expect(linkOf(b, "control")).toBe("c-c");
    const remove = planRemoveFromCircuits(b.head, ["control"]);
    if (!remove.ok) throw new Error(remove.reason);
    b.ok(remove.commands[0]);
    expect(linkOf(b, "control")).toBeNull();
    expect(linkOf(b, "b")).toBe("c-a");
  });

  const starterCases: Record<string, number | string>[] = [{}, { secondary_voltage: 120 }, { secondary_system: "24 V" }];
  it.each(starterCases)("keeps a starter and its controls separate from distribution equipment (%j)", extra => {
    const b = connected();
    b.ok({ type: "place_part", partId: "relay", typeId: "starter", levelId: "lvl-1", position: { x: 5000, y: 0 },
      partType: { ...loadType("Motor starter", "electrical_equipment", 1),
        typeParams: [
          { name: "primary_voltage", label: "Primary", kind: "number", unit: "v" },
          { name: "secondary_voltage", label: "Secondary", kind: "number", unit: "v" },
          { name: "secondary_system", label: "Control voltage", kind: "text" },
        ], typeValues: { primary_voltage: 120, ...extra } }, values: { voltage: 120, load_va: 180 } });
    const plan = planCircuitDrop(b.head, ["relay"], { panelId: "l1", linkId: "c-b" }, "fresh");
    if (!plan.ok) throw new Error(plan.reason);
    b.ok(plan.commands[0]);
    expect(planRemoveFromCircuits(b.head, ["relay"]).ok).toBe(true);
  });

  it.each([["Relay", "load"], ["Relay", "bus"], ["Generator space heater", "load"]])("keeps a %s with a logical %s port and its lamp on their own circuits", (family, sourcePort) => {
    const b = connected();
    b.ok({ type: "place_part", partId: "relay", typeId: "relay-type", levelId: "lvl-1", position: { x: 5000, y: 0 },
      partType: loadType(family, "electrical_equipment", 1), values: { voltage: 120, load_va: 180 } });
    withUpgradePolicy(() => true, () => b.ok({ type: "create_service_link", linkId: "logical", adapter: "electrical",
      role: "branch", sourceId: "relay", sourcePort, members: [{ elementId: "a", connector: "controls" }] }));
    const plan = planCircuitDrop(b.head, ["relay", "a"], { panelId: "l1", linkId: "c-b" }, "fresh");
    if (!plan.ok) throw new Error(plan.reason);
    b.ok(plan.commands[0]);
    expect(linkOf(b, "relay")).toBe("c-b");
    expect(b.el("a")).toMatchObject({ served: { power: "c-b", controls: "logical" } });
  });

  it.each([false, true])("keeps a control transformer with a 24 V secondary on the load side (text: %s)", text => {
    const b = connected();
    b.ok({ type: "place_part", partId: "relay", typeId: "control-type", levelId: "lvl-1", position: { x: 5000, y: 0 },
      partType: { ...TYPES.transformer, typeName: "Control transformer",
        typeParams: [...TYPES.transformer.typeParams, { name: "secondary_system", label: "Secondary system", kind: "text" }],
        typeValues: { kva: 0.5, primary_voltage: 120, secondary_voltage: 24, ...(text && { secondary_system: "24 V" }) },
        connectors: TYPES.transformer.connectors.map(c => ({ ...c, poles: 1, voltage: 120 })) } });
    const plan = planCircuitDrop(b.head, ["relay"], { panelId: "l1", linkId: "c-b" }, "fresh");
    if (!plan.ok) throw new Error(plan.reason);
    b.ok(plan.commands[0]);
    expect(linkOf(b, "relay")).toBe("c-b");
    expect(planRemoveFromCircuits(b.head, ["relay"]).ok).toBe(true);
  });

  it("refuses a second supply after a transformer loses the secondary recorded as voltage", () => {
    const b = new Building();
    const transformer = (voltage: number) => ({ ...TYPES.transformer,
      typeParams: TYPES.transformer.typeParams.map(p => p.name === "secondary_voltage" ? { ...p, name: "voltage" } : p),
      typeValues: { kva: 75, primary_voltage: 480, voltage } });
    b.ok({ type: "place_part", partId: "xf", typeId: "xf-type", partType: transformer(208), levelId: "lvl-1", position: { x: 0, y: 0 } });
    b.place("unit", "mech3", { voltage: 208, load_va: 1000 });
    b.place("dest", "panel208", { panel_name: "Dest" });
    withUpgradePolicy(() => true, () => {
      b.ok({ type: "create_service_link", sourceId: "xf", adapter: "electrical", linkId: "load", members: [{ elementId: "unit" }] });
      b.ok({ type: "save_part_types", types: [{ typeId: "xf-type", definition: transformer(4160) },
        { typeId: "type-mech3", definition: { ...TYPES.mech3, connectors: TYPES.mech3.connectors.map(c => ({ ...c, id: "electrical1" })) } }] });
    });
    expect(planCircuitDrop(b.head, ["unit"], { panelId: "dest", slot: 1 }, "new").ok).toBe(false);
  });

  it.each([false, true])("protects the stored connection when a type edit renames the power port (explicit adapter: %s)", explicit => {
    const b = connected();
    b.ok({ type: "place_part", partId: "unit", typeId: "type-mech1", levelId: "lvl-1", position: { x: 5000, y: 0 },
      partType: { ...TYPES.mech1, connectors: TYPES.mech1.connectors.map(port => ({ ...port, id: "line" })) },
      values: { voltage: 120, load_va: 180 } });
    withUpgradePolicy(() => true, () => b.ok({ type: "create_service_link", linkId: "unit-branch", sourceId: "l1", positions: [7],
      ...(explicit ? { adapter: "electrical" } : {}), members: [{ elementId: "unit" }] }));
    const definition = { ...TYPES.mech1, connectors: TYPES.mech1.connectors.map(port => ({ ...port, id: "electrical1" })) };
    withUpgradePolicy(() => true, () => b.ok({ type: "save_part_types", types: [{ typeId: "type-mech1", definition }] }));
    const plan = planCircuitDrop(b.head, ["unit"], { panelId: "l1", linkId: "c-b" }, "new");
    if (explicit) {
      expect(plan).toMatchObject({ ok: false, reason: expect.stringContaining("connector") });
      expect(linkOf(b, "unit")).toBe("unit-branch");
      return;
    }
    if (!plan.ok) throw new Error(plan.reason);
    b.ok(plan.commands[0]);
    expect(b.el("unit-branch")).toMatchObject({ members: [] });
    const unit = b.el("unit");
    expect(unit.kind === "part" && unit.served).toEqual({ electrical1: "c-b" });
  });

  it.each([false, true])("keeps a signal connector called power (implicit equipment input: %s)", implicit => {
    const b = connected();
    const base = implicit ? TYPES.mech1 : TYPES.receptacle;
    const port = base.connectors[0]!;
    const inputs = implicit ? [] : [{ ...port, id: "line" }];
    withUpgradePolicy(() => true, () => {
      b.ok({ type: "place_part", partId: "unit", typeId: "relay", levelId: "lvl-1", position: { x: 5000, y: 0 },
        partType: { ...base, connectors: [...inputs, { ...port, id: "power", systemKind: "electrical.controls" }] },
        values: { voltage: 120, load_va: 180 } });
      b.ok({ type: "create_service_link", linkId: "both", adapter: "electrical", role: "branch", sourceId: "c",
        members: [...inputs.map(p => ({ elementId: "unit", connector: p.id })), { elementId: "unit", connector: "power" }] });
      b.ok({ type: "edit_service_link", linkId: "both", sourceId: "l1", positions: [7] });
    });
    expect(planCircuitDrop(b.head, ["unit"], { panelId: "l1", linkId: "c-b" }, "new").ok).toBe(false);
    expect(planRemoveFromCircuits(b.head, ["unit"]).ok).toBe(false);
  });

  it("moves power without detaching a separate declared signal on a numbered link", () => {
    const b = connected();
    const base = TYPES.receptacle;
    const control = { ...base.connectors[0]!, id: "controls", systemKind: "electrical.controls" };
    withUpgradePolicy(() => true, () => {
      b.ok({ type: "save_part_types", types: [{ typeId: "type-receptacle", definition: { ...base, connectors: [...base.connectors, control] } }] });
      b.ok({ type: "create_service_link", linkId: "logical", adapter: "electrical", role: "branch",
        sourceId: "c", members: [{ elementId: "a", connector: "controls" }] });
      b.ok({ type: "edit_service_link", linkId: "logical", sourceId: "l1", positions: [7] });
    });
    const plan = planCircuitDrop(b.head, ["a"], { panelId: "l1", linkId: "c-b" }, "fresh");
    if (!plan.ok) throw new Error(plan.reason);
    b.ok(plan.commands[0]);
    expect(b.el("a")).toMatchObject({ served: { power: "c-b", controls: "logical" } });
  });

  it("refuses a move after one of two stored power terminals becomes a signal", () => {
    const b = connected();
    const base = TYPES.receptacle;
    const second = { ...base.connectors[0]!, id: "other" };
    const update = (systemKind: string) => b.ok({ type: "save_part_types", types: [{ typeId: "type-receptacle",
      definition: { ...base, connectors: [...base.connectors, { ...second, systemKind }] } }] });
    withUpgradePolicy(() => true, () => {
      update(second.systemKind);
      b.ok({ type: "add_link_members", linkId: "c-a", members: [{ elementId: "a", connector: "other" }] });
      update("electrical.controls");
    });
    expect(b.el("a")).toMatchObject({ served: { power: "c-a", other: "c-a" } });
    expect(planCircuitDrop(b.head, ["a"], { panelId: "l1", linkId: "c-b" }, "fresh").ok).toBe(false);
  });

  it("refuses to detach controls and power stored together on the same device", () => {
    const b = connected();
    b.ok({ type: "remove_link_members", linkId: "c-a", elementIds: ["a"] });
    withUpgradePolicy(() => true, () => {
      b.ok({ type: "create_service_link", linkId: "both", adapter: "electrical", role: "branch", sourceId: "c",
        members: [{ elementId: "a", connector: "power" }, { elementId: "a", connector: "controls" }] });
      b.ok({ type: "edit_service_link", linkId: "both", sourceId: "l1", positions: [7] });
    });
    expect(planRemoveFromCircuits(b.head, ["a"]).ok).toBe(false);
    expect(planCircuitDrop(b.head, ["a"], { panelId: "l1", linkId: "c-b" }, "new").ok).toBe(false);
    expect(planCircuitDrop(b.head, ["b"], { panelId: "l1", linkId: "both" }, "new").ok).toBe(false);
  });

  it.each([false, true])("leaves a logical branch alone even after moving its source to a panel (%s)", (moved) => {
    const b = connected();
    withUpgradePolicy(() => true, () => b.ok({ type: "create_service_link", linkId: "logical", adapter: "electrical",
      role: "branch", sourceId: "c", members: [{ elementId: "a", connector: "controls" }] }));
    if (moved) withUpgradePolicy(() => true, () => b.ok({ type: "edit_service_link", linkId: "logical", sourceId: "l1", positions: [7] }));
    if (moved) expect(planCircuitDrop(b.head, ["b"], { panelId: "l1", linkId: "logical" }, "fresh").ok).toBe(false);
    const plan = planRemoveFromCircuits(b.head, ["a"]);
    if (!plan.ok) throw new Error(plan.reason);
    b.ok(plan.commands[0]);
    expect(b.el("a")).toMatchObject({ served: { controls: "logical" } });
    expect(b.el("c-a")).toMatchObject({ members: [] });
  });

  it("refuses a destination on a different panel than the one the person chose", () => {
    const b = connected();
    b.place("l2", "panel208", { panel_name: "L2" }, "L2");
    const plan = planCircuitDrop(b.head, ["a"], { panelId: "l2", linkId: "c-b" }, "fresh");
    expect(plan.ok).toBe(false);
    b.place("d", "receptacle", { voltage: 120, load_va: 180 });
    expect(planContinueCircuit(b.head, "d", { panelId: "l2", linkId: "c-b", newLinkId: "fresh" }).ok).toBe(false);
    expect(linkOf(b, "a")).toBe("c-a");
  });

  it("refuses a grip move if its target was taken after preview, leaving the source connected", () => {
    const b = connected();
    const plan = electricalConnect(b.head, { elementId: "a" as ElementId }, { sourceId: "l1" as ElementId, label: "L1", distanceMm: 0, positions: [7] }, "new");
    if (!plan?.ok) throw new Error("expected a grip plan");
    expect(plan.commands).toHaveLength(1);
    expect(plan.labels).toHaveLength(1);
    b.ok({ type: "edit_service_link", linkId: "c-c", positions: [7] });
    const before = b.head;
    expect(b.refused(commandSchema.parse(plan.commands[0]))).toMatch(/already used/);
    expect(b.head).toBe(before);
    expect(linkOf(b, "a")).toBe("c-a");
  });
});

describe("e15-continue-circuit", () => {
  it("four receptacles placed one after another all land on the one circuit the first started", () => {
    const b = new Building();
    b.place("l1", "panel208", { panel_name: "L1" }, "L1", { x: -6000, y: 0 });
    let target: ContinueCircuitTarget = { panelId: "l1", linkId: null, newLinkId: "c-new" };
    const known = new Set(Object.keys(b.head.elements));
    for (const [i, x] of [0, 2000, 4000, 6000].entries()) {
      b.place(`r${i}`, "receptacle", { voltage: 120, load_va: 180 }, `R${i}`, { x, y: 0 });
      const placed = newUncircuitedDevices(b.head, known);
      expect(placed).toEqual([`r${i}`]);
      const plan = planContinueCircuit(b.head, `r${i}`, target);
      if (!plan.ok) throw new Error(plan.reason);
      // One device, one edit: nothing else is moved.
      expect(plan.commands).toHaveLength(1);
      expect(plan.commands[0]?.type).toBe(i === 0 ? "create_service_link" : "add_link_members");
      runAll(b, plan.commands);
      target = { ...target, linkId: plan.linkId };
      for (const id of placed) known.add(id);
    }
    expect(new Set([0, 1, 2, 3].map((i) => linkOf(b, `r${i}`)))).toEqual(new Set(["c-new"]));
    expect(panelCircuits(b.head, "l1")).toEqual([expect.objectContaining({ linkId: "c-new", members: 4 })]);
  });

  it("joining an existing circuit: the connect face reads the circuit's spaces as that circuit", () => {
    const b = new Building();
    b.place("l1", "panel208", { panel_name: "L1" }, "L1", { x: -6000, y: 0 });
    b.place("a", "receptacle", { voltage: 120, load_va: 180 }, "A", { x: 0, y: 0 });
    b.place("z", "receptacle", { voltage: 120, load_va: 180 }, "Z", { x: 2000, y: 0 });
    b.ok({ type: "create_service_link", linkId: "c3", sourceId: "l1", positions: [3], members: [{ elementId: "a" }] });
    const plan = electricalConnect(b.head, { elementId: "z" as ElementId }, { sourceId: "l1" as ElementId, label: "L1", distanceMm: 0, positions: [3] }, "c-other");
    expect(plan?.ok).toBe(true);
    if (!plan?.ok) return;
    runAll(b, plan.commands);
    expect(linkOf(b, "z")).toBe("c3");
    expect(b.head.elements["c-other"]).toBeUndefined();
  });

  it("free spaces still start a new circuit there, as the grip's drop always did", () => {
    const b = new Building();
    b.place("l1", "panel208", { panel_name: "L1" }, "L1", { x: -6000, y: 0 });
    b.place("z", "receptacle", { voltage: 120, load_va: 180 }, "Z", { x: 2000, y: 0 });
    const plan = electricalConnect(b.head, { elementId: "z" as ElementId }, { sourceId: "l1" as ElementId, label: "L1", distanceMm: 0, positions: [5] }, "c-5");
    if (!plan?.ok) throw new Error("expected a plan");
    runAll(b, plan.commands);
    const link = b.head.elements["c-5"];
    expect(link?.kind === "service_link" ? link.source.positions : null).toEqual([5]);
  });

  it("refuses in words when the circuit was undone, or the device can't go on that panel", () => {
    const b = new Building();
    b.place("l1", "panel208", { panel_name: "L1" }, "L1", { x: -6000, y: 0 });
    b.place("z", "receptacle", { voltage: 120, load_va: 180 }, "Z", { x: 2000, y: 0 });
    const gone = planContinueCircuit(b.head, "z", { panelId: "l1", linkId: "c-undone", newLinkId: "c-x" });
    expect(gone).toEqual({ ok: false, reason: expect.stringMatching(/circuit is gone/) });
    const noPanel = planContinueCircuit(b.head, "z", { panelId: "nope", linkId: null, newLinkId: "c-x" });
    expect(noPanel).toEqual({ ok: false, reason: expect.stringMatching(/panel is gone/) });
  });
});
