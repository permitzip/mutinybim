// SPDX-License-Identifier: Apache-2.0
/**
 * Change one number, a wall's thickness, and bring its steel door frame along.
 *
 * Give a door's mark and a new thickness. The script finds the wall that door
 * is in and the walls joined to it, makes them that thick, works the pressed-
 * steel frame again from its own saved inputs, slides the door so its frame
 * wraps the new wall, and draws the frame's dimensions again. The blanks laid
 * out flat and the cut list use the same frame, so they change with it.
 *
 * It reports what the check says with only the wall changed, then with the
 * frame worked again, and the cut list before and after. Nothing here happens
 * by itself: one run does it. Undo puts it all back.
 *
 * It works on the shop that from-scratch-to-shop-drawings builds, on the
 * Showcase's build day sheet, and on any `building.hollowMetalFrame` door that
 * stands in a wall. Sizes are typical, to check with the shop.
 */
import { building, checks, defineScript, documents, units, type HollowMetalFrameSizes } from "@permitzip/bim-script";

const mm = units.mm;
type Length = ReturnType<typeof mm>;
const inMm = (length: Length) => Math.round(units.in_(length, "mm") * 100) / 100;
interface Place { readonly x: number; readonly y: number }

export default defineScript({
  kind: "edit",
  reads: { all: true },
  parameters: {
    door: { type: "text", label: "Door mark", default: "HM-26" },
    wall: { type: "quantity", kind: "length", unit: "mm", label: "New wall thickness", default: mm(190), min: mm(120), max: mm(220) },
  },
  notes: { publicNote: "Changed a wall's thickness and worked its steel door frame again to suit." },
  run(ctx, { door: mark, wall: thickness }) {
    const parts = ctx.model.ofKind("part");
    const doors = parts.filter((part) => part.mark === mark && !part.planned);
    const walls = ctx.model.ofKind("wall");
    const found = doors.flatMap((part) => {
      const turn = ((part.rotationDeg ?? 0) * Math.PI) / 180, into = { x: -Math.sin(turn), y: Math.cos(turn) };
      return walls.flatMap((host) => {
        const center = along(host, part, into);
        return center === null ? [] : [{ part, into, host, center }];
      });
    });
    const [only] = found;
    if (!only || found.length > 1) {
      ctx.report("Nothing changed", only ? `${mark} matches more than one door or wall. Check the marks and host walls.` : `No door marked ${mark} stands in a wall here.`);
      return;
    }
    const { part, into, host, center } = only;
    const inputs = building.hollowMetalFrameInputs(ctx, part.typeId);
    if (!inputs || inputs.depth || inputs.throat) {
      ctx.report("Nothing changed", inputs ? `${mark} has a depth set by hand, so it doesn't follow a wall.` : `The saved frame inputs for ${mark} cannot be reproduced.`);
      return;
    }
    if (parts.some((other) => other.typeId === part.typeId && other.id !== part.id)) {
      ctx.report("Nothing changed", `${mark} shares its frame with another door. Give it a type of its own first.`);
      return;
    }
    if (Math.round(inMm(thickness) * 10) === Math.round(host.thickness * 10)) {
      ctx.report("Nothing changed", `${mark} already stands in a ${host.thickness} mm wall.`);
      return;
    }
    const sizes = (made: HollowMetalFrameSizes) => ({ throat: inMm(made.throat), depth: inMm(made.depth), blank: inMm(made.blankWidth) });
    const cut = (made: HollowMetalFrameSizes) => made.pieces.map((piece) => `${piece.qty} x ${piece.mark}, ${piece.name}, ${inMm(piece.width)} x ${inMm(piece.length)}`);

    // Show the intermediate clash in this working copy. The complete edit remains one undo.
    const connected = joined(walls, host);
    ctx.edit({ type: "set_element_thickness", elementIds: [host.id], thicknessMm: inMm(thickness) });
    const says = () => checks.clashes(ctx, { ids: [part.id], involving: true, scope: "all" }).map(({ message }) => message);
    const wallOnly = says();

    // Use the same planner as Walk, so a second frame is never stranded on a joined wall.
    const changes = building.hollowMetalWallChange(ctx, host.id, thickness);
    const changed = changes.find(({ partId }) => partId === part.id);
    if (!changed) throw new Error(`Check which wall owns ${mark} before resizing it.`);
    const { before, after } = changed;
    const listed = cut(before);
    for (const wall of connected) if (wall.id !== host.id) building.hollowMetalWallChange(ctx, wall.id, thickness);
    const middle = { x: part.position.x + into.x * center, y: part.position.y + into.y * center };
    redraw(ctx, middle, into, { "WALL ": inMm(thickness), "THROAT ": inMm(after.throat), "DEPTH ": inMm(after.depth) }, inMm(after.depth) - inMm(before.depth));

    const now = cut(after), worked = says();
    ctx.report(`${mark}: a ${host.thickness} mm wall to ${inMm(thickness)} mm`, { before: sizes(before), after: sizes(after), walls: connected.length });
    ctx.report("The check, with only the wall changed", wallOnly.length ? wallOnly : "Nothing found.");
    ctx.report("The check, with the frame worked again", worked.length ? worked : "Nothing found.");
    ctx.report("Cut list, what changed", now.flatMap((line, i) => (line === listed[i] ? [] : [{ was: listed[i] ?? "new", is: line }])));
    ctx.report("Hinge, strike and lock heights that moved", after.preps.filter((prep, i) => inMm(prep.fromFloor) !== inMm(before.preps[i]?.fromFloor ?? mm(-1))).length);
    ctx.label(`${mark}: wall and frame, ${host.thickness} mm to ${inMm(thickness)} mm`);
  },
});

