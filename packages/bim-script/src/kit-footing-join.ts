import { FOOTING_JOINED_KEY, FOOTING_OUTLINE_KEY, outlineText, polygonArea, readFootingOutline, statedFootingThicknessMm, toLocal, toWorld, unionPolygons, type OutlineRead } from "@permitzip/bim-pack-structural";
import type { BimElement, Command } from "@permitzip/bim-kernel";
import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";

/**
 * building.joinFootings: one explicit, user-authorised modelling operation that merges several footings into one whose
 * footprint is the exact union of theirs. Nothing here runs on its own: no pair of footings is ever merged because they
 * overlap, and a join asserts nothing about structural continuity or a shared foundation design.
 *
 * Refusals (each says what to change): fewer than two footings; one that isn't a footing, has a polygon outline that
 * can't be used, or states no thickness; a top or bottom elevation more than `tolerance` apart; a different thickness;
 * a different class, type or material (unless `onConflict: "keepSurvivor"`, which keeps the survivor's and says what
 * was overridden); footings that don't overlap or share an edge, meet only at a corner, or would enclose a hole;
 * tags or dimensions on a footing that would go away (unless `annotations: "drop"`).
 */
export interface JoinFootingsSpec {
  /** The footings to join, two or more. The first is the survivor unless `survivor` names another of them. */
  readonly footings: readonly string[];
  readonly survivor?: string;
  /** How far apart top and bottom elevations may be and still count as matching. Default 1 mm; at most 50 mm. */
  readonly tolerance?: Measure;
  /** `refuse` (default) stops on a class, type or material difference; `keepSurvivor` keeps the survivor's and reports it. */
  readonly onConflict?: "refuse" | "keepSurvivor";
  /** `refuse` (default) stops when a tag or dimension is on a footing that goes away; `drop` deletes those annotations. */
  readonly annotations?: "refuse" | "drop";
}

export interface JoinFootingsResult {
  readonly id: string;
  readonly absorbed: readonly string[];
  readonly areaMm2: number;
  /** The concrete volume once, mm³: the exact footprint × the common thickness. */
  readonly volumeMm3: number;
  readonly corners: number;
  /** Differences kept or overridden under `onConflict: "keepSurvivor"`. */
  readonly overridden: readonly string[];
  /** Tags and dimensions dropped under `annotations: "drop"`. */
  readonly droppedAnnotations: readonly string[];
}

const MAX_TOLERANCE_MM = 50;
const label = (el: BimElement) => (("values" in el && typeof (el.values as Record<string, unknown> | undefined)?.mark === "string" && (el.values as Record<string, string>).mark) || el.id) as string;

