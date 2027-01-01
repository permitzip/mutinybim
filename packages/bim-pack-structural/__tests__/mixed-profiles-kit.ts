// SPDX-License-Identifier: Apache-2.0
import { asElementId, asRevision, DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import type { Command } from "@permitzip/bim-kernel/commands";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { importSteelShapes } from "../src/steel-catalogue/import";
import { synthTable, type SynthShape } from "./fixtures/synthetic-steel-shapes";
import { run, TOP } from "./shear-plate-kit";
import { BASE } from "./steel-frame-kit";

/**
 * One member of every family, each as Mutiny itself keeps it: by name, with its row in a steel catalogue loaded through the
 * catalogue's own importer, or by its outline in the model. Synthetic: nobody designed it. The sizes below are what the
 * tests expect. They are the published nominal ones, except those of MC10X22, which are only for these tests.
 */
const IN = 25.4, FT = 304.8;
export interface MixedShape { readonly name: string; readonly kind: "C" | "L" | "RHS" | "CHS"; readonly d: number; readonly b: number; readonly t: number; readonly tf: number; /** Between web and flange, between two legs, or a tube's outside corner. */ readonly r: number; readonly tnom?: number; readonly area: number; readonly plf: number }
/** Inches. An angle's longer leg is `d`. A tube's wall is its design wall and its corner is one and a half of it. */
export const SHAPES = {
  channel: { name: "C10X15.3", kind: "C", d: 10, b: 2.6, t: 0.24, tf: 0.436, r: 0.564, area: 4.48, plf: 15.3 },
  heavyChannel: { name: "MC10X22", kind: "C", d: 10, b: 3.32, t: 0.29, tf: 0.575, r: 0.735, area: 6.45, plf: 22 },
  equalAngle: { name: "L4X4X3/8", kind: "L", d: 4, b: 4, t: 0.375, tf: 0.375, r: 0.375, area: 2.86, plf: 9.8 },
  unequalAngle: { name: "L6X4X1/2", kind: "L", d: 6, b: 4, t: 0.5, tf: 0.5, r: 0.5, area: 4.75, plf: 16.2 },
  square: { name: "HSS6X6X3/8", kind: "RHS", d: 6, b: 6, t: 0.349, tf: 0.349, r: 0.525, tnom: 0.375, area: 7.58, plf: 27.5 },
  rectangle: { name: "HSS8X4X1/4", kind: "RHS", d: 8, b: 4, t: 0.233, tf: 0.233, r: 0.35, tnom: 0.25, area: 5.24, plf: 19 },
  round: { name: "HSS6.000X0.250", kind: "CHS", d: 6, b: 6, t: 0.233, tf: 0.233, r: 0, tnom: 0.25, area: 4.22, plf: 15.4 },
} as const satisfies Readonly<Record<string, MixedShape>>;
/** Properties no fabrication file reads are made up, only consistent enough for the importer. */
const rowOf = (s: MixedShape): SynthShape => {
  const metric = s.kind === "L" ? `L${[s.d, s.b].map((v) => Math.round(v * IN)).join("X")}X${(s.t * IN).toFixed(1)}` : `${s.name}M`, names = { manual: s.name, edi: s.name, metricManual: metric, metricEdi: metric }, same = { W: s.plf, A: s.area, rx: 2, ry: 1, Ix: s.area * 4, Iy: s.area }, warping = { ho: s.d - s.tf, Cw: 4, Sx: 8, rts: Math.sqrt(Math.sqrt(s.area * 4) / 8) };
  if (s.kind === "C") return { ...names, type: s.name.startsWith("MC") ? "MC" : "C", values: { ...same, ...warping, d: s.d, bf: s.b, tw: s.t, tf: s.tf, kdes: s.tf + s.r } };
  if (s.kind === "L") return { ...names, type: "L", values: { ...same, d: Math.min(s.d, s.b), b: Math.max(s.d, s.b), t: s.t, kdes: s.t + s.r } };
  if (s.kind === "CHS") return { ...names, type: "HSS", form: "round", values: { ...same, OD: s.d, tnom: s.tnom ?? s.t, tdes: s.t } };
  return { ...names, type: "HSS", form: s.d === s.b ? "square" : "rectangular", values: { ...same, Ht: s.d, B: s.b, h: s.d - 2 * s.r, b: s.b - 2 * s.r, tnom: s.tnom ?? s.t, tdes: s.t } };
};
export function catalogue(change: (row: SynthShape) => SynthShape = (r) => r): unknown {
  const made = importSteelShapes(synthTable(Object.values(SHAPES).map((s) => change(rowOf(s)))), { source: { publication: "Test shapes", release: "one" } });
  if (!made.file) throw new Error(JSON.stringify(made.problems.filter((p) => p.severity === "error").slice(0, 5)));
  return JSON.parse(JSON.stringify(made.file));
}

type Point = { readonly x: number; readonly y: number };
/** A made-up wide flange with a wider lower part, no catalogue has it: 12 x 6, web 5/16, flanges 1/2, fillets 3/8. */
export const CUSTOM = { d: 12, b: 6, t: 0.3125, tf: 0.5, r: 0.375 } as const;
export function customOutline(): Point[] {
  const { d, b, t, tf, r } = CUSTOM, h = d / 2, w = b / 2, m = t / 2, y = h - tf;
  const arc = (cx: number, cy: number, from: number) => Array.from({ length: 13 }, (_, i) => { const a = ((from - (90 * i) / 12) * Math.PI) / 180; return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }; });
  return [{ x: -w, y: -h }, { x: w, y: -h }, { x: w, y: -y }, ...arc(m + r, -y + r, 270), ...arc(m + r, y - r, 180), { x: w, y }, { x: w, y: h }, { x: -w, y: h }, { x: -w, y }, ...arc(-m - r, y - r, 90), ...arc(-m - r, -y + r, 0), { x: -w, y: -y }].map((p) => ({ x: p.x * IN, y: p.y * IN }));
}
/** A square tube with sharp corners, as `hollowRectangle` draws one: its real corners are not known. */
export const SHARP_TUBE = { d: 5, t: 0.25 } as const;
const square = (side: number): Point[] => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x = 0, y = 0]) => ({ x: (x * side * IN) / 2, y: (y * side * IN) / 2 }));