type Script = Parameters<typeof building.level>[0];
type Wall = ReturnType<Script["model"]["ofKind"]>[number] & { readonly kind: "wall" };

/** How far into the wall its middle is from a door's pull face, or null when the door isn't in it. */
function along(wall: Wall, door: { readonly position: Place; readonly levelId: string }, into: Place): number | null {
  const { start, end } = wall, long = Math.hypot(end.x - start.x, end.y - start.y);
  const run = { x: (end.x - start.x) / long, y: (end.y - start.y) / long }, from = { x: start.x - door.position.x, y: start.y - door.position.y };
  const depth = from.x * into.x + from.y * into.y, station = -(from.x * run.x + from.y * run.y);
  const square = Math.abs(run.x * into.x + run.y * into.y) < 1e-6;
  return levelOf(wall) === door.levelId && square && station > 0 && station < long && depth > 0 && depth < wall.thickness ? depth : null;
}

const levelOf = (wall: Wall) => (wall.placement?.kind === "line" ? wall.placement.levelId : undefined);

/** The wall, and every wall of the same thickness that meets it end to end. */
function joined(walls: readonly Wall[], first: Wall): readonly Wall[] {
  const all = [first];
  const meet = (a: Place, b: Place) => Math.hypot(a.x - b.x, a.y - b.y) < 1;
  // The list grows as it is walked, so a wall two corners away is reached too.
  for (const wall of all) {
    for (const other of walls) {
      if (all.includes(other) || levelOf(other) !== levelOf(wall) || other.thickness !== first.thickness) continue;
      if ([wall.start, wall.end].some((a) => meet(a, other.start) || meet(a, other.end))) all.push(other);
    }
  }
  return all;
}

/** Dimensions of a placed part have no face to follow, so the ones that say WALL, THROAT and DEPTH at this door are drawn again about the wall's middle. Their view shows as much around the frame as it did. */
function redraw(ctx: Script, middle: Place, into: Place, sizes: Readonly<Record<string, number>>, grew: number): void {
  const views = new Set<string>();
  for (const item of ctx.model.ofKind("drawing_item")) {
    const prefix = item.dim?.prefix;
    if (!prefix || !Object.hasOwn(sizes, prefix) || item.dim?.textOverride !== undefined) continue;
    const size = sizes[prefix], [a, b] = item.points;
    if (size === undefined || item.dim?.refs?.length || !a || !b || Math.hypot(a.x - middle.x, a.y - middle.y) > 1500) continue;
    const point = (from: Place, side: number) => {
      const off = side * (size / 2) - ((from.x - middle.x) * into.x + (from.y - middle.y) * into.y);
      return { x: from.x + into.x * off, y: from.y + into.y * off };
    };
    ctx.edit({ type: "update_drawing_item", itemId: item.id, points: [point(a, -1), point(b, 1)] });
    views.add(item.ownerId);
  }
  const around = { x: Math.abs(into.x) * (grew / 2), y: Math.abs(into.y) * (grew / 2) };
  for (const view of ctx.model.ofKind("view")) {
    const { cropMin: min, cropMax: max } = view;
    if (!views.has(view.id) || !min || !max) continue;
    documents.setCrop(ctx, view.id, { from: { x: mm(min.x - around.x), y: mm(min.y - around.y) }, to: { x: mm(max.x + around.x), y: mm(max.y + around.y) } });
  }
}
