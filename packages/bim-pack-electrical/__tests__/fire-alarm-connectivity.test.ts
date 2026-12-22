/**
 * @jest-environment node
 *
 * Fire-alarm connectivity: panels, devices and circuits as the kernel's own
 * logical service links. This is model integrity only. Nothing here checks
 * spacing, capacity, listings or code compliance, and a drawn line is never
 * read as a circuit.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { canonicalJson, withUpgradePolicy, type BimElement, type Command, type ModelState, type ServiceLink } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, type Finding } from "@permitzip/bim-lint";
import {
  ELECTRICAL_LINT_RULES,
  FIRE_ALARM_ADAPTER,
  circuitDesign,
  fireAlarmCircuits,
  fireAlarmRoleOf,
  fireAlarmStarterTypes,
  type FireAlarmCircuitType,
} from "../src";
import { DEFAULT_SETTINGS, LINKS_DESIGN_FEATURE, executeCommand, type Revision } from "@permitzip/bim-kernel";
import { fireAlarm, runScript, sliceModel, defineScript } from "@permitzip/bim-script";
import example from "../../bim-script/examples/fire-alarm-circuits";
import { Building, referenceBuilding } from "../../bim-kernel/__tests__/fixtures/electrical-building";

installFirstPartyAddOns();

const RULE = "fire-alarm-connectivity";
const TYPES = Object.fromEntries(fireAlarmStarterTypes("test").map((t) => [t.id.replace("builtin:fire-alarm-", "").replace("@1", ""), t]));
const rules = ELECTRICAL_LINT_RULES.filter((r) => r.id === RULE);

type Kind = "control-panel" | "smoke-detector" | "pull-station" | "horn-strobe";
const placed = new WeakMap<Building, Set<string>>();

function place(b: Building, id: string, kind: Kind, x: number): void {
  const seen = placed.get(b) ?? new Set<string>();
  placed.set(b, seen);
  const type = TYPES[kind];
  if (!type) throw new Error(`no starter type ${kind}`);
  const first = !seen.has(kind);
  seen.add(kind);
  b.ok({ type: "place_part", partId: id, typeId: `type-fa-${kind}`, ...(first ? { partType: type.definition } : {}), levelId: "lvl-1", position: { x, y: 0 }, mark: id.toUpperCase(), values: {} });
}

/** A logical circuit link, as a session or the script kit sends it. */
function circuit(b: Building, id: string, panel: string, type: FireAlarmCircuitType | null, devices: readonly string[]): void {
  const cmd: Command = {
    type: "create_service_link", linkId: id, sourceId: panel, adapter: FIRE_ALARM_ADAPTER,
    members: devices.map((elementId) => ({ elementId })),
    design: { [FIRE_ALARM_ADAPTER]: { name: id.toUpperCase(), ...(type ? { circuitType: type } : {}) } },
  };
  withUpgradePolicy(() => true, () => b.ok(cmd));
}

function lint(model: ModelState, only = rules): Finding[] {
  const e = new LintEngine(only);
  e.build(model);
  return e.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).filter((f) => f.rule === RULE);
}
const subjects = (model: ModelState) => lint(model).map((f) => `${f.subject}|${f.severity}|${f.elementIds.join(",")}`).sort();

/** A panel with an SLC (two detectors and a pull station), an NAC (one horn/strobe), and an IDC (one pull station). */
function building(): Building {
  const b = new Building();
  place(b, "facp", "control-panel", 0);
  place(b, "sd1", "smoke-detector", 3000);
  place(b, "sd2", "smoke-detector", 6000);
  place(b, "ps1", "pull-station", 9000);
  place(b, "hs1", "horn-strobe", 12000);
  place(b, "ps2", "pull-station", 15000);
  circuit(b, "slc-1", "facp", "SLC", ["sd1", "sd2", "ps1"]);
  circuit(b, "nac-1", "facp", "NAC", ["hs1"]);
  circuit(b, "idc-1", "facp", "IDC", ["ps2"]);
  return b;
}

