// SPDX-License-Identifier: Apache-2.0
import { fineLengthText, memberSectionHoleOutline, memberSectionOutline, sha384Digest, utf8Bytes, type SectionPoint, type UnitSystem } from "@permitzip/bim-kernel";
import type { BimElement, ModelState } from "@permitzip/bim-kernel/types";
import { STANDARD_GRAVITY, to } from "@permitzip/bim-units";
import { profileNameOf, steelSectionOf } from "../frame";
import type { SteelSection } from "../sections";
import type { SteelCatalogue, SteelShape } from "../steel-catalogue/catalogue";
import type { SteelPropertyKey } from "../steel-catalogue/properties";
import { coreSection } from "./core.js";
import { contourOf, layOver, readContour, shapeMeasures, type SectionKind, type SectionLie, type SectionSizes } from "./section-contour";

/**
 * The one way a member's section gets into the fabrication files, whatever its family. The geometry is the member's own
 * contour in the model, or its row in Mutiny's catalog or in the steel catalogue that came with the job. No size of any
 * section is written here. What neither states is said to be missing, and then no machine file is made from it.
 */
export interface MemberSectionMm {
  readonly name: string; readonly kind: SectionKind;
  /** Along the piece's own v and u. An angle's legs and a tube's sides are its depth and width, a round tube's diameter is both. */
  readonly depth: number; readonly flangeWidth: number;
  /** A web, an angle's leg or a tube's wall. */
  readonly webThickness: number; readonly flangeThickness: number; readonly massKgPerM: number;
  readonly sizes: SectionSizes;
  /** About the middle of its box, in the piece's own axes. */
  readonly outline: readonly SectionPoint[]; readonly hole: readonly SectionPoint[] | null;
  readonly areaMm2: number; readonly aroundMm: number;
  /** How the model's contour lies against those axes, and where its middle is from the member's line. Zero for a named shape. */
  readonly lie: SectionLie; readonly middle: SectionPoint;
  /** What the geometry and the weight come from. */
  readonly source: string; readonly massSource: string;
  /** What is not known of its real contour. With any, the piece can be drawn and listed, and gets no machine file. */
  readonly inexact: readonly string[];
  /** What a published table leaves out and no file here can hold. The sheet says so, and the machine file has the sizes the table lists. */
  readonly simplified: readonly string[];
  /** The same for the same steel, whatever it is called. */
  readonly digest: string;
  /** False for a shape the drawing code has under this name, with these sizes. */
  readonly own: boolean;
}
/** Its name as the sheets print it. */
export const printedName = (s: MemberSectionMm): string => (s.own ? s.name : s.name.replace(/(?<=\d)X/g, "x"));
export const TUBE_WALLS = ["design", "nominal"] as const;
/** What a job says of its sections beside the model: a steel catalogue, the row a member is, and which wall its tubes have. */
export interface JobShapes { readonly catalogue: SteelCatalogue | null; readonly named: ReadonlyMap<string, string>; readonly tubeWall: (typeof TUBE_WALLS)[number] | null; readonly units: UnitSystem }
export const NO_SHAPES: JobShapes = { catalogue: null, named: new Map(), tubeWall: null, units: "imperial" };
export type SectionRead = { readonly section: MemberSectionMm; readonly notes: readonly string[] } | { readonly problem: string; readonly missing: boolean };

const FAMILY: Readonly<Record<string, SectionKind>> = { W: "I", M: "I", S: "I", HP: "I", C: "C", MC: "C", L: "L" };
export const SHAPE_WORDS: Readonly<Record<SectionKind, string>> = { I: "a wide flange", C: "a channel", L: "an angle", RHS: "a rectangular tube", CHS: "a round tube" };
/** A published size is rounded to 0.01 in, or to three figures. */
const PUBLISHED_MM = 0.15;
const STEEL_KG_PER_MM3 = 7850e-9;
const UPRIGHT: SectionLie = { quarters: 0, mirrored: false }, CENTER: SectionPoint = { x: 0, y: 0 };

