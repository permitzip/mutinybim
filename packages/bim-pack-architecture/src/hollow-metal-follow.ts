// SPDX-License-Identifier: Apache-2.0
import { canonicalJson, elementsOfKind, fineLengthText, noteContentFingerprint, partToWorld, unitSystemOf, type Command, type ModelState, type PartInstance, type PartTypeDefinition, type PartTypeElement, type UnitSystem, type Vec2, type Wall } from "@permitzip/bim-kernel";
import { MATERIAL_LAYER_SET_KEY } from "@permitzip/bim-kernel/elements";

import { hollowMetalDetail, type HollowMetalDetail } from "./hollow-metal";
import { hollowMetalApartType, hollowMetalOpeningType, readHollowMetal } from "./hollow-metal-part";
import { hollowMetalPieceTypes, hollowMetalTypeIs } from "./hollow-metal-pieces";
import { HOLLOW_METAL_SHEET_DEEPEST, hollowMetalSheetCommands, hollowMetalSheetId, hollowMetalViewIds, type HollowMetalSheetPlace } from "./hollow-metal-sheet";

/**
 * A new thickness for a wall with hollow metal frames in it, as one edit: the wall, each frame and its steel worked
 * again and still centered, and the shop drawing. The drawing is made at the old size and at the new one, and only what
 * differs is changed, so what a person added or moved stays.
 */

type Batch = Extract<Command, { type: "batch_edits" }>;
type Step = Batch["commands"][number];
type Elements = ModelState["elements"];

export interface HollowMetalFrameChange {
  readonly partId: string;
  readonly mark: string;
  readonly before: HollowMetalDetail;
  readonly after: HollowMetalDetail;
}
export type HollowMetalWallChange =
  /** `frames` is empty for a wall with none in it: then only the wall changes. */
  | { readonly ok: true; readonly command: Batch; readonly frames: readonly HollowMetalFrameChange[] }
  /** Why not, in words. Nothing was changed. */
  | { readonly ok: false; readonly problems: readonly string[] };

const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
/** Where the drawing puts it now, or as far from there as a person had moved it. */
const shifted = (now: number, was: number, next: number) => (was === next ? now : Math.abs(now - was) < 0.01 ? next : now + next - was);
const shiftedPoint = (now: Vec2, was: Vec2, next: Vec2): Vec2 => ({ x: shifted(now.x, was.x, next.x), y: shifted(now.y, was.y, next.y) });

/** Why this wall can't be given a thickness of its own, or null. */
function wallProblem(wall: Wall): string | null {
  const { placement } = wall;
  if (wall.typeId !== undefined) return "This wall's thickness comes from its type. Change the type, or take the wall off it first.";
  if (wall.values?.[MATERIAL_LAYER_SET_KEY] !== undefined) return "This wall is made of layers, and they set its thickness. Change the layers instead.";
  if (placement && placement.kind !== "line") return "This wall isn't straight, so a frame in it can't follow.";
  if (placement && placement.lateral !== "center") return "This wall is placed by its face, so it would grow to one side. Place it by its center line first.";
  return null;
}

/** Whether a frame, read at the middle of its throat, stands in this wall and square to it. */
export function standsInWall(wall: Wall, part: PartInstance, wallY: number): boolean {
  if (part.planned || part.mount || part.levelId !== (wall.placement?.kind === "line" ? wall.placement.levelId : wall.partition?.level)) return false;
  const dx = wall.end.x - wall.start.x, dy = wall.end.y - wall.start.y, length = Math.hypot(dx, dy);
  if (!length) return false;
  const off = ({ x, y }: Vec2) => ((x - wall.start.x) * -dy + (y - wall.start.y) * dx) / length;
  const middle = partToWorld(part, { x: 0, y: wallY }), along = ((middle.x - wall.start.x) * dx + (middle.y - wall.start.y) * dy) / length;
  return along >= 0 && along <= length && Math.abs(off(middle)) <= wall.thickness / 2 && Math.abs(off(partToWorld(part, { x: 1000, y: wallY })) - off(middle)) < 1;
}

/** A person's own changes to a type stay: only its sizes and its shape are worked again. */
const reworked = (now: PartTypeDefinition, next: PartTypeDefinition): PartTypeDefinition => ({ ...now, typeValues: { ...now.typeValues, ...next.typeValues }, ...(next.model ? { model: next.model } : {}) });

