// SPDX-License-Identifier: Apache-2.0
import { builtinPartTypes, insertPartOnRun, len3, lengthText, paramValue, ROD_LENGTH_PARAM, segmentAxis, sizeLabel, sub3, supportAnchorPoints, supportRods, drawnWidth, unitSystemOf, type ModelState, type Command, type PartInstance, type PartTypeDefinition, type RunSegment } from "@permitzip/bim-kernel";
import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { CLEAR_REACH_MM, CLEAR_STEP_MM, metBy, obstaclesIn, rodBoxes, stationsNear, sweptBox, withHanger } from "./hanger-clearance";
import type { PlacedPart } from "./kit-building";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { partTypeRef } from "./part-type-ref";
import { onCompleteWorking, onWorking } from "./working";

/** Parts that go on a run already drawn: hangers with their rods, and conduit boxes. */

/** Where along a straight run, from either end. Leave out both for its middle. */
export interface RunStation {
  readonly at?: Measure;
  readonly fromEnd?: Measure;
}

export interface PlaceHangerSpec extends RunStation {
  /** The straight run it carries. */
  readonly segment: string;
  /**
   * A hanger type: one from the library, or your own with a length instance parameter named `rod_length`. Absent: the
   * library clevis that fits a pipe this size, or for conduit the smallest library strut whose rods stand clear of it.
   * A duct's is named.
   */
  readonly type?: string;
  /** How long its rods are, or `"to_structure"`: up to the slab, deck or beam above (needs `reads: { all: true }`). */
  readonly rods: Measure | "to_structure";
  /**
   * Keep every rod out of joists, beams, columns, walls and services (needs `reads: { all: true }`). A spot in the way
   * is moved along the run to the nearest clear one, never farther than `within` (0 to 10 ft; 0 moves nothing).
   * With none, it is refused and nothing is placed. `gap` is the room to leave round each rod: none by default.
   */
  readonly clear?: { readonly within: Measure; readonly gap?: Measure };
  /**
   * With `"to_structure"`, a rod that ends on a joist or beam is put on its centerline: the hanger moves along the run to
   * get it there. True leaves it wherever on the member it falls.
   */
  readonly offCenter?: boolean;
  readonly mark?: string;
  readonly id?: string;
}

/** What `clear` did. */
export interface HangerClearance {
  readonly requestedAtMm: number;
  readonly atMm: number;
  /** Along the run from its start: 0 when the spot asked for was clear. */
  readonly movedMm: number;
  /** What a rod went through at the spot asked for. */
  readonly met: readonly string[];
  /** What stands near and can't be measured, so it isn't known to be clear. */
  readonly notMeasured: readonly string[];
}

export interface PlacedHanger {
  readonly id: string;
  readonly typeId: string;
  readonly rodLengthMm: number;
  /** Only when `clear` was asked for. */
  readonly clearance?: HangerClearance;
  /** Only when the hanger moved to put its rods on a joist's or beam's centerline. */
  readonly centered?: { readonly requestedAtMm: number; readonly atMm: number; readonly movedMm: number };
}

export interface SetRodLengthSpec {
  /** Placed hangers, by id. */
  readonly hangers: string | readonly string[];
  readonly rods: Measure | "to_structure";
}

export interface PlaceConduitBoxSpec extends RunStation {
  /** The straight conduit it goes on: the run ends at one hub and carries on from the opposite one. */
  readonly segment: string;
  /** Absent: a junction box up to 1 in. conduit, a pull box above. */
  readonly kind?: "pull" | "junction";
  /** A box type of your own instead of the library's. */
  readonly type?: string;
  readonly mark?: string;
  readonly id?: string;
}

export interface PlacedConduitBox {
  readonly id: string;
  readonly typeId: string;
  /** The conduit before the box, and the piece that carries on after it. */
  readonly before: string;
  readonly after: string;
  /** A hub by its letter (`"c"`), to start another run at. */
  connector(hub: string): ReturnType<PlacedPart["connector"]>;
}