interface Row { readonly sizes: SectionSizes; readonly walls: { readonly design: number; readonly nominal: number } | null; readonly mass: number; readonly name: string; readonly source: string; readonly simplified: readonly string[] }
/** A row of the job's catalogue as a shape, or what it lacks for one. */
function rowOf(catalogue: SteelCatalogue, shape: SteelShape, wall: JobShapes["tubeWall"]): Row | { readonly problem: string } {
  const round = shape.family === "PIPE" || shape.hssForm === "round", kind: SectionKind | undefined = shape.family === "PIPE" || shape.family === "HSS" ? (round ? "CHS" : "RHS") : FAMILY[shape.family];
  if (!kind) return { problem: `is a ${shape.family} shape, a family no fabrication file is made for` };
  const keys: readonly SteelPropertyKey[] = kind === "L" ? ["d", "b", "t", "kdes", "W"] : kind === "CHS" ? ["OD", "tnom", "tdes", "W"] : kind === "RHS" ? ["Ht", "B", "h", "b", "tnom", "tdes", "W"] : ["d", "bf", "tw", "tf", "kdes", "W"], asked = catalogue.require(shape.id, keys);
  if (!asked.ok) return { problem: `is incomplete in the job's catalogue. ${asked.message}` };
  const read = (key: SteelPropertyKey): number => Number(catalogue.valueIn(shape, key as "d", "mm") ?? Number.NaN), sharp = { slope: 0, root: 0, toe: 0, outside: 0, inside: 0 };
  const mass = Number(catalogue.valueIn(shape, "W", "N/m") ?? Number.NaN) / STANDARD_GRAVITY, source = `${catalogue.source.publication} ${catalogue.source.release}`;
  let sizes: SectionSizes, walls: Row["walls"] = null;
  if (kind === "CHS" || kind === "RHS") {
    walls = { design: read("tdes"), nominal: read("tnom") };
    const t = walls[wall ?? "design"], depth = kind === "CHS" ? read("OD") : read("Ht"), width = kind === "CHS" ? depth : read("B"), outside = kind === "CHS" ? 0 : (depth - read("h")) / 2;
    sizes = { ...sharp, kind, depth, width, web: t, flange: t, outside, inside: kind === "CHS" ? 0 : Math.max(0, outside - t) };
  } else if (kind === "L") { const [short = 0, long = 0] = [read("d"), read("b")].sort((a, b) => a - b), t = read("t"); sizes = { ...sharp, kind, depth: long, width: short, web: t, flange: t, root: read("kdes") - t }; }
  else { const flange = read("tf"); sizes = { ...sharp, kind, depth: read("d"), width: read("bf"), web: read("tw"), flange, root: read("kdes") - flange }; }
  const { depth, width, web, flange, root, outside } = sizes, rounded = kind === "RHS" ? outside : root;
  // A row that no steel could have is refused, however it got into the catalogue.
  if (![depth, width, web, flange, rounded, mass].every(Number.isFinite) || [depth, width, web, flange, mass].some((v) => v <= 0) || rounded < 0 || (kind === "L" ? web >= width : 2 * flange >= depth || (kind === "I" || kind === "C" ? web : 2 * web) >= width) || 2 * rounded >= (kind === "RHS" ? width : depth - 2 * flange + (kind === "L" ? depth : 0)) || (kind === "I" && 2 * root > width - web)) return { problem: "has sizes in the job's catalogue that make no such shape" };
  const heavy = shapeMeasures(sizes).areaMm2 * STEEL_KG_PER_MM3 * 1000;
  // Slopes, toes and the thinner wall of a tube move the weight a little. More means a wrong size or unit.
  if (Math.abs(heavy - mass) > mass * 0.15) return { problem: `weighs ${Number(mass.toFixed(1))} kg/m in the job's catalogue, and its sizes there make ${Number(heavy.toFixed(1))} kg/m` };
  const simplified = ["S", "C", "MC", "M"].includes(shape.family) ? ["the table lists one flange thickness, so any slope and the curves at the flange tips are not shown"] : kind === "L" ? ["the curves at the ends of its legs are not in the table and not shown"] : [];
  return { sizes, walls, mass, name: shape.id, source, simplified };
}