/** `now` with each line that changes swapped for its new one, and a person's own lines kept. Null when a person rewrote one that has to change. */
function followLines(now: readonly string[], was: readonly string[], next: readonly string[]): readonly string[] | null {
  if (same(now, was)) return next;
  if (was.length !== next.length) return null;
  const out = [...now];
  for (const [i, line] of was.entries()) {
    const to = next[i];
    if (to === undefined || to === line) continue;
    const at = now.indexOf(line);
    if (at < 0) return null;
    out[at] = to;
  }
  return out;
}

const saidOf = ({ runs }: { readonly runs: readonly { readonly text: string }[] }) => runs.map(({ text }) => text).join("");

/** What brings one thing on the drawing from `was` to `next`. Text: why it can't follow. What a person deleted stays deleted. */
function followItem(elements: Elements, was: Command, next: Command): readonly Step[] | string {
  if (same(was, next)) return [];
  const byHand = (what: string) => `${what} was changed by hand, where this has to write a new size. Put it back or delete it, then try again.`;
  if (was.type === "place_part" && next.type === "place_part") {
    const part = elements[next.partId];
    if (part?.kind !== "part" || part.planned) return [];
    const to = shiftedPoint(part.position, was.position, next.position), delta = { x: to.x - part.position.x, y: to.y - part.position.y };
    return Math.hypot(delta.x, delta.y) < 0.0005 ? [] : [{ type: "move_elements", ids: [part.id], delta }];
  }
  if (was.type === "create_view" && next.type === "create_view") {
    const view = elements[next.viewId];
    if (view?.kind !== "view" || view.deleted || !was.crop || !next.crop) return [];
    const { scale } = next.props ?? {}, cut = view.props?.section, [cutWas, cutNext] = [was.props?.section, next.props?.section];
    return [{
      type: "set_view_properties", viewId: view.id, keepViewportCenter: true,
      crop: { min: shiftedPoint(view.cropMin, was.crop.min, next.crop.min), max: shiftedPoint(view.cropMax, was.crop.max, next.crop.max) },
      props: {
        ...(scale !== was.props?.scale ? { scale } : {}),
        ...(cut && cutWas && cutNext ? { section: { ...cut, start: shiftedPoint(cut.start, cutWas.start, cutNext.start), end: shiftedPoint(cut.end, cutWas.end, cutNext.end) } } : {}),
      },
    }];
  }
  if (was.type === "place_viewport" && next.type === "place_viewport") {
    // Its scale and size came with its view.
    const viewport = elements[next.viewportId];
    return viewport?.kind !== "viewport" || viewport.deleted || same(was.center, next.center) ? [] : [{ type: "move_viewport", viewportId: viewport.id, center: shiftedPoint(viewport.center, was.center, next.center) }];
  }
  if (was.type === "add_drawing_item" && next.type === "add_drawing_item") {
    const item = elements[next.itemId];
    if (item?.kind !== "drawing_item" || item.deleted) return [];
    if (item.shape !== next.shape || item.points.length !== next.points.length || item.dim?.textOverride !== undefined) return byHand(`A ${next.shape} on the shop drawing`);
    if (next.text !== was.text && item.text !== was.text) return byHand(`"${item.text ?? was.text ?? ""}" on the shop drawing`);
    const points = item.points.map((point, i) => shiftedPoint(point, was.points[i] ?? point, next.points[i] ?? point));
    const line = item.dim && was.dim && next.dim && was.dim.offsetMm !== next.dim.offsetMm ? { dim: { ...item.dim, offsetMm: shifted(item.dim.offsetMm, was.dim.offsetMm, next.dim.offsetMm) } } : {};
    return [{ type: "update_drawing_item", itemId: item.id, points, ...line, ...(next.text !== was.text ? { text: next.text } : {}) }];
  }
  if (was.type === "add_field_block" && next.type === "add_field_block") {
    const item = elements[next.itemId];
    if (item?.kind !== "drawing_item" || item.deleted || !item.block) return [];
    const lines = followLines(item.block.template.split("\n"), was.block.template.split("\n"), next.block.template.split("\n"));
    return lines ? [{ type: "edit_field_block", itemId: item.id, template: lines.join("\n") }] : byHand(`The table "${item.block.title ?? ""}"`);
  }
  if (was.type === "create_text_note" && next.type === "create_text_note") {
    const item = elements[next.itemId];
    if (item?.kind !== "drawing_item" || item.deleted || !item.note) return [];
    const now = item.note.paragraphs.map(saidOf), lines = followLines(now, was.paragraphs.map(saidOf), next.paragraphs.map(saidOf));
    // A line that changes is plain text all in one style.
    return lines ? [{
      type: "edit_text_note", itemId: item.id, expectedContent: noteContentFingerprint(item),
      paragraphs: item.note.paragraphs.map((paragraph, i) => ({ ...paragraph, runs: lines[i] === now[i] ? [...paragraph.runs] : [{ ...paragraph.runs[0], text: lines[i] ?? "" }] })),
    }] : byHand("The note on the shop drawing");
  }
  return "The shop drawing would need other items at this size, so it can't follow.";
}

