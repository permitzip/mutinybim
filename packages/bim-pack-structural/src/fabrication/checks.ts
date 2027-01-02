// SPDX-License-Identifier: Apache-2.0
import type { Vec2 } from "@permitzip/bim-kernel/types";
import type { CoreResult } from "./core.js";
import type { FabricationMembers } from "./members";
import { printStep, SAME_MM, type ShearPlateRequest } from "./request";
import type { SectionKind } from "./section-contour";

/**
 * Checks on the finished files. The expected sizes are worked out here from the model and the request, never taken from
 * the copied drawing code, and the PDFs and NC1 files are read back from their own bytes. One failure stops the package.
 */
/** A hole with no diameter of its own has the piece's. */
export type PieceHole = Vec2 & { readonly diameter?: number; /** The part of the section it goes through: the web when it is left out. Across a flange, or along an angle's shorter leg, `y` runs along the section's width. */ readonly face?: "web" | "top" | "bottom" };
export interface ExpectedPiece {
  readonly lengthMm: number; readonly heightMm: number; readonly flangeMm: number; readonly flangeThicknessMm: number; readonly thicknessMm: number;
  /** A piece of a rolled shape, or "B" for a plate. For an angle the height is its longer leg and the flange its other. */
  readonly profile: "B" | SectionKind; readonly radiusMm?: number; readonly grade: string; readonly quantity: number; readonly holeMm: number;
  /** Along the piece and up its face, from the lower left corner. */
  readonly holes: readonly PieceHole[];
  /** Cut out of a beam's top corners: in from that end, down from its top, and the radius of the inside corner. */
  readonly copes?: readonly { readonly end: "start" | "end"; readonly length: number; readonly depth: number; readonly radius: number }[];
}
type Vec3 = readonly [number, number, number];
export interface Expected { readonly beam: ExpectedPiece; readonly plate: ExpectedPiece; readonly beamHolesInModel: readonly Vec3[]; readonly plateHolesInModel: readonly Vec3[]; readonly weldLengthMm: number; readonly gripMm: number }
export interface Check { readonly check: string; readonly problems: readonly string[] }

export const near = (a: number, b: number, t = SAME_MM): boolean => Math.abs(a - b) <= t + 1e-9;
const n3 = (v: number): string => String(Number(v.toFixed(3)));

