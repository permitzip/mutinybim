// SPDX-License-Identifier: Apache-2.0
/**
 * One swap, four trades: change the pump in a small service bay and ask each trade what changed.
 *
 * Pump A fits the room. Pump B is too big on purpose. Both join the pipes at the same two points, so one
 * edit (`equipment.changeType`) swaps them and the pipes stay put. Each answer below then reads the same
 * model again, through a call MutinyBIM already has. There is no overall score. An answer is clear only when its
 * check ran on everything it needs.
 *
 * The run builds the bay with pump A, reads every answer, tries a pump B whose pipe connections moved
 * 100 mm (refused), swaps to the pump B that fits the pipes, reads again, and goes back to pump A to show
 * that every answer comes back. It leaves the pump you choose, with the answers written on a 3D view.
 *
 * To add an answer, write one small function beside the ones here and name it in ANSWERS. The steps are in
 * docs/review/service-bay/README.md, with two hand checks that use no MutinyBIM code.
 *
 * Everything here is made up. These are checks of a model, not a design, a code review or a lifting plan.
 *
 * Run it: `npm run example -- service-bay-swap`, or paste it to an assistant connected to MutinyBIM.
 */
import { building, checks, defineScript, documents, drafting, equipment, parts, routes, units, type ClashReport, type PlacedPart, type ScriptContext } from "@permitzip/bim-script";

const { mm, ft, in: inch } = units;

// --- The pumps ---------------------------------------------------------------------------------------

interface Pump {
  /** Along the shaft, across it, and how much room the seal needs in front, in mm. */
  readonly length: number; readonly width: number; readonly sealAccess: number;
  /** Each pipe connection's distance from the pump's middle, in mm. */
  readonly connections: number;
  readonly weightLb: number; readonly motorHp: number; readonly gpm: number; readonly headFt: number;
  /** Least circuit amps and largest breaker, as a pump's nameplate gives them. */
  readonly mca: number; readonly mocp: number;
  readonly price: string; readonly carbon: string;
}

const PUMP_A: Pump = {
  length: 900, width: 500, sealAccess: 800, connections: 200, weightLb: 400, motorHp: 5, gpm: 150, headFt: 70,
  mca: 21, mocp: 35, price: "$4,200", carbon: "600 kg",
};
const PUMP_B: Pump = {
  length: 1500, width: 1100, sealAccess: 1200, connections: 200, weightLb: 1100, motorHp: 25, gpm: 400, headFt: 150,
  mca: 94, mocp: 175, price: "$14,800", carbon: "1,700 kg",
};
/** The same pump with each connection moved 100 mm. The swap must refuse it: it no longer meets the pipes. */
const PUMP_B_MOVED: Pump = { ...PUMP_B, connections: 300 };

const TYPES = { A: "service-bay.pump-a", B: "service-bay.pump-b", moved: "service-bay.pump-b-moved" } as const;
const PUMP_HEIGHT = 1000;

function pumpType(model: string, p: Pump) {
  const b = parts.part("Service bay pump", { type: model, category: "mechanical_equipment" });
  b.box({ length: mm(p.length), width: mm(p.width), height: mm(PUMP_HEIGHT) }, { material: "#e0782f" });
  b.clearance({ id: "seal", name: "Seal access", purpose: "service_access", face: "front", depth: mm(p.sealAccess) });
  b.param("weight", { label: "Operating weight", value: p.weightLb, unit: "lb" });
  b.param("pump_rated_gpm", { label: "Rated flow", value: p.gpm, unit: "gpm" });
  b.param("pump_rated_head_ft", { label: "Rated head", value: p.headFt });
  b.param("mca", { label: "Least circuit amps", value: p.mca, unit: "a" });
  b.param("mocp", { label: "Largest breaker", value: p.mocp, unit: "a" });
  const hp = b.param("motor_hp", { label: "Motor", value: p.motorHp, unit: "hp" });
  for (const [id, x] of [["in", -p.connections], ["out", p.connections]] as const) {
    b.connectorAt({
      id, label: id === "in" ? "Inlet" : "Outlet", domain: "pipe", systemKind: "heating_water_supply", shape: "round",
      diameter: inch(4), flowDirection: id, role: "passthrough", at: [mm(x), mm(0), mm(PUMP_HEIGHT)], facing: "top",
    });
  }
  b.connectorAt({
    id: "power", label: "Power", domain: "electrical", systemKind: "power", shape: "none", voltage: 208, poles: 3,
    loadClass: "motor", role: "load", motorHp: hp, at: [mm(0), mm(0), mm(PUMP_HEIGHT)], facing: "top",
  });
  return b.build();
}