/** The shop drawing made for this frame, by what its cut list counts. Null when it has none. */
function drawingOf(elements: Elements, type: PartTypeElement, mark: string): Pick<HollowMetalSheetPlace, "key" | "stem"> | null {
  const stem = /^(.+)-opening-type$/.exec(type.id)?.[1];
  for (const view of elementsOfKind(elements, "view")) {
    const key = /^view-(.+)-cut-list$/.exec(view.id)?.[1];
    if (stem && key && elements[hollowMetalViewIds(key).flat]?.kind === "view" && view.props?.scheduleV2?.filters.some(({ path, value }) => path === "type_mark" && value === `${mark}-`)) return { key, stem };
  }
  return null;
}

/** Everything a frame's own drawing and steel need for its new size, once its opening is worked again. */
function followFrame(elements: Elements, type: PartTypeElement, parts: readonly PartInstance[], before: HollowMetalDetail, after: HollowMetalDetail, say: (mm: number) => string): { readonly steps: readonly Step[]; readonly problems: readonly string[] } {
  const { mark } = before.opening, types = elementsOfKind(elements, "part_type");
  if (types.some((other) => other.id !== type.id && hollowMetalTypeIs(other.definition) === "opening" && other.definition.typeName === type.definition.typeName)) return { steps: [], problems: [`Two frames are marked ${mark}, so their steel can't be told apart. Give one another mark.`] };
  const pieces = hollowMetalPieceTypes(after), apart = hollowMetalApartType(after);
  const nextOf = ({ id, definition }: PartTypeElement): PartTypeDefinition | undefined => {
    if (id === type.id) return hollowMetalOpeningType(after);
    const is = hollowMetalTypeIs(definition);
    return is === "piece" ? pieces.find((piece) => piece.mark === definition.typeMark)?.definition : is === "apart" && definition.typeName === apart.typeName ? apart : undefined;
  };
  const saved = types.flatMap((one) => {
    const next = nextOf(one), definition = next && reworked(one.definition, next);
    return definition && !same(definition, one.definition) ? [{ typeId: one.id, definition }] : [];
  });
  const steps: Step[] = saved.length ? [{ type: "save_part_types", label: `Hollow metal frame ${mark}`, types: saved }] : [];
  // The middle of its throat stays where it is.
  const back = before.size.wallY - after.size.wallY;
  if (back !== 0) for (const part of parts) {
    const to = partToWorld(part, { x: 0, y: back });
    steps.push({ type: "move_elements", ids: [part.id], delta: { x: to.x - part.position.x, y: to.y - part.position.y } });
  }

  const drawing = drawingOf(elements, type, mark), drawn = drawing && (parts.find(({ id }) => id === `${drawing.stem}-opening`) ?? parts[0]);
  if (!drawing || !drawn) return { steps, problems: [] };
  const sheet = elements[hollowMetalSheetId(drawing.key)], name = sheet?.kind === "sheet" ? `sheet ${sheet.number}` : "the shop drawing";
  if (Math.abs(drawn.rotationDeg % 360) > 1e-6) return { steps, problems: [`${mark} was turned after ${name} was drawn, so the drawing can't follow it.`] };
  if (after.size.depth > HOLLOW_METAL_SHEET_DEEPEST) return { steps, problems: [`The frame would be ${say(after.size.depth)} deep, and ${name} has room for one up to ${say(HOLLOW_METAL_SHEET_DEEPEST)}. Make the wall thinner.`] };
  const place: HollowMetalSheetPlace = { ...drawing, wall: partToWorld(drawn, { x: 0, y: before.size.wallY }), levelId: drawn.levelId, level: "", groupId: drawn.groupId ?? "" };
  const items = (detail: HollowMetalDetail) => {
    const { parts: placed, views, sheet: onSheet } = hollowMetalSheetCommands(detail, place);
    // The opening itself has already moved with the rest.
    return [...placed.slice(1), ...views, ...onSheet];
  };
  const old = items(before), problems = new Set<string>();
  for (const [i, next] of items(after).entries()) {
    const was = old[i], made = was ? followItem(elements, was, next) : [];
    if (typeof made === "string") problems.add(made);
    else steps.push(...made);
  }
  return { steps, problems: [...problems] };
}

