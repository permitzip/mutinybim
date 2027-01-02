// SPDX-License-Identifier: Apache-2.0
import { asElementId, asRevision, DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import type { Command } from "@permitzip/bim-kernel/commands";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { FT, IN } from "./connections-kit";
import { run } from "./shear-plate-kit";

/** The frame of the `steel-connection-kinds` example, in millimeters: smaller sections than the other connections frame, bays of 18 and 24 ft, turned 30 degrees. Nobody designed it. */
const EMPTY: ModelState = { modelId: "connection-kinds", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, level = asElementId("L1");
export const KIND_COLUMNS = [0, 1, 2].flatMap((x) => [0, 1].map((y) => `kc${x}${y}`));
export function kindsFrame({ turnDeg = 30, tieDrop = [0, 12], sections = {}, farFt = 36 }: { readonly turnDeg?: number; readonly tieDrop?: readonly [number, number]; readonly sections?: Readonly<Record<string, string>>; /** The last line of columns. */ readonly farFt?: number } = {}): ModelState {
  const t = (turnDeg * Math.PI) / 180, at = (x: number, y: number) => ({ x: (2100 + x * Math.cos(t) - y * Math.sin(t)) * FT, y: (800 + x * Math.sin(t) + y * Math.cos(t)) * FT });
  const steel = (id: string, section: string, more: Readonly<Record<string, string>> = {}) => ({ "struct.section": sections[id] ?? section, "struct.grade": "A992", mark: id.toUpperCase(), ...more });
  const beam = (id: string, section: string, from: readonly [number, number], to: readonly [number, number], drop = 0, more: Readonly<Record<string, string>> = {}): Command => ({ type: "create_element", elementId: asElementId(id), levelId: level, kind: "beam", classId: "struct.beam_steel", placement: { kind: "line", start: at(...from), end: at(...to) }, baseOffsetMm: 12 * FT - drop * IN, values: steel(id, section, more) });
  return ([
    { type: "create_level", levelId: level, name: "Level 1", elevationMm: 0 },
    ...[0, 18, farFt].flatMap((x, i) => [0, 24].map((y, j): Command => ({ type: "create_element", elementId: asElementId(`kc${i}${j}`), levelId: level, kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: at(x, y), rotationDeg: turnDeg }, size: { heightMm: 14 * FT }, values: steel(`kc${i}${j}`, "W10X33") }))),
    beam("kg0", "W18X35", [0, 0], [0, 24]), beam("kg1", "W18X35", [18, 0], [18, 24]), beam("kg2a", "W18X35", [farFt, 0], [farFt, 9]), beam("kg2b", "W18X35", [farFt, 9], [farFt, 24]),
    ...([[0, 18], [18, farFt]] as const).flatMap(([x, to], i) => [0, 24].map((y, j) => beam(`kb${i}${j}`, "W12X26", [x, y], [to, y], tieDrop[i]))),
    beam("kf0", "W12X26", [0, 12], [18, 12], 2.5, { "struct.start_support": "kg0", "struct.end_support": "kg1" }),
  ] satisfies readonly Command[]).reduce(run, EMPTY);
}

const own = { design: { basis: "synthetic_example", document: "EXAMPLE-3", revision: "A" }, boltDiameter: 0.75 * IN, holeDiameter: 0.8125 * IN, boltGrade: "A325" } as const;
const clip = { ...own, kind: "clip_angles", angle: { name: "L3-1/2X3X5/16", legOnBeam: 3.5 * IN, legOnSupport: 3 * IN, thickness: 0.3125 * IN, rootRadius: 0.375 * IN }, angleGrade: "A36", angleTopBelowBeamTop: 2 * IN, boltPitch: 3 * IN, boltVerticalEdge: 1.5 * IN, beamBoltsFromSupport: 2.25 * IN, supportBoltsFromWeb: 1.75 * IN, beamBoltLength: 2.25 * IN, supportBoltLength: 2 * IN, beamEndGap: 0.5 * IN } as const;
export const KIND_DESIGNS = {
  end_plate: { ...own, kind: "end_plate", support: "column_flange", plateThickness: 0.5 * IN, plateWidth: 7.5 * IN, plateHeight: 18.75 * IN, plateGrade: "A572 Gr 50", plateAboveBeam: 0.5 * IN, boltLength: 2 * IN, boltRows: 4, boltPitch: 3 * IN, boltGauge: 5 * IN, firstRowBelowPlateTop: 4.875 * IN, weldType: "fillet_all_around", weldSize: 0.25 * IN },
  moment_web: { ...own, kind: "single_plate", support: "column_flange", cope: "none", plateThickness: 0.4375 * IN, plateWidth: 5 * IN, plateHeight: 12 * IN, plateGrade: "A572 Gr 50", plateTopBelowBeamTop: 2.75 * IN, boltLength: 2 * IN, boltRows: 4, boltPitch: 3 * IN, boltVerticalEdge: 1.5 * IN, boltLineFromSupport: 3 * IN, firstBoltBelowBeamTop: 4.25 * IN, weldType: "fillet_both_sides", weldSize: 0.3125 * IN, beamEndGap: 0.5 * IN },
  moment: { ...own, kind: "moment_plates", support: "column_flange", webSpecification: "moment_web", plateThickness: 0.625 * IN, plateWidth: 7 * IN, plateLength: 10 * IN, plateGrade: "A572 Gr 50", boltLength: 2.25 * IN, boltRows: 3, boltPitch: 3 * IN, boltGauge: 3.5 * IN, firstBoltFromBeamEnd: 2 * IN, boltEndEdge: 1.5 * IN, weldType: "fillet_both_sides", weldSize: 0.3125 * IN },
  splice: { ...own, kind: "splice_plates", endGap: 0.5 * IN, plateGrade: "A572 Gr 50", flangePlateThickness: 0.5 * IN, flangePlateWidth: 6 * IN, flangePlateLength: 18.5 * IN, flangeBoltRows: 3, flangeBoltPitch: 3 * IN, flangeBoltGauge: 3.5 * IN, flangeBoltEdge: 1.5 * IN, flangeBoltLength: 2.25 * IN, webPlateThickness: 0.3125 * IN, webPlateHeight: 12 * IN, webPlateLength: 6.5 * IN, webBoltRows: 4, webBoltColumns: 1, webBoltPitch: 3 * IN, webBoltColumnPitch: 3 * IN, webBoltEdge: 1.5 * IN, webBoltLength: 2.25 * IN },
  clip_column: { ...clip, support: "column_web", angleLength: 9 * IN, boltRows: 3 },
  clip_girder: { ...clip, support: "girder_web", angleLength: 6 * IN, boltRows: 2 },
} as const;
const both = (beam: string, specification: string) => (["start", "end"] as const).map((end) => ({ beam, end, specification }));
export const KINDS_JOB = {
  members: [...KIND_COLUMNS, "kg0", "kg1", "kg2a", "kg2b", "kb00", "kb01", "kb10", "kb11", "kf0"], specifications: KIND_DESIGNS, columnBases: "not_in_this_job",
  joints: [...both("kg0", "end_plate"), ...both("kg1", "moment"), { beam: "kg2a", end: "start", specification: "end_plate" }, { beam: "kg2b", end: "end", specification: "end_plate" }, ...["kb00", "kb01", "kb10", "kb11"].flatMap((b) => both(b, "clip_column")), ...both("kf0", "clip_girder")],
  splices: [{ members: ["kg2a", "kg2b"], specification: "splice" }],
  fabricator: { source: "Synthetic shop preferences", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ARCH-D" },
};