/** Where everything has to be, by hand arithmetic. Also what cannot be built as asked. */
export function expectedPieces(m: FabricationMembers, r: ShearPlateRequest): { readonly expected: Expected } | { readonly problems: readonly string[] } {
  const { beam, columns: [a, z] } = m, problems: string[] = [];
  const no = (bad: boolean, words: string) => { if (bad) problems.push(words); };
  const span = Math.hypot(beam.end.x - beam.start.x, beam.end.y - beam.start.y);
  if (span < 1) return { problems: [`${beam.id} has no length`] };
  const dir = { x: (beam.end.x - beam.start.x) / span, y: (beam.end.y - beam.start.y) / span }, left = { x: -dir.y, y: dir.x };
  for (const c of [a, z]) {
    // At 0 degrees a column's depth runs along y, so its flanges face y.
    const turn = (c.rotationDeg * Math.PI) / 180, square = Math.abs(-Math.sin(turn) * dir.x + Math.cos(turn) * dir.y);
    no(square < 0.999999, `${beam.id} does not meet a flange of ${c.id} squarely. Only a square connection to a flange is covered`);
    no(beam.section.webThickness / 2 + r.plateThickness + r.weldSize > c.section.flangeWidth / 2, `the plate and its weld are wider than ${c.id}'s flange`);
    no(beam.topZ - r.plateTopBelowBeamTop > c.topZ || beam.topZ - r.plateTopBelowBeamTop - r.plateHeight < c.baseZ, `the plate runs past the end of ${c.id}`);
  }
  const wanted = Math.hypot(...r.plateSide), side = (r.plateSide[0] * left.x + r.plateSide[1] * left.y) / wanted;
  no(Math.abs(side) < 0.99, "plateSide is not square to the beam, so it does not say which side of the web the plate is on");
  const startCut = a.section.depth / 2 + r.beamEndGap, endCut = z.section.depth / 2 + r.beamEndGap, length = span - startCut - endCut;
  no(length <= 0 || span - a.section.depth / 2 - z.section.depth / 2 <= 2 * r.plateWidth, `${beam.id} is too short for a plate at each end`);
  const d = beam.section.depth, tf = beam.section.flangeThickness;
  no(r.plateTopBelowBeamTop <= tf || r.plateTopBelowBeamTop + r.plateHeight >= d - tf, `the plate runs into a flange of ${beam.id}`);
  no(r.boltLength <= r.plateThickness + beam.section.webThickness, "boltLength is no longer than the steel it goes through");
  if (problems.length) return { problems };
  const rows = Array.from({ length: r.boltRows }, (_, i) => r.firstBoltBelowBeamTop + i * r.boltPitch);
  const at = (along: number, off: number, below: number): Vec3 => [beam.start.x + dir.x * along + left.x * off, beam.start.y + dir.y * along + left.y * off, beam.topZ - below];
  const lines = [a.section.depth / 2 + r.boltLineFromColumn, span - z.section.depth / 2 - r.boltLineFromColumn], out = Math.sign(side) * (beam.section.webThickness + r.plateThickness) / 2;
  return { expected: {
    beam: { lengthMm: length, heightMm: d, flangeMm: beam.section.flangeWidth, flangeThicknessMm: tf, thicknessMm: beam.section.webThickness, profile: "I", grade: beam.grade, quantity: 1, holeMm: r.holeDiameter,
      holes: lines.flatMap((x) => rows.map((y) => ({ x: x - startCut, y: d - y }))) },
    plate: { lengthMm: r.plateHeight, heightMm: r.plateWidth, flangeMm: 0, flangeThicknessMm: 0, thicknessMm: r.plateThickness, profile: "B", grade: r.plateGrade, quantity: 2, holeMm: r.holeDiameter,
      holes: rows.map((_, i) => ({ x: r.boltVerticalEdge + i * r.boltPitch, y: r.boltLineFromColumn })) },
    beamHolesInModel: lines.flatMap((x) => rows.map((y) => at(x, 0, y))), plateHolesInModel: lines.flatMap((x) => rows.map((y) => at(x, out, y))),
    weldLengthMm: 2 * r.plateHeight, gripMm: r.plateThickness + beam.section.webThickness,
  } };
}

/** Pairs every point with one of the others, each used once. */
export function samePoints(got: readonly (readonly number[])[], want: readonly (readonly number[])[], tolerance = SAME_MM): boolean {
  const left = [...want];
  return got.length === want.length && got.every((p) => {
    const i = left.findIndex((q) => q.length === p.length && q.every((v, k) => near(v, p[k] ?? Number.NaN, tolerance)));
    if (i < 0) return false;
    left.splice(i, 1);
    return true;
  });
}

