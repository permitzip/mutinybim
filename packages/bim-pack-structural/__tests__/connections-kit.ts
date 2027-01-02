// SPDX-License-Identifier: Apache-2.0
import { asElementId, asRevision, DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import type { Command } from "@permitzip/bim-kernel/commands";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { importSteelShapes } from "../src/steel-catalogue/import";
import { synthTable, type SynthShape } from "./fixtures/synthetic-steel-shapes";
import { FASTENING } from "./steel-frame-kit";
import { run } from "./shear-plate-kit";

/**
 * A made-up frame that shares nothing with the small one: two unequal bays, columns turned a quarter, other sections,
 * names and heights, a column in two tiers and a girder in two pieces. Every kind of connection is in it once or more.
 * Nobody designed it, and its connections are no engineer's choice.
 */
export const IN = 25.4, FT = 304.8;
const level = asElementId("deck"), EMPTY: ModelState = { modelId: "connections-frame", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const X = [0, 24.5 * FT, 53 * FT] as const, Y = [0, 21.25 * FT] as const, TOP = 14 * FT;
export interface ConnectionsFrameOptions { readonly turnDeg?: number; readonly at?: readonly [number, number, number]; readonly values?: Readonly<Record<string, Readonly<Record<string, string>>>>; readonly more?: readonly Command[] }
export function connectionsFrame(o: ConnectionsFrameOptions = {}): ModelState {
  const turn = ((o.turnDeg ?? 0) * Math.PI) / 180, [dx, dy, dz] = o.at ?? [0, 0, 0], place = (x: number, y: number) => ({ x: dx + x * Math.cos(turn) - y * Math.sin(turn), y: dy + x * Math.sin(turn) + y * Math.cos(turn) });
  const column = (id: string, x: number, y: number, from: number, high: number, section = "W14X90"): Command => ({ type: "create_element", elementId: asElementId(id), levelId: level, kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: place(x, y), rotationDeg: 90 + (o.turnDeg ?? 0) }, size: { heightMm: high }, ...(from ? { baseOffsetMm: from } : {}), values: { "struct.section": section, "struct.grade": "A992", mark: id.toUpperCase(), ...o.values?.[id] } });
  const beam = (id: string, section: string, from: readonly [number, number], to: readonly [number, number], top: number, supports: Readonly<Record<string, string>> = {}): Command => ({ type: "create_element", elementId: asElementId(id), levelId: level, kind: "beam", classId: "struct.beam_steel", placement: { kind: "line", start: place(...from), end: place(...to) }, baseOffsetMm: top, values: { "struct.section": section, "struct.grade": "A992", mark: id.toUpperCase(), ...supports, ...o.values?.[id] } });
  return ([
    { type: "create_level", levelId: level, name: "Deck", elevationMm: dz },
    ...X.flatMap((x, i) => Y.map((y, j) => column(`post-${i}${j}`, x, y, 0, i === 0 && j === 0 ? 17 * FT : 19 * FT))),
    column("post-00-upper", X[0], Y[0], 17 * FT, 12 * FT),
    beam("main-a0", "W24X68", [X[0], Y[0]], [X[1], Y[0]], TOP), beam("main-a1", "W24X68", [X[1], Y[0]], [X[1] + 9 * FT, Y[0]], TOP), beam("main-a2", "W24X68", [X[1] + 9 * FT, Y[0]], [X[2], Y[0]], TOP),
    beam("main-b0", "W24X68", [X[0], Y[1]], [X[1], Y[1]], TOP), beam("main-b1", "W24X68", [X[1], Y[1]], [X[2], Y[1]], TOP),
    ...X.map((x, i) => beam(`tie-${i}`, "W16X31", [x, Y[0]], [x, Y[1]], TOP - 6 * IN)),
    beam("infill", "W12X26", [X[0] + 10 * FT, Y[0]], [X[0] + 10 * FT, Y[1]], TOP - 4 * IN, { "struct.start_support": "main-a0", "struct.end_support": "main-b0" }),
    ...(o.more ?? []),
  ] satisfies readonly Command[]).reduce(run, EMPTY);
}

/** Inches: depth, width, web, flange, fillet, area and weight a foot, the published nominal ones. Every other property is made up, and no fabrication file reads it. */
export const WIDE = {
  W14X90: [14, 14.5, 0.44, 0.71, 0.6, 26.5, 90], W24X68: [23.7, 8.97, 0.415, 0.585, 0.505, 20.1, 68], W16X31: [15.9, 5.53, 0.275, 0.44, 0.402, 9.13, 31],
} as const;
function catalogue(): unknown {
  const rows = Object.entries(WIDE).map(([name, [d, bf, tw, tf, r, A, W]]): SynthShape => ({ manual: name, edi: name, metricManual: `${name}M`, metricEdi: `${name}M`, type: "W", values: { W, A, d, bf, tw, tf, kdes: tf + r, rx: 2, ry: 1, Ix: A * 4, Iy: A, ho: d - tf, Cw: 4, Sx: 8, rts: Math.sqrt(Math.sqrt(A * 4) / 8) } }));
  const made = importSteelShapes(synthTable(rows), { source: { publication: "Test shapes", release: "two" } });
  if (!made.file) throw new Error(JSON.stringify(made.problems.filter((p) => p.severity === "error").slice(0, 5)));
  return JSON.parse(JSON.stringify(made.file));
}

const own = { design: { basis: "synthetic_example", document: "EXAMPLE-2", revision: "A" }, boltDiameter: 0.875 * IN, holeDiameter: 0.9375 * IN, boltGrade: "A325" } as const;
export const LINKS = {
  end_flange: { ...own, kind: "end_plate", support: "column_flange", plateThickness: 0.625 * IN, plateWidth: 10 * IN, plateHeight: 24.75 * IN, plateGrade: "A572 Gr 50", plateAboveBeam: 0.5 * IN, boltLength: 2.75 * IN, boltRows: 5, boltPitch: 3 * IN, boltGauge: 5.5 * IN, firstRowBelowPlateTop: 6.375 * IN, weldType: "fillet_all_around", weldSize: 0.3125 * IN },
  end_web: { ...own, kind: "end_plate", support: "column_web", plateThickness: 0.5 * IN, plateWidth: 8 * IN, plateHeight: 17 * IN, plateGrade: "A572 Gr 50", plateAboveBeam: 0.5 * IN, boltLength: 2.25 * IN, boltRows: 4, boltPitch: 3 * IN, boltGauge: 5 * IN, firstRowBelowPlateTop: 4 * IN, weldType: "fillet_all_around", weldSize: 0.25 * IN },
  clip_web: { ...own, kind: "clip_angles", support: "column_web", angle: { name: "L4X3-1/2X3/8", legOnBeam: 3.5 * IN, legOnSupport: 4 * IN, thickness: 0.375 * IN, rootRadius: 0.375 * IN }, angleGrade: "A36", angleLength: 9 * IN, angleTopBelowBeamTop: 3 * IN, boltRows: 3, boltPitch: 3 * IN, boltVerticalEdge: 1.5 * IN, beamBoltsFromSupport: 2.25 * IN, supportBoltsFromWeb: 2.5 * IN, beamBoltLength: 2.5 * IN, supportBoltLength: 2.25 * IN, beamEndGap: 0.5 * IN },
  clip_girder: { ...own, kind: "clip_angles", support: "girder_web", angle: { name: "L4X3-1/2X3/8", legOnBeam: 4 * IN, legOnSupport: 3.5 * IN, thickness: 0.375 * IN, rootRadius: 0.375 * IN }, angleGrade: "A36", angleLength: 6 * IN, angleTopBelowBeamTop: 3 * IN, boltRows: 2, boltPitch: 3 * IN, boltVerticalEdge: 1.5 * IN, beamBoltsFromSupport: 2.5 * IN, supportBoltsFromWeb: 2.25 * IN, beamBoltLength: 2.5 * IN, supportBoltLength: 2.25 * IN, beamEndGap: 0.5 * IN },
  moment_web: { ...own, kind: "single_plate", support: "column_flange", cope: "none", plateThickness: 0.5 * IN, plateWidth: 5 * IN, plateHeight: 15 * IN, plateGrade: "A572 Gr 50", boltLength: 2.25 * IN, boltRows: 5, boltPitch: 3 * IN, boltLineFromSupport: 3 * IN, boltVerticalEdge: 1.5 * IN, plateTopBelowBeamTop: 4 * IN, firstBoltBelowBeamTop: 5.5 * IN, weldType: "fillet_both_sides", weldSize: 0.3125 * IN, beamEndGap: 0.5 * IN },
  moment: { ...own, kind: "moment_plates", support: "column_flange", webSpecification: "moment_web", plateThickness: 0.75 * IN, plateWidth: 8.5 * IN, plateLength: 13 * IN, plateGrade: "A572 Gr 50", boltLength: 2.75 * IN, boltRows: 4, boltPitch: 3 * IN, boltGauge: 5.5 * IN, firstBoltFromBeamEnd: 2 * IN, boltEndEdge: 1.5 * IN, weldType: "fillet_both_sides", weldSize: 0.5 * IN },
  splice_beam: { ...own, kind: "splice_plates", endGap: 0.5 * IN, plateGrade: "A572 Gr 50", flangePlateThickness: 0.625 * IN, flangePlateWidth: 8.5 * IN, flangePlateLength: 18.5 * IN, flangeBoltRows: 3, flangeBoltPitch: 3 * IN, flangeBoltGauge: 5.5 * IN, flangeBoltEdge: 1.5 * IN, flangeBoltLength: 2.5 * IN, webPlateThickness: 0.375 * IN, webPlateHeight: 15 * IN, webPlateLength: 12.5 * IN, webBoltRows: 5, webBoltColumns: 2, webBoltPitch: 3 * IN, webBoltColumnPitch: 3 * IN, webBoltEdge: 1.5 * IN, webBoltLength: 2.5 * IN },
  splice_column: { ...own, kind: "splice_plates", endGap: 0, plateGrade: "A572 Gr 50", flangePlateThickness: 0.5 * IN, flangePlateWidth: 14 * IN, flangePlateLength: 18 * IN, flangeBoltRows: 3, flangeBoltPitch: 3 * IN, flangeBoltGauge: 8 * IN, flangeBoltEdge: 1.5 * IN, flangeBoltLength: 2.5 * IN, webPlateThickness: 0.375 * IN, webPlateHeight: 9 * IN, webPlateLength: 6 * IN, webBoltRows: 2, webBoltColumns: 1, webBoltPitch: 5 * IN, webBoltColumnPitch: 3 * IN, webBoltEdge: 1.5 * IN, webBoltLength: 2.5 * IN },
} as const;
const both = (beam: string, a: string, b = a) => [{ beam, end: "start", specification: a }, { beam, end: "end", specification: b }];
export const LINKS_JOB = {
  members: ["post-00", "post-01", "post-10", "post-11", "post-20", "post-21", "post-00-upper", "main-a0", "main-a1", "main-a2", "main-b0", "main-b1", "tie-0", "tie-1", "tie-2", "infill"],
  specifications: Object.fromEntries(Object.entries(LINKS).map(([k, v]) => [k, { ...v, fastening: FASTENING }])),
  joints: [...both("main-a0", "moment"), { beam: "main-a1", end: "start", specification: "moment" }, { beam: "main-a2", end: "end", specification: "end_flange" }, ...both("main-b0", "end_flange"), ...both("main-b1", "end_flange", "moment"), ...both("tie-0", "clip_web"), ...both("tie-1", "end_web"), ...both("tie-2", "clip_web", "end_web"), ...both("infill", "clip_girder")],
  splices: [{ members: ["main-a1", "main-a2"], specification: "splice_beam" }, { members: ["post-00", "post-00-upper"], specification: "splice_column" }],
  fabricator: { source: "Synthetic shop preferences", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ARCH-D" }, columnBases: "not_in_this_job", shapes: { catalogue: catalogue() },
};