const HANGER_KEYS = knownOptionKeys<PlaceHangerSpec>({ offCenter: true, segment: true, at: true, fromEnd: true, type: true, rods: true, clear: true, mark: true, id: true });
const CLEAR_KEYS = knownOptionKeys<NonNullable<PlaceHangerSpec["clear"]>>({ within: true, gap: true });
const ROD_KEYS = knownOptionKeys<SetRodLengthSpec>({ hangers: true, rods: true });
const BOX_KEYS = knownOptionKeys<PlaceConduitBoxSpec>({ segment: true, at: true, fromEnd: true, kind: true, type: true, mark: true, id: true });
const ROD_LENGTH = ROD_LENGTH_PARAM;
const ROD_BASE = "rod_base";

function straightRun(model: ModelState, id: string, what: string): RunSegment {
  const seg = model.elements[id];
  if (seg?.kind !== "run_segment") throw new ScriptRunError(`${what}: "${id}" is not a straight run in the model.`);
  return seg;
}

function stationOf(model: ModelState, seg: RunSegment, spec: RunStation, what: string): number {
  if (spec.at !== undefined && spec.fromEnd !== undefined) throw new ScriptRunError(`${what} takes \`at\` or \`fromEnd\`, not both.`);
  const total = len3(sub3(seg.end, seg.start));
  const at = spec.at !== undefined ? measureIn(spec.at, "mm") : spec.fromEnd !== undefined ? total - measureIn(spec.fromEnd, "mm") : total / 2;
  if (!(at > 0 && at < total)) throw new ScriptRunError(`${what}: that point isn't on ${seg.id}, which is ${lengthText(total, unitSystemOf(model))} long.`);
  return at;
}