/** What the copied code built, against what was asked for. */
export function checkBuilt(core: CoreResult, e: Expected, m: FabricationMembers, r: ShearPlateRequest): readonly Check[] {
  const plates = core.parts.filter((p) => p.type === "plate"), beam = core.parts.find((p) => p.id === m.beam.id), columns = core.parts.filter((p) => p.type === "column");
  const members: string[] = [], pieces: string[] = [], places: string[] = [], fasteners: string[] = [], marks: string[] = [];
  const no = (list: string[], bad: boolean, words: string) => { if (bad) list.push(words); };
  no(members, core.errors.length > 0, core.errors.join("; "));
  no(members, core.faces.length !== 2 || core.faces.some((f) => f.face !== r.columnFace), "a plate is not on the column's flange");
  no(pieces, core.parts.length !== 5 || plates.length !== 2 || columns.length !== 2 || !beam, "there are not one beam, two columns and two plates");
  no(pieces, core.parts.some((p) => p.cuts > 0 || p.holes.some((h) => !h.round) || ![p.lengthMm, p.weightKg, ...p.holes.flatMap((h) => [h.x, h.y, h.diameter])].every(Number.isFinite)), "a piece has a cut, slot or bad number that was not asked for");
  no(pieces, columns.some((c) => c.holes.length > 0), "a column has holes that were not asked for");
  no(pieces, !beam || !near(beam.lengthMm, e.beam.lengthMm) || beam.material !== e.beam.grade || beam.holes.some((h) => h.face !== "web"), "the beam's length, grade or hole face is wrong");
  no(pieces, plates.some((p) => !near(p.lengthMm, e.plate.lengthMm) || !near(p.widthMm ?? Number.NaN, e.plate.heightMm) || !near(p.thicknessMm ?? Number.NaN, e.plate.thicknessMm) || p.material !== e.plate.grade), "a plate's size or grade is wrong");
  no(pieces, [beam, ...plates].some((p) => p?.holes.some((h) => !near(h.diameter, r.holeDiameter))), "a hole's size is wrong");
  no(places, !samePoints((beam?.holes ?? []).map((h) => h.world), e.beamHolesInModel), "the beam's holes are not where the model and request put them");
  no(places, !samePoints(plates.flatMap((p) => p.holes.map((h) => h.world)), e.plateHolesInModel), "the plates' holes are not where the model and request put them");
  no(fasteners, core.bolts.length !== 2 * r.boltRows || core.bolts.some((b) => !near(b.diameter, r.boltDiameter) || !near(b.length, r.boltLength) || !near(b.grip, e.gripMm) || b.grade !== r.boltGrade), "the bolts are not the number, size, length, grip or grade asked for");
  const ids = new Set(columns.map((c) => c.id)), plateIds = new Set(plates.map((p) => p.id));
  no(fasteners, core.welds.length !== 2 || new Set(core.welds.flatMap((w) => w.between.filter((id) => plateIds.has(id)))).size !== 2 || core.welds.some((w) => w.kind !== "fillet" || !near(w.size, r.weldSize) || !near(w.length, e.weldLengthMm) || !w.between.some((id) => ids.has(id))), "the welds are not one fillet on both sides of each plate, at the size asked for");
  // Marks are the copied code's own. Compare the pieces that share one here, and never let two different pieces share it.
  const markOf = (id: string) => core.marks.filter((q) => q.ids.includes(id));
  const plateMarks = new Set(plates.flatMap((p) => markOf(p.id).map((q) => q.mark)));
  no(marks, plateMarks.size !== 1 || plates.some((p) => markOf(p.id).length !== 1), "the two identical plates do not have one mark");
  no(marks, !beam || markOf(beam.id).length !== 1 || markOf(beam.id)[0]?.count !== 1, "the beam does not have a mark of its own");
  no(marks, new Set(core.marks.map((q) => q.mark)).size !== core.marks.length || core.marks.some((q) => !/^[a-z]+\d+$/.test(q.mark)), "a mark is repeated or not a letter and a number");
  no(marks, plates.some((p) => !sameUpToTurns(p.holes.map((h) => ({ x: h.x, y: h.y + e.plate.heightMm / 2 })), e.plate)), "a plate under the shared mark differs from the plate asked for");
  no(marks, core.missingText.length > 0, `the sheets lack the text for ${core.missingText.join(", ")}`);
  return [
    { check: "Each plate is on the column's flange", problems: members },
    { check: "One beam and two plates, with the sizes, grades and holes asked for", problems: pieces },
    { check: "Every hole is where the Mutiny model and the request put it, within 0.01 mm", problems: places },
    { check: "Bolt and weld sizes and counts", problems: fasteners },
    { check: "Pieces that share a provisional mark are the same", problems: marks },
  ];
}

/** A plate turned over or end for end is the same plate. */
export function sameUpToTurns(holes: readonly Vec2[], p: ExpectedPiece): boolean {
  return [[0, 0], [1, 0], [0, 1], [1, 1]].some(([fx, fy]) => samePoints(holes.map((h) => [fx ? p.lengthMm - h.x : h.x, fy ? p.heightMm - h.y : h.y]), p.holes.map((h) => [h.x, h.y])));
}