const made = (name: string, sizes: SectionSizes, mass: number | null, more: Pick<MemberSectionMm, "source" | "massSource" | "inexact"> & Partial<Pick<MemberSectionMm, "lie" | "middle" | "outline" | "hole" | "own" | "simplified">>): MemberSectionMm => {
  const { areaMm2, aroundMm } = shapeMeasures(sizes), drawn = more.outline ? { outline: more.outline, hole: more.hole ?? null } : contourOf(sizes), short = (v: number) => Number(v.toFixed(3)) + 0;
  return {
    name, kind: sizes.kind, depth: sizes.depth, flangeWidth: sizes.width, webThickness: sizes.web, flangeThickness: sizes.flange, massKgPerM: mass ?? areaMm2 * STEEL_KG_PER_MM3 * 1000, sizes, areaMm2, aroundMm, lie: UPRIGHT, middle: CENTER, own: true, simplified: [], ...more, ...drawn,
    digest: sha384Digest(utf8Bytes(JSON.stringify([sizes.kind, ...[sizes.depth, sizes.width, sizes.web, sizes.flange, sizes.slope, sizes.root, sizes.toe, sizes.outside, sizes.inside].map(short), short(mass ?? 0), more.inexact.length]))).slice(7, 23),
  };
};

/** A wide flange from Mutiny's own catalog. Its fillet is the drawing code's, for a shape of the same name and sizes. */
export function catalogSection(s: Extract<SteelSection, { id: string }>): MemberSectionMm {
  const core = coreSection(s.id), sizes: SectionSizes = { kind: "I", depth: to(s.depth, "mm"), width: to(s.flangeWidth, "mm"), web: to(s.webThickness, "mm"), flange: to(s.flangeThickness, "mm"), slope: 0, root: core?.rootRadius ?? 0, toe: 0, outside: 0, inside: 0 };
  return made(s.id, sizes, to(s.weight, "N/m") / STANDARD_GRAVITY, { source: "Mutiny's wide-flange catalog", massSource: "Mutiny's wide-flange catalog", inexact: core ? [] : ["its fillet is not in the catalog"], own: false });
}

/** An angle that is a part of a connection, from the sizes its design states. Its weight is that of its own shape. */
export function angleSection(name: string, a: { readonly legOnBeam: number; readonly legOnSupport: number; readonly thickness: number; readonly rootRadius: number }): MemberSectionMm {
  return made(name, { kind: "L", depth: Math.max(a.legOnBeam, a.legOnSupport), width: Math.min(a.legOnBeam, a.legOnSupport), web: a.thickness, flange: a.thickness, slope: 0, root: a.rootRadius, toe: 0, outside: 0, inside: 0 }, null, { source: "the connection's design", massSource: "its own shape", inexact: [], simplified: ["the curves at the ends of its legs are not stated and not shown"] });
}

/** Every size the model's contour and a catalogue row disagree on. */
function against(sizes: SectionSizes, row: Row, mm: (v: number) => string): readonly string[] {
  const off = (what: string, got: number, want: number) => (Math.abs(got - want) > PUBLISHED_MM ? [`${what} ${mm(got)}, not ${mm(want)}`] : []);
  if (sizes.kind !== row.sizes.kind) return [`${SHAPE_WORDS[sizes.kind]}, not ${SHAPE_WORDS[row.sizes.kind]}`];
  const wall = row.walls && Object.values(row.walls).some((t) => Math.abs(t - sizes.web) <= PUBLISHED_MM) ? [] : off(sizes.kind === "L" ? "legs" : row.walls ? "wall" : "web", sizes.web, row.sizes.web);
  return [...off("depth", sizes.depth, row.sizes.depth), ...off("width", sizes.width, row.sizes.width), ...wall, ...(row.walls || sizes.kind === "L" ? [] : off("flange", sizes.flange, row.sizes.flange)),
    ...(sizes.root > 0 ? off("fillet", Math.abs(sizes.root - row.sizes.root) > 2 ? sizes.root : row.sizes.root, row.sizes.root) : []), ...(sizes.outside > 0 ? off("outside corner", Math.abs(sizes.outside - row.sizes.outside) > 2 ? sizes.outside : row.sizes.outside, row.sizes.outside) : [])];
}
const notRound = (s: SectionSizes): readonly string[] => (s.kind === "CHS" ? [] : s.kind === "RHS" ? (s.outside > 0 && s.inside >= 0 && (s.inside > 0 || s.outside <= s.web + 0.2) ? [] : ["the radii of its corners are not given"]) : s.root > 0 ? [] : [s.kind === "L" ? "the curve between its legs is not given" : "the curve between its web and flanges is not given"]);

