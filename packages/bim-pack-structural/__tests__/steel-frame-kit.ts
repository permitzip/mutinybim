// SPDX-License-Identifier: Apache-2.0
import { asElementId, asRevision, DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import type { Command } from "@permitzip/bim-kernel/commands";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { run, TOP } from "./shear-plate-kit";

/**
 * A small synthetic frame nobody designed: 6 columns at 16 ft by 20 ft, 3 girders to column flanges, 4 beams to column
 * webs and 2 fillers to girder webs. 15 members, 18 joints. `turnDeg` turns it in plan, `reversed` draws every beam the
 * other way.
 */
const IN = 25.4, FT = 304.8;
const EMPTY: ModelState = { modelId: "steel-frame", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
export interface SteelFrameOptions { readonly turnDeg?: number; readonly reversed?: boolean; readonly unnamed?: boolean; readonly ungraded?: string; readonly more?: readonly Command[]; readonly values?: Readonly<Record<string, Readonly<Record<string, string>>>> }
export function steelFrame(o: SteelFrameOptions = {}): ModelState {
  const turn = ((o.turnDeg ?? 0) * Math.PI) / 180, levelId = asElementId("L1");
  const at = (x: number, y: number) => ({ x: x * 16 * FT * Math.cos(turn) - y * 20 * FT * Math.sin(turn), y: x * 16 * FT * Math.sin(turn) + y * 20 * FT * Math.cos(turn) });
  const column = (i: number, j: number): Command => ({ type: "create_element", elementId: asElementId(`c${i}${j}`), levelId, kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: at(i, j), rotationDeg: o.turnDeg ?? 0 }, size: { heightMm: 13 * FT }, values: { "struct.section": "W10X33", "struct.grade": "A992", mark: `C${i}${j}`, ...o.values?.[`c${i}${j}`] } });
  const beam = (id: string, section: string, from: readonly [number, number], to: readonly [number, number], supports: Readonly<Record<string, string>> = {}): Command => {
    const [start, end] = o.reversed ? [to, from] : [from, to], named = o.reversed ? Object.fromEntries(Object.entries(supports).map(([k, v]) => [k.includes("start") ? "struct.end_support" : "struct.start_support", v])) : supports;
    return { type: "create_element", elementId: asElementId(id), levelId, kind: "beam", classId: "struct.beam_steel", placement: { kind: "line", start: at(...start), end: at(...end) }, baseOffsetMm: TOP, values: { "struct.section": section, ...(o.ungraded === id ? {} : { "struct.grade": "A992" }), mark: id.toUpperCase(), ...named, ...o.values?.[id] } };
  };
  const commands: Command[] = [
    { type: "create_level", levelId, name: "Level 1", elevationMm: 0 },
    ...[0, 1, 2].flatMap((i) => [0, 1].map((j) => column(i, j))),
    ...[0, 1, 2].map((i) => beam(`g${i}`, "W18X35", [i, 0], [i, 1])),
    ...[0, 1].flatMap((i) => [0, 1].map((j) => beam(`b${i}${j}`, "W12X26", [i, j], [i + 1, j]))),
    ...[0, 1].map((i) => beam(`f${i}`, "W12X26", [i, 0.5], [i + 1, 0.5], { ...(o.unnamed && i === 1 ? {} : { "struct.start_support": `g${i}` }), "struct.end_support": `g${i + 1}` })),
    ...(o.more ?? []),
  ];
  return commands.reduce(run, EMPTY);
}

const common = {
  kind: "single_plate", cope: "none", design: { basis: "synthetic_example", document: "EXAMPLE-1", revision: "A" }, plateThickness: 0.4375 * IN, plateGrade: "A36",
  boltDiameter: 0.75 * IN, holeDiameter: 0.8125 * IN, boltGrade: "A325", boltLength: 2 * IN, boltPitch: 3 * IN, boltVerticalEdge: 1.5 * IN, weldType: "fillet_both_sides", weldSize: 0.3125 * IN, beamEndGap: 0.5 * IN,
};
export const SPECIFICATIONS = {
  flange: { ...common, support: "column_flange", plateWidth: 5 * IN, plateHeight: 12 * IN, boltRows: 4, boltLineFromSupport: 3 * IN, plateTopBelowBeamTop: 2.75 * IN, firstBoltBelowBeamTop: 4.25 * IN },
  web: { ...common, support: "column_web", plateWidth: 9 * IN, plateHeight: 9 * IN, boltRows: 3, boltLineFromSupport: 7 * IN, plateTopBelowBeamTop: 1.625 * IN, firstBoltBelowBeamTop: 3.125 * IN },
  girder: { ...common, support: "girder_web", plateWidth: 8 * IN, plateHeight: 9 * IN, boltRows: 3, boltLineFromSupport: 6 * IN, plateTopBelowBeamTop: 1.625 * IN, firstBoltBelowBeamTop: 3.125 * IN },
} as const;
const both = (beam: string, specification: string) => [{ beam, end: "start", specification }, { beam, end: "end", specification }] as const;
export const JOB = {
  members: ["c00", "c01", "c10", "c11", "c20", "c21", "g0", "g1", "g2", "b00", "b01", "b10", "b11", "f0", "f1"],
  specifications: SPECIFICATIONS,
  joints: [...["g0", "g1", "g2"].flatMap((b) => both(b, "flange")), ...["b00", "b01", "b10", "b11"].flatMap((b) => both(b, "web")), ...["f0", "f1"].flatMap((b) => both(b, "girder"))],
  fabricator: { source: "Synthetic shop preferences", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ARCH-D" },
  columnBases: "not_in_this_job",
};

/** Grid lines through the frame's columns: 1 to 3 across, A and B up. */
export const GRIDS: readonly Command[] = [
  ...[0, 1, 2].map((i): Command => ({ type: "create_element", elementId: asElementId(`grid-${i + 1}`), levelId: asElementId("L1"), kind: "grid", placement: { kind: "line", start: { x: i * 16 * FT, y: -4 * FT }, end: { x: i * 16 * FT, y: 24 * FT } }, label: String(i + 1) })),
  ...[0, 1].map((j): Command => ({ type: "create_element", elementId: asElementId(`grid-${"AB"[j]}`), levelId: asElementId("L1"), kind: "grid", placement: { kind: "line", start: { x: -4 * FT, y: j * 20 * FT }, end: { x: 36 * FT, y: j * 20 * FT } }, label: "AB"[j] ?? "" })),
];
/** A synthetic base for a W10X33, 9.73 x 7.96 in: a 15 x 15 plate on four 3/4 in rods at 11 in, washers beyond the flanges. */
export const BASE = {
  kind: "base_plate", design: { basis: "synthetic_example", document: "EXAMPLE-1", revision: "A" }, modelFoot: "plate_underside", plateThickness: 0.75 * IN, plateLength: 15 * IN, plateWidth: 15 * IN, plateGrade: "A36",
  holeDiameter: 1.3125 * IN, rodDiameter: 0.75 * IN, rodGrade: "F1554 Gr 36", rodSpacingAlongDepth: 11 * IN, rodSpacingAcross: 11 * IN, rodProjection: 3 * IN, rodEmbedment: 12 * IN, groutThickness: 1.5 * IN,
  washerSize: 2 * IN, washerThickness: 0.25 * IN, washerHole: 0.8125 * IN, weldType: "fillet_all_around", weldSize: 0.25 * IN,
} as const;
/** A filler flush with its girder, its top flange cut away past the girder's. */
export const COPED = { ...common, support: "girder_web", cope: "top", copeLength: 3 * IN, copeDepth: 1.5 * IN, copeRadius: 0.5 * IN, plateWidth: 4.5 * IN, plateHeight: 8.5 * IN, boltRows: 3, boltPitch: 3 * IN, boltVerticalEdge: 1.25 * IN, boltLineFromSupport: 3 * IN, plateTopBelowBeamTop: 1.875 * IN, firstBoltBelowBeamTop: 3.125 * IN } as const;
/** Made-up test specifications for the hardware nobody sized here. They show where the sheets print them, and are no engineer's choice. */
export const FASTENING = { holeType: "standard", nutsPerBolt: 1, nutGrade: "A563 DH", washersPerBolt: 1, washerGrade: "F436", washerPlace: "under the nut", installation: "snug tight, test specification" } as const;
/** Made-up sizes for the room around a 3/4 in bolt: a head and nut 1.5 in across, a washer, and a tool 2 in across for 4 in, then 3 in across for 6 in. No maker's tool and no shop's requirement. */
export const ACCESS = {
  headSide: "plate", headAcross: 1.5 * IN, headHeight: 0.5 * IN, nutAcross: 1.5 * IN, nutHeight: 0.75 * IN, washerAcross: 1.5 * IN, washerThickness: 0.125 * IN, insertClearance: 0.125 * IN, turned: "nut", steelInPlace: "whole_job",
  tool: { source: { basis: "synthetic_example", document: "SYNTHETIC-TOOL-1", revision: "A" }, steps: [{ diameter: 2 * IN, length: 4 * IN }, { diameter: 3 * IN, length: 6 * IN }], radialClearance: 0.125 * IN, axialClearance: 0.5 * IN },
} as const;
export const ROD_HARDWARE = { nutsPerRod: 2, nutsUnderPlate: 1, nutGrade: "A563 A heavy hex", setting: "leveling nuts, test specification" } as const;
const withFastening = <T extends object>(s: T) => ({ ...s, fastening: FASTENING });
/** The whole small building: bases under every column, and one of its two fillers coped. */
export const BUILDING_JOB = {
  ...JOB, columnBases: "in_this_job", specifications: { flange: withFastening(SPECIFICATIONS.flange), web: withFastening(SPECIFICATIONS.web), girder: withFastening(SPECIFICATIONS.girder), coped: withFastening(COPED), base: { ...BASE, rodHardware: ROD_HARDWARE } },
  titleBlock: { project: "Steel frame test" },
  joints: JOB.joints.map((j) => (j.beam === "f1" ? { ...j, specification: "coped" } : j)), bases: ["c00", "c01", "c10", "c11", "c20", "c21"].map((column) => ({ column, specification: "base" })),
};

/** The same frame's designs in whole millimeters. */
const METRIC = { plateThickness: 11, boltDiameter: 20, holeDiameter: 22, boltLength: 50, boltPitch: 75, boltVerticalEdge: 40, weldSize: 8, beamEndGap: 12 };
export const METRIC_JOB = {
  ...JOB, fabricator: { ...JOB.fabricator, drawingUnits: "millimeters", paper: "A3" },
  specifications: {
    flange: { ...SPECIFICATIONS.flange, ...METRIC, plateWidth: 125, plateHeight: 305, boltLineFromSupport: 75, plateTopBelowBeamTop: 70, firstBoltBelowBeamTop: 110 },
    web: { ...SPECIFICATIONS.web, ...METRIC, plateWidth: 230, plateHeight: 230, boltLineFromSupport: 180, plateTopBelowBeamTop: 40, firstBoltBelowBeamTop: 80 },
    girder: { ...SPECIFICATIONS.girder, ...METRIC, plateWidth: 205, plateHeight: 230, boltLineFromSupport: 155, plateTopBelowBeamTop: 40, firstBoltBelowBeamTop: 80 },
  },
};

/** Any number of bays with fillers at the given parts of each girder, and the joints that give each position its design. */
export function gridFrame({ across, up, bayFt, fillers, turnDeg = 0, column = "W10X33" }: { readonly across: number; readonly up: number; readonly bayFt: readonly [number, number]; readonly fillers: readonly number[]; readonly turnDeg?: number; readonly column?: string }): { readonly model: ModelState; readonly members: readonly string[]; readonly joints: readonly { readonly beam: string; readonly end: "start" | "end"; readonly specification: string }[] } {
  const levelId = asElementId("L1"), t = (turnDeg * Math.PI) / 180, at = (i: number, j: number) => { const x = i * bayFt[0] * FT, y = j * bayFt[1] * FT; return { x: x * Math.cos(t) - y * Math.sin(t), y: x * Math.sin(t) + y * Math.cos(t) }; };
  const commands: Command[] = [{ type: "create_level", levelId, name: "Level 1", elevationMm: 0 }], members: string[] = [], joints: { beam: string; end: "start" | "end"; specification: string }[] = [];
  const range = (n: number) => Array.from({ length: n }, (_, i) => i), steel = (id: string, section: string) => { members.push(id); return { "struct.section": section, "struct.grade": "A992", mark: id.toUpperCase() }; };
  const beam = (id: string, section: string, specification: string, from: readonly [number, number], to: readonly [number, number], values: Record<string, string> = {}) => {
    commands.push({ type: "create_element", elementId: asElementId(id), levelId, kind: "beam", classId: "struct.beam_steel", material: "steel", placement: { kind: "line", start: at(...from), end: at(...to) }, baseOffsetMm: 12 * FT, values: { ...steel(id, section), ...values } });
    joints.push({ beam: id, end: "start", specification }, { beam: id, end: "end", specification });
  };
  for (const i of range(across + 1)) for (const j of range(up + 1)) commands.push({ type: "create_element", elementId: asElementId(`c${i}${j}`), levelId, kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: at(i, j), rotationDeg: turnDeg }, size: { heightMm: 13 * FT }, values: steel(`c${i}${j}`, column) });
  for (const i of range(across + 1)) for (const j of range(up)) beam(`g${i}${j}`, "W18X35", "flange", [i, j], [i, j + 1]);
  for (const i of range(across)) for (const j of range(up + 1)) beam(`b${i}${j}`, "W12X26", "web", [i, j], [i + 1, j]);
  for (const i of range(across)) for (const j of range(up)) fillers.forEach((f, n) => beam(`f${i}${j}${n}`, "W12X26", "girder", [i, j + f], [i + 1, j + f], { "struct.start_support": `g${i}${j}`, "struct.end_support": `g${i + 1}${j}` }));
  return { model: commands.reduce(run, EMPTY), members, joints };
}

/** True north 30 degrees clockwise from the model's plan north. */
export const NORTH: Command = { type: "set_true_north", angleDeg: 30 };