const edit = (m: ModelState, id: string, patch: (el: BimElement) => BimElement): ModelState => ({ ...m, elements: { ...m.elements, [id]: patch(m.elements[id] as BimElement) } });
const without = (m: ModelState, id: string): ModelState => {
  const { [id]: _gone, ...rest } = m.elements;
  return { ...m, elements: rest };
};

describe("fire-alarm connectivity", () => {
  it("a device on a circuit that has a panel and an accepted type is clean", () => {
    expect(lint(building().head)).toEqual([]);
  });

  it("stores each circuit as a link from its panel to its devices, with its own type", () => {
    const m = building().head;
    const circuits = fireAlarmCircuits(m.elements);
    expect(circuits.map((c) => [c.id, circuitDesign(c).circuitType, c.source.elementId, c.members.map((x) => x.elementId)])).toEqual([
      ["idc-1", "IDC", "facp", ["ps2"]],
      ["nac-1", "NAC", "facp", ["hs1"]],
      ["slc-1", "SLC", "facp", ["sd1", "sd2", "ps1"]],
    ]);
    expect(fireAlarmRoleOf(m.elements, m.elements.sd1 as never)).toBe("smoke_detector");
    expect(fireAlarmRoleOf(m.elements, m.elements.facp as never)).toBe("panel");
  });

  it("flags a device that is on no circuit", () => {
    const b = building();
    place(b, "sd3", "smoke-detector", 18000);
    expect(subjects(b.head)).toEqual(["no_circuit|warning|sd3"]);
  });

  it("flags a circuit whose type is missing", () => {
    const b = building();
    place(b, "sd3", "smoke-detector", 18000);
    circuit(b, "slc-2", "facp", null, ["sd3"]);
    expect(subjects(b.head)).toEqual(["no_type|error|slc-2"]);
  });

  it("flags a circuit that refers to a panel that is not in the model, and one assigned to a part that is not a panel", () => {
    const m = building().head;
    expect(subjects(without(m, "facp"))).toEqual(["unknown_panel|error|idc-1", "unknown_panel|error|nac-1", "unknown_panel|error|slc-1"]);
    const b = building();
    place(b, "sd3", "smoke-detector", 18000);
    circuit(b, "slc-2", "sd3", "SLC", []);
    // sd3 is the circuit's source, so it is also a device on no circuit.
    expect(subjects(b.head)).toEqual(["no_circuit|warning|sd3", "not_a_panel|error|sd3,slc-2"]);
  });

  it("flags a device that refers to a circuit that is not in the model", () => {
    const m = edit(building().head, "sd1", (el) => (el.kind === "part" ? { ...el, served: { in: "ghost-circuit" as never } } : el));
    expect(subjects(m)).toEqual(["unknown_circuit:ghost-circuit|error|sd1"]);
  });

  it("flags a device on a circuit type its own type does not accept, and only when its type says what it accepts", () => {
    const b = building();
    place(b, "hs2", "horn-strobe", 18000);
    circuit(b, "idc-2", "facp", "IDC", ["hs2"]);
    expect(subjects(b.head)).toEqual(["type_mismatch:idc-2|error|hs2,idc-2"]);
    // The same assignment on a type that declares nothing is not found incompatible.
    const m = edit(b.head, "type-fa-horn-strobe", (el) => (el.kind === "part_type" ? { ...el, definition: { ...el.definition, typeValues: { ...el.definition.typeValues, fire_alarm_circuit_types: "" } } } : el));
    expect(subjects(m)).toEqual([]);
  });

  it("treats a part with no fire-alarm role as not fire alarm, even on a circuit link", () => {
    const m = referenceBuilding().head;
    expect(lint(m)).toEqual([]);
  });

  it("the kernel keeps a device on one circuit: a second circuit for the same device is refused", () => {
    const b = building();
    const cmd: Command = { type: "create_service_link", linkId: "slc-2", sourceId: "facp", adapter: FIRE_ALARM_ADAPTER, members: [{ elementId: "sd1" }], design: { [FIRE_ALARM_ADAPTER]: { name: "SLC-2", circuitType: "SLC" } } };
    expect(withUpgradePolicy(() => true, () => b.refused(cmd))).toMatch(/sd1.*already served by slc-1/);
  });

  it("is the same after the model is saved and read back", () => {
    const b = building();
    place(b, "sd3", "smoke-detector", 18000);
    const before = subjects(b.head);
    const reopened = JSON.parse(canonicalJson(b.head)) as ModelState;
    expect(subjects(reopened)).toEqual(before);
    expect(before).toEqual(["no_circuit|warning|sd3"]);
    expect(fireAlarmCircuits(reopened.elements).map((c: ServiceLink) => circuitDesign(c).circuitType)).toEqual(["IDC", "NAC", "SLC"]);
  });
});