/** One member's section, or why there is none a drawing can be made from. */
export function readSection(elements: ModelState["elements"], el: BimElement, shapes: JobShapes): SectionRead {
  const mm = (v: number): string => fineLengthText(v, shapes.units), no = (problem: string, missing = false): SectionRead => ({ problem: `${el.id}${problem}`, missing }), inModel = profileNameOf(elements, el), given = shapes.named.get(el.id), name = given ?? inModel, outline = memberSectionOutline(el);
  if (given !== undefined && inModel !== null && given.replace(/\s/g, "").toUpperCase() !== inModel.replace(/\s/g, "").toUpperCase()) return no(`'s section is ${inModel} in the model and ${given} in the request`);
  if (!outline && (el.kind === "beam" || el.kind === "column") && el.sectionOutline !== undefined) return no(" has an outline of its own that does not match its stated size. It was resized since, so it is not known which is right");
  if (name === null) return no(outline ? " has an outline of its own and no name for it. Give a beam a label in the model, or name it in the request's shapes.members" : " names no section", true);
  if (!/^[\x20-\x7e]{1,40}$/.test(name)) return no(`'s section "${name}" has characters a machine file cannot hold`);
  const found = shapes.catalogue?.find(name), row = shapes.catalogue && found?.ok ? rowOf(shapes.catalogue, found.shape, shapes.tubeWall) : null, catalog = steelSectionOf(elements, el);
  if (row && "problem" in row) return no(`'s section ${name} ${row.problem}`);
  if (outline) {
    const read = readContour(outline, memberSectionHoleOutline(el));
    if (!read) return no(`'s outline, ${name}, is not a wide flange, channel, angle, or rectangular or round tube throughout. No fabrication file is made for another shape`);
    const known = row ?? (catalog && !("stated" in catalog) ? { sizes: catalogSection(catalog).sizes, walls: null, mass: catalogSection(catalog).massKgPerM, name: catalog.id, source: "Mutiny's wide-flange catalog", simplified: [] } : null), off = known ? against(read.sizes, known, mm) : [];
    if (known && off.length) return no(`'s outline in the model is not the ${name} of ${known.source}: ${off.join(", ")}`);
    const lacks = notRound(read.sizes), place = { lie: read.lie, middle: read.middle }, notes: string[] = [];
    if (known?.walls) notes.push(`${el.id}'s wall is ${mm(read.sizes.web)}, the ${Math.abs(known.walls.design - read.sizes.web) <= Math.abs(known.walls.nominal - read.sizes.web) ? "design" : "nominal"} wall of ${name}`);
    else if (read.sizes.kind === "RHS" || read.sizes.kind === "CHS") notes.push(`${el.id}'s wall is ${mm(read.sizes.web)}, as the model draws it. Whether that is ${name}'s nominal or design wall is not stated`);
    const mass = known?.mass ?? null, massSource = known?.source ?? "area of the model's outline at 7850 kg/m3";
    if (!lacks.length) return { notes, section: made(name, read.sizes, mass, { ...place, outline: read.outline, hole: read.hole, source: `the member's own outline in the model${known ? `, the same as ${known.source}` : ""}`, massSource, inexact: [] }) };
    // The model's corners are square. The catalogue has their curves, so the shape is its row with the model's own sizes.
    const { root, outside } = known?.sizes ?? { root: 0, outside: 0 }, full: SectionSizes = { ...read.sizes, root, outside, inside: read.sizes.kind === "RHS" ? Math.max(0, outside - read.sizes.web) : 0 };
    if (known && !notRound(full).length) return { notes: [...notes, `${el.id} is drawn with square corners in the model. Their curves are from ${known.source}`], section: made(name, full, mass, { ...place, source: `the member's own outline in the model, with the curves of ${known.source}`, massSource, inexact: [], simplified: known.simplified }) };
    return { notes: [...notes, `${el.id}'s ${name}: ${lacks.join(" and ")}, so it is drawn with square corners`], section: made(name, read.sizes, mass, { ...place, outline: read.outline, hole: read.hole, source: "the member's own outline in the model, simplified there", massSource, inexact: lacks }) };
  }
  if (catalog && !("stated" in catalog)) {
    const section = catalogSection(catalog), off = row ? against({ ...section.sizes, root: 0 }, row, mm) : [];
    return off.length ? no(`'s section ${name} is not the same in Mutiny's catalog and the job's: ${off.join(", ")}`) : { section, notes: [] };
  }
  if (row) {
    if (row.walls && shapes.tubeWall === null) return no(`'s section ${name} is a tube, and shapes.tubeWall does not say whether its wall is the design or the nominal one`, true);
    return { section: made(row.name, row.sizes, row.mass, { source: row.source, massSource: row.source, inexact: notRound(row.sizes), simplified: row.simplified }), notes: [`${el.id}'s ${row.name} is made from ${row.source}${row.walls ? `, with its ${shapes.tubeWall} wall` : ""}`] };
  }
  if (catalog) return no(`'s section ${name} has its own typed dimensions, with no curve between web and flange. Give it an outline, or the steel catalogue it is from in shapes.catalogue`, true);
  return no(`'s section ${name} is only a name here. ${found && !found.ok && shapes.catalogue ? found.message : "Its sizes need the member's own outline in the model, or its steel catalogue in shapes.catalogue"}`, true);
}