const numberOf = (definition: PartTypeDefinition, name: string, own: PartInstance["values"] = {}): number | null => {
  const v = paramValue(definition, own, name);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

/** The rod length's own limits on this type, or why the type takes none. */
function rodParam(definition: PartTypeDefinition, what: string) {
  const param = definition.instanceParams.find((p) => p.name === ROD_LENGTH);
  if (param && (param.kind === "length" || param.kind === "number")) return param;
  const name = `${definition.familyName} ${definition.typeName}`;
  const has = param ? `Its ${ROD_LENGTH} is a ${param.kind}, not a length.`
    : definition.typeParams.some((p) => p.name === ROD_LENGTH) ? `Its ${ROD_LENGTH} is the same for the whole type, and each hanger needs its own.`
    : (() => { const own = definition.instanceParams.filter((p) => p.kind === "length").map((p) => p.name); return own.length ? `Its own length parameters are ${own.join(", ")}: name the one its rods follow ${ROD_LENGTH}.` : ""; })();
  throw new ScriptRunError(`${what}: ${name} has no adjustable rods (an instance parameter named ${ROD_LENGTH}). ${has ? `${has} ` : ""}Use a library hanger (builtin:hanger-…), or draw the type's rods upright with part.instanceParam("${ROD_LENGTH}", { label: "Rod length", kind: "length", default: units.ft(2) }) and { param: "${ROD_LENGTH}" } as their height.`);
}

/** Where the rods start above the hanger's insertion point: as drawn, or the type's `rod_base` when no rod can be told apart. */
function rodBase(model: ModelState, definition: PartTypeDefinition, values: PartInstance["values"], what: string): number {
  const bottoms = supportRods(definition, values).map((r) => r.bottom);
  if (bottoms.length === 0) return numberOf(definition, ROD_BASE, values) ?? 0;
  const low = Math.min(...bottoms), high = Math.max(...bottoms);
  if (high - low > 2) throw new ScriptRunError(`${what}: the rods of ${definition.familyName} ${definition.typeName} start at different heights (${lengthText(low, unitSystemOf(model))} and ${lengthText(high, unitSystemOf(model))}), so one length can't end them all at the structure. Give the rods a length instead.`);
  return low;
}

/** How far from the run's centreline each rod starts, to the rod's near side. Null for one that starts above the run. */
const rodGaps = (definition: PartTypeDefinition, depthMm: number): readonly number[] =>
  supportRods(definition, {}).filter((r) => r.bottom < depthMm - 0.5).map((r) => Math.abs(r.x) - r.radius);

function checkRod(model: ModelState, definition: PartTypeDefinition, lengthMm: number, what: string): number {
  const { min, max } = rodParam(definition, what);
  const text = (mm: number) => lengthText(mm, unitSystemOf(model));
  if (!(lengthMm > 0)) throw new ScriptRunError(`${what}: a rod's length must be more than zero.`);
  if (typeof min === "number" && lengthMm < min) throw new ScriptRunError(`${what}: ${text(lengthMm)} is shorter than the ${text(min)} this hanger's rods can be.`);
  if (typeof max === "number" && lengthMm > max) throw new ScriptRunError(`${what}: ${text(lengthMm)} is longer than the ${text(max)} this hanger's rods can be. Hang it from something nearer.`);
  return lengthMm;
}

/** The rod length that ends at the structure above. Every rod of a hanger shares one length, so its holes must be level. */
function lengthToStructure(model: ModelState, part: PartInstance, definition: PartTypeDefinition, what: string): number {
  const name = part.mark || part.id;
  const set = supportAnchorPoints(model, { supportIds: [part.id] });
  const missing = set.unhosted[0]?.reason ?? set.skipped[0]?.reason;
  const first = set.points[0];
  if (missing || !first) throw new ScriptRunError(`${what}: ${name} has nothing to hang from. ${missing ?? "No slab, deck or beam is above it."} Give the rods a length instead.`);
  const into = set.points.find((p) => p.openingDistanceMm === 0);
  if (into) throw new ScriptRunError(`${what}: a rod of ${name} meets an opening in ${into.hostSlabId}. Move the hanger, or give the rods a length.`);
  if (set.points.some((p) => Math.abs(p.dropMm - first.dropMm) > 2)) throw new ScriptRunError(`${what}: the rods of ${name} would need different lengths (${set.points.map((p) => lengthText(p.dropMm, unitSystemOf(model))).join(" and ")} to the structure). Move it clear of the beam or step, or give one length.`);
  const length = first.dropMm - rodBase(model, definition, part.values, what);
  // A type of your own may draw rods that also grow downward, or only partly follow the length.
  const tops = supportRods(definition, { ...part.values, [ROD_LENGTH]: length }).map((r) => r.top);
  if (tops.some((top) => Math.abs(top - first.dropMm) > 2)) throw new ScriptRunError(`${what}: the rods of ${name} don't end where the structure is when their length changes. Draw them up from a fixed bottom, with ${ROD_LENGTH} as their height.`);
  return length;
}

export function setRodLength(ctx: ScriptContext, spec: SetRodLengthSpec): readonly { readonly id: string; readonly rodLengthMm: number }[] {
  const what = "routes.setRodLength";
  assertKnownOptions(spec, ROD_KEYS, what);
  const ids = typeof spec.hangers === "string" ? [spec.hangers] : [...spec.hangers];
  if (ids.length === 0) throw new ScriptRunError(`${what} needs at least one hanger.`);
  const { rods } = spec;
  const work = (model: ModelState) => ids.map((id) => {
    const part = model.elements[id];
    if (part?.kind !== "part") throw new ScriptRunError(`${what}: "${id}" is not a placed part in the model.`);
    const type = model.elements[part.typeId];
    if (type?.kind !== "part_type") throw new ScriptRunError(`${what}: ${part.mark || id}'s type isn't in the model.`);
    rodParam(type.definition, what);
    const length = rods === "to_structure" ? lengthToStructure(model, part, type.definition, what) : measureIn(rods, "mm");
    return { id, rodLengthMm: checkRod(model, type.definition, length, what) };
  });
  const lengths = rods === "to_structure" ? onCompleteWorking(ctx, what, work) : onWorking(ctx, what, work);
  for (const { id, rodLengthMm } of lengths) ctx.edit({ type: "set_parameters", id, scope: "instance", values: { [ROD_LENGTH]: rodLengthMm } });
  return lengths;
}

/** The smallest library strut the conduit lies on with every rod clear of it: the one-rod strut, then the trapezes. */
function strutFor(seg: RunSegment, what: string): string {
  const od = drawnWidth(seg.size);
  const fits = builtinPartTypes()
    .filter((t) => t.id === "builtin:hanger-strut-single@1" || t.id.startsWith("builtin:hanger-trapeze-"))
    .map((t) => ({ id: t.id, width: numberOf(t.definition, "width") ?? 0, clear: Math.min(...rodGaps(t.definition, od)) }))
    .filter((t) => t.width >= od && t.clear > od / 2)
    .sort((a, b) => a.width - b.width)[0];
  if (!fits) throw new ScriptRunError(`${what}: no library strut takes a ${sizeLabel(seg.size)} conduit between its rods. Name a \`type\` of your own.`);
  return fits.id;
}

/** The library hanger for a run whose `type` isn't named: a clevis for pipe, a strut for conduit. */
function hangerFor(seg: RunSegment, what: string): string {
  if (seg.domain === "conduit") return strutFor(seg, what);
  const od = drawnWidth(seg.size);
  if (seg.domain !== "pipe") throw new ScriptRunError(`${what}: name a \`type\` for a ${seg.domain} run. Only pipe and conduit have a hanger picked for them; builtin:hanger-trapeze-24@1 carries any run.`);
  const fits = builtinPartTypes()
    .filter((t) => t.id.startsWith("builtin:hanger-clevis-"))
    .map((t) => ({ id: t.id, od: numberOf(t.definition, "pipe_od") ?? 0 }))
    .filter((t) => t.od >= od - 1)
    .sort((a, b) => a.od - b.od)[0];
  if (!fits) throw new ScriptRunError(`${what}: no library clevis takes a ${sizeLabel(seg.size)} pipe. Name a trapeze \`type\`, such as builtin:hanger-trapeze-24@1.`);
  return fits.id;
}

/** A hanger type of someone's own: it carries no service, and its rods stand beside the run it lies under. */
function checkOwnStrut(model: ModelState, seg: RunSegment, definition: PartTypeDefinition, clevis: boolean, what: string): void {
  const name = `${definition.familyName} ${definition.typeName}`;
  const text = (mm: number) => lengthText(mm, unitSystemOf(model));
  if (definition.connectors.length > 0) throw new ScriptRunError(`${what}: ${name} has service connectors (${definition.connectors.map((c) => c.id).join(", ")}), and a hanger only carries the run. Leave them off the type.`);
  if (clevis) return;
  const outside = drawnWidth(seg.size);
  const near = rodGaps(definition, outsideDepth(seg)).filter((gap) => gap < outside / 2);
  if (near.length > 0) throw new ScriptRunError(`${what}: ${near.length === 1 ? "a rod" : `${near.length} rods`} of ${name} would pass through ${seg.id}, which is ${text(outside)} across. Draw the strut along x, centred on the run, with every rod more than ${text(outside / 2)} from its middle.`);
}

interface HangerPlan {
  readonly seg: RunSegment;
  readonly definition: PartTypeDefinition;
  readonly partId: string;
  readonly requestedMm: number;
  /** The rods' length, or null to reach the structure above. */
  readonly length: number | null;
  readonly toStructure: boolean;
  readonly at: (atMm: number, rodLengthMm: number | null) => Command;
}

/** A rod this far off a member's centerline is on it: rounding. */
const CENTERED_MM = 2;
/** The farthest a hanger moves by itself to get onto a centerline: about a flange, crossed at a slant. */
const CENTERING_REACH_MM = 305;

/** How far along the run the hanger must move to put every rod that ends on a joist or beam on its centerline, or why none does. */
function offCenterBy(model: ModelState, part: PartInstance, along: { readonly x: number; readonly y: number }): { readonly shiftMm: number } | { readonly why: string } {
  let shift: number | undefined;
  for (const point of supportAnchorPoints(model, { supportIds: [part.id] }).points) {
    const beam = point.beamId === null ? undefined : model.elements[point.beamId];
    if (beam?.kind !== "beam") continue;
    const line = beam.placement?.kind === "line" ? beam.placement : beam;
    const run = { x: line.end.x - line.start.x, y: line.end.y - line.start.y }, length = Math.hypot(run.x, run.y);
    const across = { x: -run.y / length, y: run.x / length };
    const off = (point.at.x - line.start.x) * across.x + (point.at.y - line.start.y) * across.y;
    const rate = (along.x * across.x + along.y * across.y) / Math.hypot(along.x, along.y);
    let need = 0;
    if (Math.abs(off) > CENTERED_MM) {
      if (Math.abs(rate) < 0.05) return { why: `the run goes alongside ${beam.id}, so moving the hanger can't bring its rod onto the centerline` };
      need = -off / rate;
    }
    if (shift !== undefined && Math.abs(need - shift) > CENTERED_MM) return { why: "no one point along the run puts every rod on a centerline" };
    shift ??= need;
  }
  return { shiftMm: shift !== undefined && Math.abs(shift) > CENTERED_MM ? shift : 0 };
}

/** The station, moved if need be so the rods sit on the centerlines of what they hang from, and the rods' length there. */
function toStructureAt(model: ModelState, plan: HangerPlan, offCenter: boolean, what: string): { readonly atMm: number; readonly rodLengthMm: number } {
  const { seg, definition, partId, requestedMm } = plan;
  const place = (atMm: number) => {
    const trial = withHanger(model, plan.at(atMm, null), partId);
    if ("refused" in trial) throw new ScriptRunError(`${what}: ${trial.refused}`);
    return trial;
  };
  let atMm = requestedMm, trial = place(atMm);
  if (!offCenter) {
    const found = offCenterBy(trial.model, trial.part, segmentAxis(seg));
    const keep = "Give offCenter: true to hang it there anyway. Nothing was placed.";
    if ("why" in found) throw new ScriptRunError(`${what}: ${found.why}. ${keep}`);
    if (found.shiftMm !== 0) {
      atMm += found.shiftMm;
      if (Math.abs(found.shiftMm) > CENTERING_REACH_MM || !(atMm > 0 && atMm < len3(sub3(seg.end, seg.start)))) throw new ScriptRunError(`${what}: the nearest centerline is ${lengthText(Math.abs(found.shiftMm), unitSystemOf(model))} along the run, too far to move it there by itself. ${keep}`);
      trial = place(atMm);
    }
  }
  return { atMm, rodLengthMm: checkRod(model, definition, lengthToStructure(trial.model, trial.part, definition, what), what) };
}

/** The nearest point to the one asked for where every rod is clear and reaches what it hangs from. Reads only. */
function clearSpot(model: ModelState, plan: HangerPlan, clear: NonNullable<PlaceHangerSpec["clear"]>, offCenter: boolean, what: string): { readonly command: Command; readonly rodLengthMm: number; readonly clearance: HangerClearance } {
  const { seg, definition, partId, requestedMm } = plan;
  const text = (mm: number) => lengthText(mm, unitSystemOf(model));
  const reachMm = measureIn(clear.within, "mm"), gapMm = clear.gap === undefined ? 0 : measureIn(clear.gap, "mm");
  if (!(reachMm >= 0 && reachMm <= CLEAR_REACH_MM + 1e-6)) throw new ScriptRunError(`${what}: clear.within is from 0 to ${text(CLEAR_REACH_MM)}.`);
  if (!(gapMm >= 0 && gapMm <= CLEAR_REACH_MM)) throw new ScriptRunError(`${what}: clear.gap must be zero or more.`);
  if (supportRods(definition, {}).length === 0) throw new ScriptRunError(`${what}: the rods of ${definition.familyName} ${definition.typeName} can't be told from its shape, so they can't be kept clear of anything. Draw them as upright cylinders as long as ${ROD_LENGTH}.`);
  const max = rodParam(definition, what).max;
  let obstacles: ReturnType<typeof obstaclesIn> | undefined;
  let met: readonly string[] = [], why = "";
  const stations = stationsNear(requestedMm, reachMm, len3(sub3(seg.end, seg.start)));
  const total = len3(sub3(seg.end, seg.start));
  for (const station of stations) {
    let atMm = station;
    let trial = withHanger(model, plan.at(atMm, plan.length), partId);
    if ("refused" in trial) throw new ScriptRunError(`${what}: ${trial.refused}`);
    let lengthMm = plan.length, blocked: readonly string[] = [], problem = "";
    if (lengthMm === null && !offCenter) {
      const found = offCenterBy(trial.model, trial.part, segmentAxis(seg));
      if ("why" in found) problem = found.why;
      else if (found.shiftMm !== 0) {
        atMm += found.shiftMm;
        if (Math.abs(atMm - requestedMm) > reachMm + 1e-6 || !(atMm > 0 && atMm < total)) problem = "a rod would sit off a joist's or beam's centerline";
        else {
          trial = withHanger(model, plan.at(atMm, null), partId);
          if ("refused" in trial) throw new ScriptRunError(`${what}: ${trial.refused}`);
        }
      }
    }
    if (lengthMm === null && !problem) {
      try {
        lengthMm = checkRod(model, definition, lengthToStructure(trial.model, trial.part, definition, what), what);
      } catch (error) {
        if (!(error instanceof ScriptRunError)) throw error;
        problem = error.message;
      }
    }
    if (lengthMm !== null) {
      const boxes = (gap: number) => rodBoxes(definition, { ...trial.part.values, [ROD_LENGTH]: lengthMm }, trial.base, trial.part.rotationDeg, gap);
      obstacles ??= obstaclesIn(model, sweptBox(boxes(gapMm), 2 * reachMm, max ?? 12_000), seg.id);
      blocked = metBy(boxes(gapMm), obstacles);
      if (blocked.length === 0) {
        return { command: plan.at(atMm, lengthMm), rodLengthMm: lengthMm, clearance: { requestedAtMm: requestedMm, atMm, movedMm: atMm - requestedMm, met, notMeasured: obstacles.unread } };
      }
    }
    if (station === requestedMm) { met = blocked; why = problem || `a rod would go through ${blocked.join(" and ")}`; }
  }
  const looked = reachMm < CLEAR_STEP_MM ? "clear.within lets it move no farther" : `no point within ${text(reachMm)} along ${seg.id} is clear`;
  throw new ScriptRunError(`${what}: at ${text(requestedMm)} ${why.startsWith(what) ? why.slice(what.length + 2) : why}, and ${looked}. Allow a longer clear.within, or use another hanger or a point of your own. Nothing was placed.`);
}

export function placeHanger(ctx: ScriptContext, spec: PlaceHangerSpec): PlacedHanger {
  const what = "routes.placeHanger";
  assertKnownOptions(spec, HANGER_KEYS, what);
  const typeId = spec.type ?? onWorking(ctx, what, (model) => hangerFor(straightRun(model, spec.segment, what), what));
  const typeRef = partTypeRef(ctx, typeId, what);
  const partId = spec.id ?? ctx.id("hanger");
  const { rods, clear } = spec;
  if (clear) assertKnownOptions(clear, CLEAR_KEYS, `${what} clear`);
  const plan = (model: ModelState) => {
    const seg = straightRun(model, spec.segment, what);
    const requestedMm = stationOf(model, seg, spec, what);
    const pinned = model.elements[typeId];
    const definition = pinned?.kind === "part_type" ? pinned.definition : typeRef.partType;
    if (!definition) throw new ScriptRunError(`${what}: part type "${typeId}" isn't in the model.`);
    const u = segmentAxis(seg);
    if (Math.abs(u.z) > 0.1) throw new ScriptRunError(`${what}: ${seg.id} is too steep for a hanger. A riser takes a clamp at its floor.`);
    const outside = drawnWidth(seg.size);
    const clevis = numberOf(definition, "pipe_od");
    const strut = numberOf(definition, "width");
    const text = (mm: number) => lengthText(mm, unitSystemOf(model));
    if (clevis !== null && outside > clevis + 1) throw new ScriptRunError(`${what}: ${definition.typeName} is too small for ${seg.id}, which is ${text(outside)} across.`);
    if (clevis === null && strut !== null && outside > strut) throw new ScriptRunError(`${what}: a ${text(strut)} strut is too short for ${seg.id}, which is ${text(outside)} across.`);
    const length = rods === "to_structure" ? null : checkRod(model, definition, measureIn(rods, "mm"), what);
    rodParam(definition, what);
    if (definition.source.kind !== "builtin") checkOwnStrut(model, seg, definition, clevis !== null, what);
    // A clevis's strap lies along the pipe; a strut lies across it and carries the underside.
    const along = (Math.atan2(u.y, u.x) * 180) / Math.PI;
    /** The hanger at one point along the run, with rods this long. */
    const at = (atMm: number, rodLengthMm: number | null): Command => ({
      type: "place_part", partId, ...typeRef, levelId: seg.levelId,
      position: { x: seg.start.x + u.x * atMm, y: seg.start.y + u.y * atMm },
      offsetMm: seg.start.z + u.z * atMm - (clevis === null ? outsideDepth(seg) / 2 : 0),
      rotationDeg: clevis === null ? along + 90 : along,
      ...(seg.partition?.zone ? { zone: seg.partition.zone } : {}),
      ...(spec.mark ? { mark: spec.mark } : {}),
      ...(rodLengthMm !== null ? { values: { [ROD_LENGTH]: rodLengthMm } } : {}),
    });
    return { seg, definition, requestedMm, length, at };
  };
  if (clear) {
    const found = onCompleteWorking(ctx, `${what} with clear`, (model) => clearSpot(model, { ...plan(model), partId, toStructure: rods === "to_structure" }, clear, spec.offCenter === true, what));
    ctx.edit(found.command);
    ctx.edit({ type: "set_run_support", partId, segmentId: spec.segment });
    return { id: partId, typeId, rodLengthMm: found.rodLengthMm, clearance: found.clearance };
  }
  if (rods === "to_structure") {
    // Worked out before anything is edited, so a refusal leaves no hanger behind.
    const found = onCompleteWorking(ctx, what, (model) => {
      const p = { ...plan(model), partId, toStructure: true };
      const spot = toStructureAt(model, p, spec.offCenter === true, what);
      return { command: p.at(spot.atMm, spot.rodLengthMm), requestedAtMm: p.requestedMm, ...spot };
    });
    ctx.edit(found.command);
    ctx.edit({ type: "set_run_support", partId, segmentId: spec.segment });
    const { requestedAtMm, atMm, rodLengthMm } = found;
    return { id: partId, typeId, rodLengthMm, ...(atMm !== requestedAtMm ? { centered: { requestedAtMm, atMm, movedMm: atMm - requestedAtMm } } : {}) };
  }
  const place = onWorking(ctx, what, (model) => { const p = plan(model); return { command: p.at(p.requestedMm, p.length), length: p.length ?? 0 }; });
  ctx.edit(place.command);
  ctx.edit({ type: "set_run_support", partId, segmentId: spec.segment });
  return { id: partId, typeId, rodLengthMm: place.length };
}

const outsideDepth = (seg: RunSegment): number => seg.size.shape === "rect" || seg.size.shape === "oval" ? seg.size.height : drawnWidth(seg.size);

export function placeConduitBox(ctx: ScriptContext, spec: PlaceConduitBoxSpec): PlacedConduitBox {
  const what = "electrical.placeConduitBox";
  assertKnownOptions(spec, BOX_KEYS, what);
  const prefix = spec.id ?? ctx.id("box");
  const { typeId, commands } = onWorking(ctx, what, (model) => {
    const seg = straightRun(model, spec.segment, what);
    const { size } = seg;
    if (size.shape !== "conduit") throw new ScriptRunError(`${what}: ${seg.id} is not a conduit. Its boxes go on conduit only.`);
    const kind = spec.kind ?? (size.tradeSizeMm > 26 ? "pull" : "junction");
    const chosen = spec.type ?? builtinPartTypes().find((t) => t.id.startsWith(`builtin:conduit-${kind}-box-`) && Math.abs((numberOf(t.definition, "conduit_size") ?? 0) - size.tradeSizeMm) < 0.5)?.id;
    if (!chosen) throw new ScriptRunError(`${what}: the library has no ${kind} box with ${sizeLabel(size)} hubs. Use the other \`kind\`, or name your own \`type\`.`);
    const { partType } = partTypeRef(ctx, chosen, what);
    const plan = insertPartOnRun(model, {
      runId: seg.id, atMm: stationOf(model, seg, spec, what), partDefinitionId: chosen, idPrefix: prefix,
      ...(partType ? { partType } : {}), ...(spec.mark ? { mark: spec.mark } : {}),
    });
    if ("refused" in plan) throw new ScriptRunError(`${what}: ${plan.refused}.`);
    return { typeId: chosen, commands: plan };
  });
  for (const command of commands) ctx.editSteps(command);
  const id = `${prefix}-part`;
  return { id, typeId, before: spec.segment, after: `${prefix}-cut-s1`, connector: (connectorId) => ({ kind: "part", partId: id, connectorId }) };
}