/** A corner of an outline. With a radius, a curve runs from it to the next corner, inward where it is negative. */
interface Corner { readonly x: number; readonly y: number; readonly radius: number }
export interface ReadNc1 { readonly mark: string; readonly grade: string; readonly quantity: number; readonly profile: string; readonly order: string; readonly header: readonly number[]; readonly contours: Readonly<Record<string, readonly number[]>>; readonly outlines: Readonly<Record<string, readonly Corner[]>>; readonly holes: readonly (Vec2 & { readonly face: string; readonly diameter: number })[]; readonly problems: readonly string[] }

/** A strict reader for the NC1 files this package writes: closed outlines and round holes. Anything else in the file is a problem. */
export function readNc1(source: string): ReadNc1 {
  const problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); };
  no(/[^\x20-\x7e\r\n]/.test(source), "has characters outside plain ASCII");
  no(!source.endsWith("\r\n") || /[^\r]\n|\r(?!\n)/.test(source), "has mixed line ends");
  const all = source.split(/\r?\n/).filter((l, i, a) => l !== "" || i < a.length - 1);
  no(all[0] !== "ST" || all.at(-1) !== "EN", "does not run from ST to EN");
  const body = all.slice(1, -1).filter((l) => !l.startsWith("**")), head = body.slice(0, 24).map((l) => l.trim());
  no(body.length < 24 || body.slice(0, 24).some((l) => !l.startsWith("  ")), "has no 24-line header");
  const number = (s: string): number => { const v = /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : Number.NaN; no(Number.isNaN(v), `has "${s}" where a number belongs`); return v; };
  const contours: Record<string, readonly number[]> = {}, outlines: Record<string, readonly Corner[]> = {}, holes: (Vec2 & { face: string; diameter: number })[] = [];
  let block = "", points: (Corner & { face: string })[] = [];
  const close = () => {
    if (block !== "AK") return;
    const [p0] = points, end = points.at(-1), xs = points.map((p) => p.x), ys = points.map((p) => p.y);
    const face = p0?.face ?? "?", x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const area = points.slice(1).reduce((s, p, i) => { const q = points[i]; return q ? s + (q.x * p.y - p.x * q.y) / 2 : s; }, 0);
    no(points.length < 5 || p0?.x !== end?.x || p0?.y !== end?.y || points.some((p) => p.face !== face), `has an open outline on face ${face}`);
    no(!(area > 0), `has an outline on face ${face} that is not drawn counter-clockwise`);
    no(contours[face] !== undefined, `has two outlines on face ${face}`);
    contours[face] = [x0, x1, y0, y1];
    outlines[face] = points.slice(0, -1).map(({ x, y, radius }) => ({ x, y, radius }));
  };
  for (const line of body.slice(24)) {
    if (!line.startsWith(" ")) { close(); block = line; points = []; no(block !== "AK" && block !== "BO", `has a ${block} block that was not asked for`); continue; }
    const [face = "", x = "", y = "", v = "", ...more] = line.trim().split(/\s+/);
    no(!/^[vouh]$/.test(face) || (block === "BO" ? more.length !== 1 : more.length !== 0), `has a bad row "${line.trim()}"`);
    if (block === "AK") { points.push({ face, x: number(x), y: number(y), radius: number(v) }); }
    if (block === "BO") { holes.push({ face, x: number(x), y: number(y), diameter: number(v) }); no(number(more[0] ?? "") !== 0, "has a hole that does not go through"); }
  }
  close();
  for (const [i, h] of holes.entries()) {
    const box = contours[h.face], q = h.diameter / 2;
    no(!(h.diameter > 0) || !box || h.x - q < (box[0] ?? 0) || h.x + q > (box[1] ?? 0) || h.y - q < (box[2] ?? 0) || h.y + q > (box[3] ?? 0), `has a hole outside its face at ${h.x}, ${h.y}`);
    no(holes.slice(0, i).some((k) => k.face === h.face && k.x === h.x && k.y === h.y), `has the same hole twice at ${h.x}, ${h.y}`);
  }
  return { order: head[0] ?? "", mark: head[1] ?? "", grade: head[4] ?? "", quantity: number(head[5] ?? ""), profile: head[7] ?? "", header: head.slice(8, 20).map(number), contours, outlines, holes, problems };
}