// --- The bay -----------------------------------------------------------------------------------------

/** The bay's inside faces sit 200 mm in from its column lines, which are 6096 x 4267 mm (20 x 14 ft). */
const X = 6096;
const Y = 4267;
const DOOR_WIDTH = 1000;
const PUMP_AT = { x: 3000, y: 2200 };
/** The bay's own feeder type. Saving one under a mark the model already uses would change every feeder that has it. */
const FEEDER = "SERVICE-BAY-F100";
/** A column on a footing stands at each. */
const CORNERS = [["A1", 0, 0], ["B1", X, 0], ["A2", 0, Y], ["B2", X, Y]] as const;
// Clear of anything else in the model.
const at = (x: number, y: number) => ({ x: mm(640_000 + x), y: mm(300_000 + y) });
const at3 = (x: number, y: number, height: number) => ({ ...at(x, y), height: mm(height) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

interface Bay {
  readonly ctx: ScriptContext; readonly pump: PlacedPart; readonly door: string; readonly nearWalls: readonly string[];
  /** Everything the run drew, so a check can leave out the rest of the model. */
  readonly ids: readonly string[];
}

const BUILT = ["level", "space", "wall", "slab", "opening", "beam", "column", "component", "part", "run_segment", "run_fitting", "service_link"];
const builtIds = (ctx: ScriptContext) => BUILT.flatMap((kind) => ctx.model.ofKind(kind).map((element) => element.id));

function buildBay(ctx: ScriptContext): Bay {
  const already = new Set(builtIds(ctx));

  // Structure: a storage-rated deck on two beams, four columns and four footings.
  const ground = building.level(ctx, { name: "Service bay ground", elevation: ft(0) });
  const level = building.level(ctx, { name: "Service bay floor", elevation: ft(12) });
  for (const [mark, x, y] of CORNERS) {
    building.footing(ctx, { level: ground, at: at(x, y), width: ft(5), thickness: inch(18), mark: `F-${mark}` });
    building.column(ctx, { level: ground, at: at(x, y), topLevel: level, section: "W10x33", mark: `C-${mark}` });
  }
  const stiffness = units.of("stress", 29000, "ksi");
  building.beam(ctx, { level, from: at(0, 0), to: at(X, 0), section: "W16x26", elasticModulus: stiffness, mark: "B-1" });
  building.beam(ctx, { level, from: at(0, Y), to: at(X, Y), section: "W16x26", elasticModulus: stiffness, mark: "B-2" });
  const deck = building.floor(ctx, { level, points: rect(0, 0, X, Y), thickness: inch(6), classId: "struct.floor_deck", spanDirectionDeg: 90, occupancy: "storage" });
  building.annotateDeck(ctx, deck, { selfWeightPsf: 57 });

  // Room: four walls and a 1000 mm door in the south one.
  const corners = rect(100, 100, X - 100, Y - 100);
  const [southWall = "", , , westWall = ""] = ["South wall", "East wall", "North wall", "West wall"].map((label, i) =>
    building.wall(ctx, { level, from: corners[i]!, to: corners[(i + 1) % 4]!, thickness: mm(200), height: mm(3000), label }));
  const door = building.door(ctx, { wall: southWall, along: mm(2900), width: mm(DOOR_WIDTH), height: mm(2100), mark: "D-1" });
  building.space(ctx, { level, number: "201", name: "Service bay", outline: rect(200, 200, X - 200, Y - 200) });

  // Loop: a source, the pump and a coil, joined by 4 in. steel pipe.
  ctx.edit({
    type: "save_part_types", label: "Service bay equipment",
    types: [
      { typeId: TYPES.A, definition: pumpType("Pump A", PUMP_A) },
      { typeId: TYPES.B, definition: pumpType("Pump B", PUMP_B) },
      { typeId: TYPES.moved, definition: pumpType("Pump B, connections moved", PUMP_B_MOVED) },
      { typeId: "service-bay.source", definition: loopEnd("Source", 600, "out") },
      { typeId: "service-bay.coil", definition: loopEnd("Coil", 300, "in") },
    ],
  });
  const source = equipment.place(ctx, { level, type: "service-bay.source", at: at(600, 3500), mark: "SRC-1", onSlab: deck });
  const coil = equipment.place(ctx, { level, type: "service-bay.coil", at: at(5300, 3500), mark: "HC-1", onSlab: deck });
  const pump = equipment.place(ctx, { level, type: TYPES.A, at: at(PUMP_AT.x, PUMP_AT.y), rotationDeg: 90, mark: "HWP-1", onSlab: deck });
  const size = routes.pipe(inch(4), "black_steel");
  const supply = { id: "service-bay-hws", kind: "heating_water_supply", name: "HWS" };
  const back = { id: "service-bay-hwr", kind: "heating_water_return", name: "HWR" };
  routes.along(ctx, { level, domain: "pipe", size, system: supply, from: source.connector("supply"), to: pump.connector("in"), points: [at3(600, 3370, 2500), at3(600, 2000, 2500), at3(3000, 2000, 2500)] });
  routes.along(ctx, { level, domain: "pipe", size, system: supply, from: pump.connector("out"), to: coil.connector("supply"), points: [at3(3000, 2400, 2500), at3(5300, 2400, 2500), at3(5300, 3370, 2500)] });
  routes.along(ctx, { level, domain: "pipe", size, system: back, from: coil.connector("return"), to: source.connector("return"), points: [at3(5300, 3630, 2750), at3(600, 3630, 2750)] });

  // Power: a main panel feeds PP1 through a 100 A breaker and #2 copper. PP1 feeds the pump.
  const panel = (mark: string, x: number, rotationDeg: number) =>
    equipment.place(ctx, { level, type: "builtin:panelboard-225-mcb@3", at: at(x, 1500), rotationDeg, mark, values: { panel_name: mark } });
  const mdp = panel("MDP", 508, 0);
  const pp1 = panel("PP1", 5588, 180);
  ctx.edit({
    type: "save_catalog_entry",
    entry: {
      type: "feeder_type", mark: FEEDER, ratingA: 100, poles: 3, insulation: "THHN", description: "Service bay feeder", comments: "",
      conductors: { sets: 1, phaseSize: "2", neutralSize: "2", groundSize: "8", material: "cu", groundRole: "egc" },
      conduit: { type: "EMT", tradeSize: "1-1/4" }, conduitBelowGrade: { type: "PVC", tradeSize: "1-1/4" },
    },
  });
  ctx.edit({ type: "create_service_link", linkId: "service-bay-feeder", sourceId: mdp.id, members: [{ elementId: pp1.id }], electrical: { ratingA: 100, feederType: FEEDER } });
  // No breaker is given, so the circuit takes pump A's largest allowed breaker: 35 A.
  ctx.edit({ type: "create_service_link", linkId: "service-bay-pump", sourceId: pp1.id, members: [{ elementId: pump.id, connector: "power" }] });

  // The way out: straight through the door, with the door leaf taken off.
  checks.saveOperation(ctx, {
    partId: pump.id, id: "roll-out", name: "Roll out the door",
    steps: [{ label: "Out the door", delta: [mm(0), mm(-4000), mm(0)], frame: "world", removedElementIds: [door] }],
  });
  return { ctx, pump, door, nearWalls: [southWall, westWall], ids: builtIds(ctx).filter((id) => !already.has(id)) };
}

/** The source or the coil: a box with a supply and a return connection on top. */
function loopEnd(name: string, weightLb: number, supplyFlow: "in" | "out") {
  const b = parts.part(`Service bay ${name.toLowerCase()}`, { type: name, category: "mechanical_equipment" });
  b.box({ length: mm(500), width: mm(500), height: mm(1500) }, { material: "#aab4bd" });
  b.param("weight", { label: "Operating weight", value: weightLb, unit: "lb" });
  for (const [id, y] of [["supply", -130], ["return", 130]] as const) {
    b.connectorAt({
      id, label: id === "supply" ? "Supply" : "Return", domain: "pipe", systemKind: `heating_water_${id}`, shape: "round", diameter: inch(4),
      flowDirection: id === "supply" ? supplyFlow : supplyFlow === "in" ? "out" : "in",
      ...(supplyFlow === "in" ? { flow: 150 } : {}),
      at: [mm(0), mm(y), mm(1500)], facing: "top",
    });
  }
  return b.build();
}

// --- The swap ----------------------------------------------------------------------------------------

/** One edit: the pump keeps its place, its mark and its pipes, and takes the other type. */
const swap = (bay: Bay, type: string) => equipment.changeType(bay.ctx, { parts: bay.pump.id, type });

/** Tries a swap that must fail, and returns the reason. */
function refusedSwap(bay: Bay, type: string): string {
  try {
    swap(bay, type);
  } catch (error) {
    return String(error).replace(/^\w+: /, "");
  }
  throw new Error("The pump with moved connections was accepted. It should be refused.");
}

// --- One short read for each discipline --------------------------------------------------------------

interface Answer {
  readonly question: string;
  /** "reading" is a number to look at, with no verdict. "not known" always says why. */
  readonly status: "clear" | "finding" | "reading" | "not known";
  readonly says: string;
  readonly numbers?: Readonly<Record<string, number | string>>;
  /** The call that answers, and what it leaves out. */
  readonly call?: string;
  readonly limits?: string;
}

/**
 * What a check found, and what it didn't check. It is clear only when it checked everything and found nothing.
 * A finding stands beside a gap, and says both.
 */
function verdict(findings: readonly string[], gaps: readonly string[], clear: string): Pick<Answer, "status" | "says"> {
  const open = gaps.length > 0 ? [`Not fully checked: ${gaps.join(" ")}`] : [];
  if (findings.length > 0) return { status: "finding", says: [...findings, ...open].join(" ") };
  return gaps.length > 0 ? { status: "not known", says: open.join(" ") } : { status: "clear", says: clear };
}

/** The NEC edition both power answers read. */
const NEC = "2023";

/** What a wall is called in this bay. */
const wallName = (bay: Bay, id: string | null | undefined): string => {
  const wall = id ? bay.ctx.model.find(id) : undefined;
  return wall?.kind === "wall" && typeof wall.values?.mark === "string" ? wall.values.mark : "a wall";
};

/** A number a placed part carries now, read from its type in the model. */
function partValue(bay: Bay, id: string, name: string): number | undefined {
  const part = bay.ctx.model.find(id);
  const type = part?.kind === "part" ? bay.ctx.model.find(part.typeId) : undefined;
  const value = type?.kind === "part_type" ? type.definition.typeValues?.[name] : undefined;
  return typeof value === "number" ? value : undefined;
}

function pumpValue(bay: Bay, name: string): number {
  const value = partValue(bay, bay.pump.id, name);
  if (value === undefined) throw new Error(`The placed pump has no number for ${name}.`);
  return value;
}

/**
 * Every clash finding that names one of these elements, except the saved way out, which has its own answer. Name the
 * rules an answer rests on, and `gaps` says what they didn't check. The report lists 20 at a time, worst first, so
 * ask by id and read every page. A busy model must not hide one.
 */
function clashes(bay: Bay, ids: readonly string[], rules?: readonly string[]) {
  const findings: NonNullable<ClashReport["findings"]>[number][] = [];
  const gaps: string[] = [];
  const on = rules && checks.rules(bay.ctx, { ids: rules, ruleset: "issue" }).filter((rule) => rule.enabled).map((rule) => rule.id);
  const off = rules?.filter((rule) => !on?.includes(rule)) ?? [];
  // A rule that didn't run finds nothing, and that is not a clear answer.
  if (off.length > 0) gaps.push(`This project turned off ${off.join(" and ")}.`);
  if (on?.length === 0) return { findings, gaps };
  for (let offset: number | undefined = 0; offset !== undefined;) {
    const page: ClashReport = checks.clashReport(bay.ctx, { detail: "compact", ids, involving: true, offset, ...(on ? { onlyRules: on } : {}) });
    findings.push(...(page.findings ?? []));
    offset = page.next_offset;
    if (offset !== undefined) continue;
    // The warning covers a rule that crashed, linked models that weren't read and a model read only in part.
    gaps.push(...(page.not_run ?? []).map((n) => `${n.rule}: ${n.reason}.`), ...(page.not_checked ?? []).map((n) => `${n.message}.`), ...(page.warning ? [page.warning] : []));
  }
  return { findings: findings.filter((f) => f.rule !== "saved-operation-blocked" && f.subject !== "not-checked"), gaps };
}

/** What stands in the pump's stated service space, and a closed ceiling or soffit through it. */
const PUMP_RULES = ["clearance-intrusion", "equipment-service-space"];
/** What stands in front of a door. An exterior door's landing has its own rule. */
const DOOR_RULES = ["architecture.door_clearance", "architecture.exterior_door_landing"];

function accessTo(bay: Bay, id: string, rules: readonly string[], clear: string): Pick<Answer, "status" | "says" | "call" | "limits"> {
  const { findings, gaps } = clashes(bay, [id], rules);
  // The report names a wall by its type, so say which wall it is.
  const says = findings.map((f) => `${f.message.replace("wall Wall", wallName(bay, f.elementIds.find((other) => other !== id)))}.`);
  return { ...verdict(says, gaps, clear), call: "checks.clashReport", limits: "Small overlaps are not reported. The way in or out is not checked." };
}

const pumpAccess = (bay: Bay): Answer => ({
  question: "Is the pump's service space clear?",
  ...accessTo(bay, bay.pump.id, PUMP_RULES, "Nothing stands in the pump's seal access."),
});

const doorApproach = (bay: Bay): Answer => ({
  question: "Is the space in front of the door clear?",
  ...accessTo(bay, bay.door, DOOR_RULES, "Nothing stands in the door approach."),
});

/**
 * What the way-out check doesn't say: linked models the host couldn't read, or read only in part. The clash report
 * does, whichever of its rules the project turned off.
 */
function unreadLinks(bay: Bay): readonly string[] {
  const { warning } = checks.clashReport(bay.ctx, { detail: "summary", ids: [bay.pump.id], involving: true, types: ["clearance"] });
  return warning ? [warning] : [];
}

function replacement(bay: Bay): Answer {
  const [way] = checks.checkOperations(bay.ctx, { partId: bay.pump.id }).operations;
  const question = "Can the pump roll out the door?";
  const call = "checks.checkOperations";
  return {
    question,
    ...verdict(
      way?.status === "blocked" ? [`Blocked by ${way.blockers.map((b) => (b.elementId && bay.ctx.model.find(b.elementId)?.kind === "wall" ? wallName(bay, b.elementId) : b.name)).join(" and ")}.`] : [],
      [...(way?.uncheckedReasons ?? ["No way out is saved."]), ...unreadLinks(bay)],
      "The way out is clear with the door leaf off.",
    ),
    call, limits: "One straight move at floor level. Its pipes, a trolley and lifting are not checked.",
  };
}

interface ElectricalCheck { readonly refused?: string; readonly items?: readonly { readonly severity: string; readonly says: string; readonly elementIds: readonly string[] }[] }
/** What the electrical check says about these elements. It lists every item it finds, or says why it can't. */
function electricalFindings(bay: Bay, ids: readonly string[]) {
  const { items, refused } = bay.ctx.read<ElectricalCheck>("electrical.check", { nec_edition: NEC });
  return { items: (items ?? []).filter((i) => i.elementIds.some((id) => ids.includes(id))), gaps: items ? [] : [refused ?? "The electrical check gave no list."] };
}

/** The pump's breaker, read from its circuit. */
function breakerAmps(bay: Bay): number | undefined {
  const circuit = bay.ctx.model.find("service-bay-pump");
  return circuit?.kind === "service_link" ? circuit.electrical?.ratingA : undefined;
}

function breaker(bay: Bay): Answer {
  const { items, gaps } = electricalFindings(bay, ["service-bay-pump", bay.pump.id]);
  const amps = breakerAmps(bay);
  return {
    question: "Is the pump's breaker big enough?",
    ...verdict(items.map((i) => `${i.says}.`), amps === undefined ? [...gaps, "The pump's circuit has no breaker rating."] : gaps, `The ${amps} A breaker carries the pump.`),
    call: "electrical.check", limits: "The breaker stays as it was. Nothing resizes it. The pump's amps are a made-up nameplate.",
  };
}

function motorCircuit(bay: Bay): Answer {
  const hp = pumpValue(bay, "motor_hp");
  const answer = bay.ctx.calc({ calc: "nec.motor_circuit", inputs: { hp, voltage_v: 208, phases: 3, device: "inverse_time_breaker" }, necEdition: NEC });
  const question = "What circuit does the motor want?";
  const call = "nec.motor_circuit";
  if (!answer.ok) return { question, status: "not known", says: answer.reason, call };
  const values = new Map(answer.run.values.map((v) => [v.key, v.value]));
  const wire = values.get("minimum_conductor");
  const device = values.get("max_device_a");
  // A run can succeed with a value left empty, and say why in its issues.
  const errors = answer.run.issues.filter((i) => i.severity === "error").map((i) => i.message);
  if (errors.length > 0 || typeof wire !== "string" || typeof device !== "number") return { question, status: "not known", says: errors.join(" ") || "The calculation gave no wire or breaker size.", call };
  return {
    question, status: "reading", says: `${hp} hp: ${wire} wire and a breaker of ${device} A at most.`, numbers: { hp, wire, device },
    call, limits: "The most the code allows for a bare motor. The pump's made-up nameplate asks for less. Voltage, phases and breaker type are typed here.",
  };
}

interface LoadPath {
  readonly refused?: string;
  readonly problems?: readonly string[];
  readonly footings?: readonly { readonly id: string; readonly label: string; readonly loadCounted: boolean; readonly load: { readonly equipment: number; readonly total: number } | null }[];
  readonly beams?: readonly { readonly id: string; readonly label: string; readonly loadCounted: boolean; readonly deflectionInputStatus: string; readonly maxMoment: number; readonly maxDeflection?: number }[];
}
/** The load path gives newtons and metres. */
const pounds = (newtons: number) => newtons / 4.4482216;
/** How far the equipment load on the footings may be from the weight that stands in the bay, in lb. */
const WEIGHT_TOLERANCE = 1;

function structure(bay: Bay): Answer {
  const question = "What do the footings and the beam feel?";
  const call = "struct.load_path";
  const path = bay.ctx.read<LoadPath>(call);
  const numbers: Record<string, number> = {};
  const gaps: string[] = path.refused ? [path.refused] : [];
  let carried = 0;
  for (const [corner] of CORNERS) {
    const footing = path.footings?.find((f) => f.label === `F-${corner}` && bay.ids.includes(f.id));
    if (footing?.loadCounted && footing.load) {
      carried += pounds(footing.load.equipment);
      numbers[`F-${corner} equipment lb`] = Math.round(pounds(footing.load.equipment));
    } else gaps.push(`No load was counted on F-${corner}.`);
  }
  // A counted load can still leave the pump out. The source and the coil stand here too, so all three must add up.
  const standing = bay.ids.reduce((sum, id) => sum + (partValue(bay, id, "weight") ?? 0), 0);
  if (gaps.length === 0 && Math.abs(carried - standing) > WEIGHT_TOLERANCE) {
    gaps.push(`The footings carry ${Math.round(carried)} lb of equipment and ${Math.round(standing)} lb stands in the bay, so it isn't known that the pump's weight is in these loads.`);
  }
  const pump = bay.ctx.model.find(bay.pump.id);
  const names = [bay.pump.id, ...(pump?.kind === "part" ? [pump.mark] : [])];
  gaps.push(...(path.problems ?? []).filter((problem) => names.some((name) => problem.startsWith(`${name} `))).map((problem) => `${problem}.`));
  const beam = path.beams?.find((b) => b.label === "B-2" && bay.ids.includes(b.id));
  // An uncounted load reads as zero, so check that it was counted before giving a number.
  if (beam?.loadCounted) numbers["B-2 moment kip-ft"] = Math.round(beam.maxMoment / 135.58) / 10;
  else gaps.push("No load was counted on B-2.");
  if (beam?.deflectionInputStatus === "Modeled" && beam.maxDeflection !== undefined) numbers["B-2 deflection in."] = Math.round(beam.maxDeflection / 0.0000254) / 1000;
  else gaps.push(`B-2's deflection is not complete${beam ? ` (${beam.deflectionInputStatus})` : ""}.`);
  if (gaps.length > 0) return { question, status: "not known", says: gaps.join(" "), call };
  return {
    question, status: "reading", says: "These loads include the pump's weight. They are loads, not a pass.", numbers,
    call, limits: "Gravity loads at service level. The two panels have no weight here. Vibration, anchors and earthquake are left out.",
  };
}

const notKnown = (question: string, says: string) => (): Answer => ({ question, status: "not known", says });

/** Every answer, by the discipline that owns it. Add yours here. */
const ANSWERS: Readonly<Record<string, (bay: Bay) => Answer>> = {
  "Pump access": pumpAccess,
  "Door approach": doorApproach,
  Replacement: replacement,
  "Power: breaker": breaker,
  "Power: motor circuit": motorCircuit,
  Structure: structure,
  Loop: notKnown("Does the pump suit the loop?", "No read here compares the pump with the drawn loop yet."),
  Energy: notKnown("What does the pump cost to run?", "The quick yearly estimate takes pump energy as a fixed share of heating and cooling, so a swap can't show up. This bay has no full energy model."),
  Commissioning: notKnown("Has this pump been tested?", "The bay holds no start-up test for either pump."),
  "Fire protection": notKnown("Does the pump block a sprinkler?", "The bay has no sprinklers."),
  Lifting: notKnown("Can the floor and a hoist take the move?", "No call here reads the placed pump for lifting or for floor strength along the way out."),
};

type Answers = Readonly<Record<string, Answer>>;
const readAll = (bay: Bay): Answers => Object.fromEntries(Object.entries(ANSWERS).map(([name, read]) => [name, read(bay)]));

// --- The picture -------------------------------------------------------------------------------------

/**
 * A 3D view from the south-west with the two near walls hidden, and three answers written where they apply.
 * The headings and colors follow the answers. Under them, weight, power, amps and the breaker are read from the
 * model. Sizes come from the made-up pump cards, and the seal's room is worked out here.
 */
function drawBay(bay: Bay, name: "A" | "B", answers: Answers): string {
  const { ctx } = bay;
  const pump = name === "A" ? PUMP_A : PUMP_B;
  const middle = { ...at(X / 2, Y / 2), z: ft(16) };
  const view = documents.view3d(ctx, {
    name: "Service bay", id: "service-bay-view", projection: "orthographic", showCropBox: false,
    eye: { ...at(X / 2 - 9000, Y / 2 - 9000), z: ft(51) }, target: middle,
    cropBox: { min: { ...at(-2200, -2200), z: ft(11.4) }, max: { ...at(X + 2200, Y + 2200), z: ft(22) } },
  });
  documents.setView(ctx, view, { visualStyle: "shaded_edges", scale: 24, hideElements: bay.nearWalls });
  // A locked view keeps its camera, so it takes notes whose arrows follow the model.
  documents.setView(ctx, view, { locked: true });

  /** A note: where its arrow points, then its top left corner on paper from the middle of the room, and its width, in mm. */
  const write = (to: { x: number; y: number; z: number }, place: { right: number; up: number; width: number }, title: string, detail: string, color: string) => {
    const tip = { ...at(to.x, to.y), z: mm(12 * 304.8 + to.z) };
    drafting.note(ctx, {
      view, width: mm(place.width), at: documents.pointIn3dView(ctx, view, middle, { right: mm(place.right), up: mm(place.up) }), leaders: [{ to: tip }],
      paragraphs: [{ runs: [{ text: title, bold: true, size: 8, color }] }, { runs: [{ text: detail, size: 5.5, color: "#202020" }] }],
    });
  };
  const tell = (answer: Answer | undefined, clear: string, finding: string) =>
    answer?.status === "clear" ? [clear, "#1b7a3d"] as const : answer?.status === "finding" ? [finding, "#b3261e"] as const : ["Not known", "#5f6368"] as const;

  const [door, doorColor] = tell(answers.Replacement, "Fits the door", pump.width > DOOR_WIDTH ? "Won't fit the door" : "The way out is blocked");
  write({ x: 3000, y: 100, z: 1900 }, { right: 83, up: -112, width: 136 }, door, `${pump.width} mm wide, door is ${DOOR_WIDTH}`, doorColor);
  const gap = Y - 200 - PUMP_AT.y - pump.length / 2;
  const [seal, sealColor] = tell(answers["Pump access"], "Room to service it", pump.sealAccess > gap ? "No room to service it" : "Check the service space");
  write({ x: PUMP_AT.x, y: PUMP_AT.y + pump.length / 2 + gap / 2, z: 500 }, { right: -205, up: 152, width: 152 }, seal, `Seal needs ${pump.sealAccess} mm, has ${gap}`, sealColor);
  const needs = pumpValue(bay, "mca");
  const has = breakerAmps(bay);
  const [power, powerColor] = tell(answers["Power: breaker"], "Breaker big enough", has !== undefined && needs > has ? "Breaker too small" : "Check the breaker");
  write({ x: 5500, y: 1500, z: 1500 }, { right: 100, up: 150, width: 140 }, power, `Needs ${needs} A, breaker is ${has === undefined ? "not known" : `${has} A`}`, powerColor);
  write({ x: PUMP_AT.x - pump.width / 2, y: PUMP_AT.y, z: 500 }, { right: -205, up: -108, width: 120 }, `Pump ${name}`, `${pumpValue(bay, "weight")} lb, ${pumpValue(bay, "motor_hp")} hp. Sizes from made-up pump cards, not measured.`, "#202020");
  return view;
}

// --- The run -----------------------------------------------------------------------------------------

export default defineScript({
  kind: "layout",
  // The checks read the whole model.
  reads: { all: true, calc: ["nec.motor_circuit"] },
  parameters: {
    pump: {
      type: "choice", label: "Pump to leave in the bay",
      choices: [{ value: "A", label: "Pump A: fits the room" }, { value: "B", label: "Pump B: too big on purpose" }],
      default: "B",
    },
  },
  run(ctx, values) {
    const bay = buildBay(ctx);
    const before = readAll(bay);
    const wholeBay = [...clashes(bay, bay.ids).findings.map((f) => `${f.severity}: ${f.message}`), ...electricalFindings(bay, bay.ids).items.map((i) => `${i.severity}: ${i.says}`)];

    const refused = refusedSwap(bay, TYPES.moved);
    const pipes = JSON.stringify(ctx.model.ofKind("run_segment"));
    swap(bay, TYPES.B);
    const pipesStayed = pipes === JSON.stringify(ctx.model.ofKind("run_segment"));
    const after = readAll(bay);

    swap(bay, TYPES.A);
    const back = readAll(bay);
    const changed = Object.keys(before).filter((name) => JSON.stringify(before[name]) !== JSON.stringify(back[name]));

    const chosen = values.pump === "A" ? "A" : "B";
    if (chosen === "B") swap(bay, TYPES.B);
    drawBay(bay, chosen, chosen === "B" ? after : before);

    ctx.report("With pump A", before);
    ctx.report("With pump B", after);
    ctx.report("The swap", { pipesStayed, movedConnections: refused, notBackAfterPumpA: changed });
    ctx.report("The whole bay with pump A", wholeBay);
    ctx.report("Made-up pump cards", { "Pump A": PUMP_A, "Pump B": PUMP_B });
    ctx.note({ publicNote: "A made-up service bay whose pump is swapped in one edit. Access, replacement, power and structure each read their own answer again." });
    ctx.label(`Service bay with pump ${chosen}`);
  },
});