/**
 * The one edit that gives a wall a new thickness, with every hollow metal frame in it. It changes nothing itself: send
 * `command`, and one undo puts it all back. `units` is what a refusal says sizes in.
 */
export function hollowMetalWallChange(model: Pick<ModelState, "elements" | "settings">, wallId: string, thicknessMm: number, units: UnitSystem = unitSystemOf(model.settings)): HollowMetalWallChange {
  const { elements } = model, wall = elements[wallId], say = (mm: number) => fineLengthText(mm, units);
  const refuse = (...problems: readonly string[]): HollowMetalWallChange => ({ ok: false, problems });
  if (wall?.kind !== "wall") return refuse("That isn't a wall.");
  // The model keeps a wall's thickness to a tenth of a millimeter.
  const thickness = Math.round(thicknessMm * 10) / 10;
  if (!(thickness > 0 && thickness <= 10_000)) return refuse("Give the wall a thickness more than zero and no more than 10 m.");
  const problem = wallProblem(wall);
  if (problem) return refuse(problem);

  const steps: Step[] = wall.thickness === thickness ? [] : [{ type: "set_element_thickness", elementIds: [wall.id], thicknessMm: thickness }];
  const frames: HollowMetalFrameChange[] = [], problems: string[] = [], placed = elementsOfKind(elements, "part");
  for (const type of elementsOfKind(elements, "part_type")) {
    if (hollowMetalTypeIs(type.definition) !== "opening") continue;
    const all = placed.filter(({ typeId }) => typeId === type.id);
    if (all.length === 0) continue;
    const read = readHollowMetal(type.definition), name = type.definition.typeName;
    if (!read.ok) {
      // Its own numbers can't say where its throat is, so look for it where it stands.
      if (all.some((part) => standsInWall(wall, part, 0))) problems.push(...read.problems);
      continue;
    }
    const before = read.detail, inside = all.filter((part) => standsInWall(wall, part, before.size.wallY));
    if (inside.length === 0) continue;
    if (inside.length < all.length) {
      problems.push(`${name} is also placed outside this wall, and it would change there too. Give this one a type of its own first.`);
      continue;
    }
    const opening = { ...before.opening, wall: { ...before.opening.wall, thicknessMm: thickness } }, worked = hollowMetalDetail(opening);
    if (!worked.ok) {
      const inUnits = hollowMetalDetail(opening, units);
      problems.push(...(inUnits.ok ? worked : inUnits).problems.map((why) => `${name}: ${why}`));
      continue;
    }
    const followed = followFrame(elements, type, inside, before, worked.detail, say);
    problems.push(...followed.problems);
    steps.push(...followed.steps);
    frames.push(...inside.map((part) => ({ partId: part.id, mark: part.mark || name, before, after: worked.detail })));
  }
  if (problems.length) return refuse(...problems);
  if (steps.length === 0) return refuse(`The wall is already ${say(thickness)} thick.`);
  return { ok: true, command: { type: "batch_edits", label: `Wall to ${say(thickness)}${frames.length ? `, with ${frames.map(({ mark }) => mark).join(", ")}` : ""}`.slice(0, 160), commands: steps }, frames };
}