/** The outline a face has to have, counter-clockwise from its lower left corner. A cope goes through a beam's top flange and into its web. */
function outlineOf(e: ExpectedPiece, face: string, high: number): readonly Corner[] {
  const cut = (end: "start" | "end") => e.copes?.find((c) => c.end === end), a = cut("start"), z = cut("end"), at = (x: number, y: number, radius = 0): Corner => ({ x, y, radius }), L = e.lengthMm;
  if (face === "o") { const x0 = a?.length ?? 0, x1 = L - (z?.length ?? 0); return [at(x0, 0), at(x1, 0), at(x1, high), at(x0, high)]; }
  if (face === "u" || (!a && !z)) return [at(0, 0), at(L, 0), at(L, high), at(0, high)];
  return [at(0, 0), at(L, 0),
    ...(z ? [at(L, high - z.depth), at(L - z.length + z.radius, high - z.depth, -z.radius), at(L - z.length, high - z.depth + z.radius), at(L - z.length, high)] : [at(L, high)]),
    ...(a ? [at(a.length, high), at(a.length, high - a.depth + a.radius, -a.radius), at(a.length - a.radius, high - a.depth), at(0, high - a.depth)] : [at(0, high)])];
}
/** The same corners in the same order, wherever the list starts. */
const sameLoop = (got: readonly Corner[], want: readonly Corner[]): boolean => got.length === want.length && got.some((_, from) => want.every((w, i) => { const g = got[(from + i) % got.length]; return !!g && near(g.x, w.x) && near(g.y, w.y) && near(g.radius, w.radius); }));

/** The letter a machine file has for each kind of piece. */
const NC1_KIND: Readonly<Record<ExpectedPiece["profile"], string>> = { I: "I", C: "U", L: "L", RHS: "M", CHS: "RO", B: "B" };
export function checkNc1(source: string, e: ExpectedPiece, mark: string, label: string): Check {
  const f = readNc1(source), problems = [...f.problems], no = (bad: boolean, words: string) => { if (bad) problems.push(words); };
  const size = (name: string, got: number | undefined, want: number) => no(got === undefined || !near(got, want), `${name} is ${got}, not ${n3(want)}`);
  no(f.order !== label, "is not labeled"); no(f.mark !== mark, "has the wrong mark"); no(f.grade !== e.grade, "has the wrong grade"); no(f.quantity !== e.quantity, "has the wrong quantity"); no(f.profile !== NC1_KIND[e.profile], "has the wrong kind of profile");
  // An angle lies on its shorter leg, so that leg is face v and the header's height.
  const angle = e.profile === "L";
  size("length", f.header[0], e.lengthMm); size("height", f.header[1], angle ? e.flangeMm : e.heightMm); size("flange width", f.header[2], angle ? e.heightMm : e.flangeMm); size("flange thickness", f.header[3], e.flangeThicknessMm); size("thickness", f.header[4], e.thicknessMm);
  if (e.radiusMm !== undefined) no(!near(f.header[5] ?? Number.NaN, e.radiusMm, 0.006), `radius is ${f.header[5]}, not ${n3(e.radiusMm)}`);
  no(f.header.slice(8, 12).some((v) => v !== 0), "has a skewed end");
  const faces: Readonly<Record<string, number>> = e.profile === "I" || e.profile === "C" ? { v: e.heightMm, o: e.flangeMm, u: e.flangeMm } : e.profile === "RHS" ? { v: e.heightMm, h: e.heightMm, o: e.flangeMm, u: e.flangeMm } : angle ? { v: e.flangeMm, u: e.heightMm } : { v: e.heightMm };
  no(Object.keys(f.contours).sort().join() !== Object.keys(faces).sort().join(), "has outlines on the wrong faces");
  for (const [face, high] of Object.entries(faces)) no(!sameLoop(f.outlines[face] ?? [], outlineOf(e, face, high)), `has the wrong outline on face ${face}`);
  // A flange's holes run from its behind edge, on its outside face. An angle's run up from the heel on each leg.
  const own = e.holes.map((h) => { const at = h.face ?? "web", face = angle ? (at === "web" ? "u" : "v") : at === "web" ? "v" : at === "top" ? "o" : "u"; return { face, x: h.x, y: !angle && at !== "web" ? e.flangeMm - h.y : h.y, diameter: h.diameter ?? e.holeMm }; });
  no(f.holes.some((h) => !own.some((w) => h.face === w.face && near(h.diameter, w.diameter))), "has a hole of the wrong size or on the wrong face");
  no(e.profile === "B" ? !sameUpToTurns(f.holes, e) : ["v", "o", "u"].some((face) => !samePoints(f.holes.filter((h) => h.face === face).map((h) => [h.x, h.y, h.diameter]), own.filter((h) => h.face === face).map((h) => [h.x, h.y, h.diameter]))), "has a hole missing or out of place");
  return { check: `NC1 file ${mark}: format, sizes, outlines and every hole, read back from the file, within 0.01 mm`, problems };
}