type Vec3 = readonly [number, number, number];
interface Axes { readonly x: Vec3; readonly u: Vec3; readonly v: Vec3 }
/**
 * A section on a member's line: the piece's own axes and the middle of its box where it starts. `axes` are the model's, and
 * `middle` how far the box is from the line along them. A piece turned over runs the other way, so its axes stay right-handed.
 */
export function sectionOn(section: MemberSectionMm, axes: Axes, start: Vec3, [right, up]: readonly [number, number], length: number): { readonly section: MemberSectionMm; readonly origin: Vec3; readonly axes: Axes } {
  const over = layOver(section.lie), a = over({ x: 1, y: 0 }), b = over({ x: 0, y: 1 }), mix = (p: number, q: number): Vec3 => [p * axes.u[0] + q * axes.v[0] + 0, p * axes.u[1] + q * axes.v[1] + 0, p * axes.u[2] + q * axes.v[2] + 0], shift = mix(right, up);
  const at: Vec3 = [start[0] + shift[0], start[1] + shift[1], start[2] + shift[2]], { x } = axes;
  return { section, axes: { u: mix(a.x, b.x), v: mix(a.y, b.y), x: section.lie.mirrored ? [-x[0] + 0, -x[1] + 0, -x[2] + 0] : x }, origin: section.lie.mirrored ? [at[0] + x[0] * length, at[1] + x[1] * length, at[2] + x[2] * length] : at };
}

/** The second as the first has it when they are one shape from one source, lying its own way. Otherwise null. */
export function sameSection(first: MemberSectionMm, other: MemberSectionMm): MemberSectionMm | null {
  const near = (a: number, b: number, t = 0.1) => Math.abs(a - b) <= t, a = first.sizes, b = other.sizes;
  const same = a.kind === b.kind && near(a.depth, b.depth) && near(a.width, b.width) && near(a.web, b.web) && near(a.flange, b.flange) && near(a.slope, b.slope, 0.005) && [[a.root, b.root], [a.toe, b.toe], [a.outside, b.outside], [a.inside, b.inside]].every(([p = 0, q = 0]) => near(p, q, 0.5));
  return same && near(first.massKgPerM, other.massKgPerM, first.massKgPerM / 200) && first.inexact.length === other.inexact.length ? { ...first, lie: other.lie, middle: other.middle, source: other.source } : null;
}