export function joinFootings(ctx: ScriptContext, spec: JoinFootingsSpec): JoinFootingsResult {
  const fail = (m: string): never => {
    throw new ScriptRunError(`building.joinFootings: ${m}`);
  };
  const ids = [...new Set(spec.footings)];
  if (ids.length < 2) fail("name two or more different footings to join.");
  const survivorId = spec.survivor ?? ids[0]!;
  if (!ids.includes(survivorId)) fail(`the survivor ${survivorId} is not one of the footings to join.`);
  const tolMm = spec.tolerance === undefined ? 1 : (spec.tolerance.kind === "length" ? measureIn(spec.tolerance, "mm") : Number.NaN);
  if (!(tolMm >= 0) || !Number.isFinite(tolMm) || tolMm > MAX_TOLERANCE_MM) fail(`the elevation tolerance must be between 0 and ${MAX_TOLERANCE_MM} mm; it is ${Number.isFinite(tolMm) ? `${tolMm} mm` : "not a length"}. Matching elevations means a few millimetres, not a design decision.`);
  const onConflict = spec.onConflict ?? "refuse";
  if (onConflict !== "refuse" && onConflict !== "keepSurvivor") fail('onConflict is "refuse" or "keepSurvivor".');
  if (spec.annotations !== undefined && spec.annotations !== "refuse" && spec.annotations !== "drop") fail('annotations is "refuse" or "drop".');

  type Footing = Extract<BimElement, { kind: "component" }>;
  const footings: Footing[] = ids.map((id) => {
    const el = ctx.model.find(id);
    if (!el) return fail(`${id} isn't in the model.`);
    if (el.kind !== "component" || !(el.category === "footing" || el.classId === "struct.footing_pad" || el.classId === "struct.footing")) return fail(`${id} is not a footing, so it can't be joined.`);
    if (el.classId === "struct.pile_cap") return fail(`${label(el)} is a pile cap. Pile caps stand on piles and are not joined here.`);
    return el;
  });
  const survivor = footings.find((f) => f.id === survivorId)!;

  // Own footprint of each, in the world; a stated outline that can't be used stops the join.
  const world = new Map<string, readonly { x: number; y: number }[]>();
  for (const f of footings) {
    const stated: OutlineRead = readFootingOutline(f.values);
    if (stated.kind === "invalid") fail(`${label(f)}'s outline can't be used (${stated.reason}). Fix it first.`);
    const local = stated.kind === "ok" ? stated.points : [{ x: -f.size.x / 2, y: -f.size.y / 2 }, { x: f.size.x / 2, y: -f.size.y / 2 }, { x: f.size.x / 2, y: f.size.y / 2 }, { x: -f.size.x / 2, y: f.size.y / 2 }];
    world.set(f.id, local.map((p) => toWorld(p, f.position, f.rotationDeg)));
  }

  // Elevations and thickness: top and bottom must match within the stated tolerance. These are never overridable.
  const elements: Record<string, BimElement> = {};
  for (const f of footings) {
    elements[f.id] = f;
    if (f.typeId) {
      const type = ctx.model.find(f.typeId);
      if (type) elements[f.typeId] = type;
    }
  }
  const facts = footings.map((f) => {
    const p = f.placement;
    if (p?.kind !== "point") return fail(`${label(f)} has no point placement on a level, so its elevation is unknown.`);
    const level = ctx.model.find(p.levelId);
    if (level?.kind !== "level") return fail(`${label(f)}'s level ${p.levelId} isn't in the model, so its elevation is unknown. Include levels in the script's reads.`);
    const stated = statedFootingThicknessMm(elements as never, f);
    const thickness = stated ?? (f.classId === "struct.footing_pad" ? 18 * 25.4 : null);
    if (thickness === null) return fail(`${label(f)} states no thickness, so its bottom elevation is unknown. Set struct.footing_thickness_mm on it or its type.`);
    const top = level.elevationMm + p.offsetMm;
    return { f, top, bottom: top - thickness, thickness };
  });
  const ref = facts.find((x) => x.f.id === survivorId)!;
  for (const x of facts) {
    if (Math.abs(x.thickness - ref.thickness) > tolMm) fail(`${label(x.f)} is ${x.thickness.toFixed(1)} mm thick and ${label(ref.f)} is ${ref.thickness.toFixed(1)} mm. Footings of different thickness aren't one slab of concrete: join footings of the same thickness, or change one first.`);
    if (Math.abs(x.top - ref.top) > tolMm) fail(`${label(x.f)}'s top is at ${x.top.toFixed(1)} mm and ${label(ref.f)}'s at ${ref.top.toFixed(1)} mm, more than the ${tolMm} mm tolerance apart. Footings at different elevations aren't joined; a step between them is a different detail.`);
    if (Math.abs(x.bottom - ref.bottom) > tolMm) fail(`${label(x.f)}'s bottom is at ${x.bottom.toFixed(1)} mm and ${label(ref.f)}'s at ${ref.bottom.toFixed(1)} mm, more than the ${tolMm} mm tolerance apart.`);
  }

  // Class, type and material: transparent conflicts.
  const material = (f: Footing) => (typeof f.values?.["material.id"] === "string" ? f.values["material.id"] : null);
  const conflicts: string[] = [];
  for (const f of footings) {
    if (f === survivor) continue;
    if ((f.classId ?? null) !== (survivor.classId ?? null)) conflicts.push(`${label(f)} is class ${f.classId ?? "none"}, ${label(survivor)} is ${survivor.classId ?? "none"}`);
    if ((f.typeId ?? null) !== (survivor.typeId ?? null)) conflicts.push(`${label(f)} has type ${f.typeId ?? "none"}, ${label(survivor)} has ${survivor.typeId ?? "none"}`);
    if (material(f) !== material(survivor)) conflicts.push(`${label(f)} is material ${material(f) ?? "unstated"}, ${label(survivor)} is material ${material(survivor) ?? "unstated"}`);
  }
  if (conflicts.length > 0 && onConflict === "refuse") fail(`the footings differ: ${conflicts.join("; ")}. Make them match, or pass onConflict: "keepSurvivor" to keep ${label(survivor)}'s class, type and material.`);

  // Annotations on a footing that goes away.
  const absorbed = footings.filter((f) => f !== survivor);
  const gone = new Set(absorbed.map((f) => f.id));
  const marked: string[] = [];
  let tagsChecked = true;
  try {
    for (const item of ctx.model.ofKind("drawing_item")) {
      const text = JSON.stringify(item);
      if ([...gone].some((id) => text.includes(`"${id}"`))) marked.push(item.id);
    }
  } catch {
    tagsChecked = false;
  }
  if (!tagsChecked) fail('include "drawing_item" in the script\'s reads.kinds so tags and dimensions on the footings can be checked.');
  if (marked.length > 0 && spec.annotations !== "drop") fail(`${marked.length} tag or dimension${marked.length === 1 ? "" : "s"} (${marked.slice(0, 5).join(", ")}) point at a footing that would go away. Move them to the surviving footing ${label(survivor)} first, or pass annotations: "drop" to delete them.`);

  // The exact union, folding in each footing that meets what is built so far.
  let outline = world.get(survivorId)!;
  const pending = absorbed.map((f) => f.id);
  const used: string[] = [];
  while (pending.length > 0) {
    let progressed = false;
    let lastMessage = "";
    for (const id of [...pending]) {
      const r = unionPolygons(outline, world.get(id)!);
      if (r.ok) {
        outline = r.points;
        pending.splice(pending.indexOf(id), 1);
        used.push(id);
        progressed = true;
      } else if (r.reason === "hole" || r.reason === "invalid" || r.reason === "touch_at_point") {
        return fail(`${label(ctx.model.get(id) as BimElement)}: ${r.message}`);
      } else lastMessage = r.message;
    }
    if (!progressed) return fail(`${pending.map((id) => label(ctx.model.get(id) as BimElement)).join(", ")}: ${lastMessage}`);
  }

  const local = outline.map((p) => toLocal(p, survivor.position, survivor.rotationDeg));
  const text = outlineText(local);
  const area = polygonArea(local);
  const marks = absorbed.map((f) => label(f));
  const prior = typeof survivor.values?.[FOOTING_JOINED_KEY] === "string" ? [survivor.values[FOOTING_JOINED_KEY] as string] : [];
  const joinedText = [...prior, ...marks].join(", ").slice(0, 400);

  const edits: Command[] = [
    { type: "set_element_values", elementIds: [survivor.id], values: { [FOOTING_OUTLINE_KEY]: text, [FOOTING_JOINED_KEY]: joinedText } } as Command,
  ];
  if (marked.length > 0) edits.push({ type: "delete_elements", ids: marked, policy: "disconnect" } as Command);
  edits.push({ type: "delete_elements", ids: [...gone], policy: "disconnect" } as Command);
  for (const e of edits) ctx.edit(e);
  return { id: survivor.id, absorbed: [...gone], areaMm2: area, volumeMm3: area * ref.thickness, corners: local.length, overridden: conflicts, droppedAnnotations: marked };
}