/** A plate's cutting file: one closed outline and its round holes, in millimeters, as a drawing exchange file of release 12. */
export function checkDxf(source: string, e: ExpectedPiece, mark: string, label: string): Check {
  const problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); }, lines = source.replace(/\r?\n$/, "").split(/\r?\n/);
  const pairs = Array.from({ length: Math.floor(lines.length / 2) }, (_, i) => [Number(lines[2 * i]), (lines[2 * i + 1] ?? "").trim()] as const), entities: Map<number, string>[] = [];
  no(pairs[0]?.[0] !== 999 || !pairs[0][1].startsWith(label), "is not labeled");
  no(lines.length % 2 !== 0 || pairs.some(([code]) => !Number.isInteger(code)) || pairs.at(-1)?.[1] !== "EOF", "is cut short or damaged");
  no(!pairs.some(([code, v], i) => code === 9 && v === "$INSUNITS" && Number(pairs[i + 1]?.[1]) === 4), "does not say it is in millimeters");
  for (const [code, v] of pairs.slice(pairs.findIndex(([c, v2]) => c === 2 && v2 === "ENTITIES") + 1)) { if (code === 0) entities.push(new Map([[0, v]])); else entities.at(-1)?.set(code, v); }
  const kinds = (k: string) => entities.filter((q) => q.get(0) === k), n = (q: Map<number, string>, code: number) => Number(q.get(code) ?? Number.NaN), steel = entities.filter((q) => !["VERTEX", "SEQEND", "ENDSEC", "EOF"].includes(q.get(0) ?? ""));
  const corners = kinds("VERTEX").map((q) => [n(q, 10), n(q, 20)]), holes = kinds("CIRCLE").map((q) => ({ x: n(q, 10), y: n(q, 20), d: 2 * n(q, 40) }));
  no(steel.some((q) => !["POLYLINE", "CIRCLE"].includes(q.get(0) ?? "")) || kinds("POLYLINE").length !== 1 || kinds("POLYLINE")[0]?.get(70) !== "1", "is not one closed outline with round holes");
  no(!samePoints(corners, [[0, 0], [e.lengthMm, 0], [e.lengthMm, e.heightMm], [0, e.heightMm]]) || kinds("VERTEX").some((q) => q.has(42)), "has the wrong outline");
  no(holes.some((h) => !near(h.d, e.holeMm)) || !sameUpToTurns(holes, e), "has a hole missing, out of place or of the wrong size");
  return { check: `Cutting file ${mark}: outline and every hole, read back from the file, within 0.01 mm`, problems };
}