export const LENGTH_FT = 12, HEIGHT_FT = 11;
export interface MixedOptions { readonly turnDeg?: number; /** Of the beams, in feet. */ readonly length?: number; readonly reversed?: boolean; readonly sections?: Readonly<Record<string, string>>; readonly outline?: (points: Point[]) => Point[]; /** The shapes Mutiny has no name for drawn by their outline and labelled, as a script or an import makes them, with square corners. */ readonly drawn?: boolean | "mirrored" }
/** A drawn shape's outline in mm, its corners square, as a script writes one: a channel open to its right, an angle with its heel at the lower left. */
export function drawnOutline(s: MixedShape, mirrored = false): { readonly sectionOutline: Point[]; readonly sectionHole?: Point[] } {
  const w = s.b / 2, h = s.d / 2, ring = (r: number) => Array.from({ length: 48 }, (_, i) => ({ x: r * Math.cos((i * Math.PI) / 24), y: r * Math.sin((i * Math.PI) / 24) }));
  const points = s.kind === "C" ? [[-w, -h], [w, -h], [w, -h + s.tf], [-w + s.t, -h + s.tf], [-w + s.t, h - s.tf], [w, h - s.tf], [w, h], [-w, h]] : [[-w, -h], [w, -h], [w, -h + s.t], [-w + s.t, -h + s.t], [-w + s.t, h], [-w, h]];
  const mm = (all: readonly Point[]) => { const out = all.map((q) => ({ x: (mirrored ? -q.x : q.x) * IN, y: q.y * IN })); return mirrored ? out.reverse() : out; };
  return s.kind === "CHS" ? { sectionOutline: mm(ring(s.d / 2)), sectionHole: mm(ring(s.d / 2 - s.t)) } : { sectionOutline: mm(points.map(([x = 0, y = 0]) => ({ x, y }))) };
}
/** What a member of a shape is created with: its name, or its outline and a label. */
const asDrawn = (s: MixedShape, o: MixedOptions) => (o.drawn ? { label: s.name, size: { widthMm: s.b * IN, depthMm: s.d * IN }, ...drawnOutline(s, o.drawn === "mirrored") } : {});
/** Five beams side by side, four columns standing apart, and nothing that joins them. */
export function mixedFrame(o: MixedOptions = {}): ModelState {
  const levelId = asElementId("L1"), long = o.length ?? LENGTH_FT, t = ((o.turnDeg ?? 0) * Math.PI) / 180, at = (x: number, y: number) => ({ x: (x * Math.cos(t) - y * Math.sin(t)) * FT, y: (x * Math.sin(t) + y * Math.cos(t)) * FT });
  const values = (id: string, section: string | null) => ({ ...(section ? { "struct.section": o.sections?.[id] ?? section } : {}), "struct.grade": "A992", mark: id.toUpperCase() });
  const beam = (id: string, row: number, section: string | null, more: object = {}): Command => { const [start, end] = o.reversed ? [at(long, 4 * row), at(0, 4 * row)] : [at(0, 4 * row), at(long, 4 * row)]; return { type: "create_element", elementId: asElementId(id), levelId, kind: "beam", classId: "struct.beam_steel", placement: { kind: "line", start, end }, baseOffsetMm: TOP, values: values(id, section), ...more }; };
  const column = (id: string, x: number, section: string | null, more: object = {}): Command => ({ type: "create_element", elementId: asElementId(id), levelId, kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: at(x, -8), rotationDeg: o.turnDeg ?? 0 }, size: { heightMm: HEIGHT_FT * FT }, values: values(id, section), ...more });
  const outline = (o.outline ?? ((p) => p))(customOutline());
  return [
    { type: "create_level", levelId, name: "Level 1", elevationMm: 0 } satisfies Command,
    beam("wide", 0, "W12X26"), beam("channel", 1, o.drawn ? null : SHAPES.channel.name, asDrawn(SHAPES.channel, o)), beam("heavy", 2, o.drawn ? null : SHAPES.heavyChannel.name, asDrawn(SHAPES.heavyChannel, o)), beam("angle", 3, o.drawn ? null : SHAPES.equalAngle.name, asDrawn(SHAPES.equalAngle, o)), beam("uneven", 4, o.drawn ? null : SHAPES.unequalAngle.name, asDrawn(SHAPES.unequalAngle, o)),
    beam("custom", 5, null, { label: "MADE-UP 12X6", size: { widthMm: CUSTOM.b * IN, depthMm: CUSTOM.d * IN }, sectionOutline: outline }),
    column("square", 0, SHAPES.square.name), column("rectangle", 8, SHAPES.rectangle.name), column("round", 16, o.drawn ? null : SHAPES.round.name, o.drawn ? { size: { heightMm: HEIGHT_FT * FT, widthMm: SHAPES.round.d * IN, depthMm: SHAPES.round.d * IN }, ...drawnOutline(SHAPES.round) } : {}),
    column("sharp", 24, null, { size: { heightMm: HEIGHT_FT * FT, widthMm: SHARP_TUBE.d * IN, depthMm: SHARP_TUBE.d * IN }, sectionOutline: square(SHARP_TUBE.d), sectionHole: square(SHARP_TUBE.d - 2 * SHARP_TUBE.t) }),
  ].reduce(run, { modelId: "mixed-profiles", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS } as ModelState);
}
export const MIXED_BASE = { ...BASE, plateLength: 16 * IN, plateWidth: 16 * IN, rodSpacingAlongDepth: 12 * IN, rodSpacingAcross: 12 * IN };
export const mixedJob = (o: MixedOptions = {}) => ({
  members: ["wide", "channel", "heavy", "angle", "uneven", "custom", "square", "rectangle", "round", "sharp"],
  specifications: { base: MIXED_BASE }, joints: [], plainEnds: ["wide", "channel", "heavy", "angle", "uneven", "custom"], bases: ["square", "rectangle", "round", "sharp"].map((column) => ({ column, specification: "base" })), columnBases: "in_this_job",
  fabricator: { source: "Synthetic shop preferences", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ARCH-D" },
  shapes: { catalogue: catalogue(), members: { sharp: "SHARP TUBE 5X5", ...(o.drawn ? { round: SHAPES.round.name } : {}) }, tubeWall: "design" },
});