describe("existing electrical systems are unaffected", () => {
  const others = ELECTRICAL_LINT_RULES.filter((r) => r.id !== RULE);
  const run = (m: ModelState) => {
    const e = new LintEngine(others);
    e.build(m);
    return e.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).map((f) => f.rule + "|" + f.elementIds.join(",")).sort();
  };

  it("fire-alarm parts and circuits add no finding from any other electrical rule", () => {
    const base = referenceBuilding();
    const baseline = run(base.head);
    for (const kind of ["control-panel", "smoke-detector", "horn-strobe"] as const) place(base, `fa-${kind}`, kind, 40000);
    circuit(base, "fa-nac", "fa-control-panel", "NAC", ["fa-horn-strobe"]);
    expect(run(base.head)).toEqual(baseline);
  });
});

describe("the fire-alarm script kit", () => {
  // The one protocol feature the circuit links need (a logical link carries design data).
  const features = [LINKS_DESIGN_FEATURE];
  async function apply(script: ReturnType<typeof defineScript>, from: ModelState): Promise<ModelState> {
    const out = await runScript(script, { slice: sliceModel(from, script.manifest.reads, [], features), values: {}, scriptHash: "fa" });
    if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
    let head = from;
    for (const batch of out.batches) {
      const r = withUpgradePolicy(() => true, () => executeCommand(head, batch));
      if (!r.ok) throw new Error(r.error.message);
      head = { ...r.model, revision: (head.revision + 1) as Revision };
    }
    return head;
  }
  const empty = (): ModelState => ({ modelId: "fa", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

  it("the runnable example builds an SLC and an NAC from one panel and leaves one detector for the check to report", async () => {
    const model = await apply(example as never, empty());
    const circuits = fireAlarmCircuits(model.elements);
    expect(circuits.map((c) => [circuitDesign(c).name, circuitDesign(c).circuitType, c.members.length]).sort()).toEqual([["NAC-1", "NAC", 1], ["SLC-1", "SLC", 3]]);
    expect(lint(model).map((f) => `${f.subject}|${f.elementIds.map((id) => (model.elements[id] as { mark?: string }).mark ?? id).join(",")}`)).toEqual(["no_circuit|SD-3"]);
  });

  it("addDevices puts a device on the circuit, and an unknown circuit type is refused", async () => {
    const base = await apply(example as never, empty());
    const sd3 = Object.values(base.elements).find((e) => e.kind === "part" && e.mark === "SD-3");
    const slc = fireAlarmCircuits(base.elements).find((c) => circuitDesign(c).circuitType === "SLC");
    if (!sd3 || !slc) throw new Error("fixture incomplete");
    const add = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) { fireAlarm.addDevices(ctx, slc.id, [sd3.id]); } });
    expect(lint(await apply(add, base))).toEqual([]);
    const bad = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) { fireAlarm.addCircuit(ctx, { type: "XLC" as never, panel: "x" }); } });
    await expect(apply(bad, base)).rejects.toThrow();
  });
});