export interface SheetText { readonly text: string; readonly x: number; readonly y: number; readonly turned: boolean; readonly end?: { readonly x: number; readonly y: number } }
/** The words on a sheet with their places, from the PDF's own bytes. */
export function readSheet(pdf: Uint8Array): readonly SheetText[] {
  const source = Array.from(pdf, (b) => String.fromCharCode(b)).join("");
  return [...source.matchAll(/([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) Tm \(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => ({
    text: (m[7] ?? "").replace(/\\(?:(\d{3})|(.))/g, (_, code: string | undefined, sign: string | undefined) => (code ? String.fromCharCode(Number.parseInt(code, 8)) : sign ?? "")),
    x: Number(m[5]), y: Number(m[6]), turned: Math.abs(Number(m[2])) > 1e-6,
  }));
}

const INCHES = /^(?:(\d+)'-)?(?:(\d+)(?= |"))?(?: ?(\d+)\/(\d+))?"$/;
/** A printed figure in millimeters, or null for any other text. */
export function printedMm(text: string, inches: boolean): number | null {
  if (!inches) return /^\d+(\.\d)?$/.test(text) ? Number(text) : null;
  const m = INCHES.exec(text);
  return m && (m[2] || m[3]) ? 25.4 * (12 * Number(m[1] ?? 0) + Number(m[2] ?? 0) + (m[3] ? Number(m[3]) / Number(m[4]) : 0)) : null;
}

/** One printed row, as spaces: a figure, or "3 @ 3\" = 9\"". Null when a word in it is not a figure. */
function rowSpaces(texts: readonly string[], inches: boolean): readonly { readonly n: number; readonly each: number; readonly total: number }[] | null {
  const out = texts.map((s) => {
    const run = /^(\d+) @ (.+) = (.+)$/.exec(s), total = printedMm(run?.[3] ?? s, inches), each = printedMm(run?.[2] ?? s, inches);
    return total === null || each === null ? null : { n: Number(run?.[1] ?? 1), each, total };
  });
  return out.every((s) => s !== null) ? out : null;
}

/** True when a printed row puts every position where it belongs. The one rounding allowed is to the unit on the sheet. */
export function rowPlaces(texts: readonly string[], at: readonly number[], inches: boolean): boolean {
  const spaces = rowSpaces(texts, inches), step = printStep(inches ? "feet_inches" : "millimeters"), whole = (v: number) => Math.abs(v - Math.round(v / step) * step) < 1e-3;
  if (!spaces || spaces.reduce((n, s) => n + s.n, 0) !== at.length - 1) return false;
  let i = 0, sum = 0, slack = 0;
  return spaces.every((s) => {
    const from = at[i] ?? Number.NaN, to = at[i + s.n] ?? Number.NaN, each = (to - from) / s.n;
    if (s.n > 1 && (!near(s.each, each, whole(each) ? 0.005 : inches ? step / 2 : 0.05) || !near(s.total, to - from, whole(to - from) ? 0.005 : step / 2))) return false;
    i += s.n; sum += s.total;
    // A run's own total is rounded from its own start, so what follows it may be off by that much more.
    if (s.n > 1 && !whole(to - from)) slack += step / 2;
    const want = to - (at[0] ?? 0);
    return near(sum, want, slack + (whole(want) ? 0.005 : step / 2));
  });
}

/** The figures on a sheet that stand in one line, in order. `turned` figures read up the sheet. */
function rows(items: readonly SheetText[], by: "x" | "y", turned: boolean, inches: boolean): readonly (readonly string[])[] {
  const lines = new Map<number, SheetText[]>(), along = by === "x" ? "y" : "x";
  for (const t of items) if (t.turned === turned && rowSpaces([t.text], inches)) { const key = Math.round(t[by] * 10); lines.set(key, [...(lines.get(key) ?? []), t]); }
  return [...lines.values()].map((line) => [...line].sort((a, b) => a[along] - b[along]).map((t) => t.text));
}

export function checkSheet(items: readonly SheetText[], nc1: string | null, e: ExpectedPiece, words: readonly string[], name: string, inches: boolean, also: readonly number[] = []): Check {
  const problems: string[] = [], left = items.map((t) => t.text);
  for (const w of words) { const i = left.indexOf(w); if (i < 0) problems.push(`does not print "${w}"`); else left.splice(i, 1); }
  // The sheet is drawn the way the machine file lies, so its rows are read against that file's own holes, already checked. Each face with holes has its own.
  const holes = nc1 === null ? [] : readNc1(nc1).holes, step = printStep(inches ? "feet_inches" : "millimeters"), whole = (v: number) => Math.abs(v - Math.round(v / step) * step) < 1e-3;
  const places = (vals: readonly number[], end: number) => [0, ...vals, end].sort((a, b) => a - b).filter((v, i, a) => i === 0 || v - (a[i - 1] ?? 0) > 0.5);
  const spans: number[] = [...also, 0, e.lengthMm, e.heightMm, e.flangeMm, e.thicknessMm, e.flangeThicknessMm, ...(e.radiusMm ? [e.radiusMm] : []), ...(e.copes ?? []).flatMap((c) => [c.length, c.depth])];
  const web = e.profile === "L" ? "u" : "v", faces = [...new Set([...(holes.length ? holes.map((h) => h.face) : [web])])].map((face) => ({ wide: face !== web, on: holes.filter((h) => h.face === face) }));
  // A flange's rows are drawn from its other edge than the file's.
  const across = ({ wide, on }: (typeof faces)[number]) => places(on.map((h) => (wide && e.profile !== "L" ? e.flangeMm - h.y : h.y)), wide ? e.flangeMm : e.heightMm);
  const tests = [...new Map([...faces.map((f) => [false, places(f.on.map((h) => h.x), e.lengthMm), "along"] as const), ...faces.map((f) => [true, across(f), "up"] as const)].map((t) => [JSON.stringify(t.map((v) => (typeof v === "object" ? v.map((n) => n.toFixed(1)) : v))), t])).values()];
  for (const [up, at, what] of tests) {
    spans.push(...at.flatMap((v, i) => at.slice(0, i).map((u) => v - u)));
    // Spaces stand in one row beside the piece. Where one has no room, the running positions from the corner stand across that row.
    const spaces = rows(items, up ? "x" : "y", up, inches), across = up ? "x" : "y", running = [...rows(items, across, !up, inches), ...rows(items.map((t) => ({ ...t, ...t.end })), across, !up, inches)];
    const positions = (row: readonly string[]) => row.length === at.length && row.every((s, i) => near(printedMm(s, inches) ?? Number.NaN, at[i] ?? 0, whole(at[i] ?? 0) ? 0.005 : step / 2));
    if (!spaces.some((row) => rowPlaces(row, at, inches)) && !running.some(positions)) problems.push(`does not dimension the holes ${what} the piece correctly. Its rows read ${[...spaces, ...running].map((row) => row.join(" + ")).join(" / ")}`);
  }
  for (const [up, size, what] of [[false, e.lengthMm, "along"], [true, e.heightMm, "up"]] as const) if (!rows(items, up ? "x" : "y", up, inches).some((row) => row.length === 1 && near(printedMm(row[0] ?? "", inches) ?? Number.NaN, size, step / 2))) problems.push(`does not print the overall size ${what} the piece`);
  // No other figure may say something else. A space between two rounded positions can be one step off its own length.
  for (const { text } of items) {
    const run = /^(\d+) @ (.+) = (.+)$/.exec(text), total = printedMm(run?.[3] ?? text, inches);
    if (total === null || (!inches && !text.includes("@") && words.includes(text))) continue;
    if (!spans.some((v) => near(total, v, whole(v) ? 0.005 : step))) problems.push(`prints ${text}, which is no distance on the piece`);
  }
  return { check: `${name}: labels, marks, sizes and every hole dimension, read back from the PDF`, problems };
}

/** An exact number of sixteenths, as the sheets write it: 5 5/8", and from a foot up 1'-2". What is laid out in inches alone takes its feet from eight feet up. The request was refused earlier if it was not one. */
export function inchText(mm: number, feetFrom = 12): string {
  const n = Math.round((mm / 25.4) * 16), feet = n < feetFrom * 16 ? 0 : Math.floor(n / 192), left = n - feet * 192, rest = left % 16, whole = Math.floor(left / 16);
  let top = rest, under = 16;
  while (top && top % 2 === 0) { top /= 2; under /= 2; }
  return `${feet ? `${feet}'-` : ""}${[whole || feet || !rest ? String(whole) : "", rest ? `${top}/${under}` : ""].filter(Boolean).join(" ")}"`;
}

/** A CSV's rows and cells. */
export function csvRows(csv: string): readonly (readonly string[])[] {
  return csv.split("\r\n").map((l) => [...l.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,"]*))(?=,|$)/g)].map((m) => (m[1] ?? m[2] ?? "").replaceAll("\"\"", "\"")));
}
