// SPDX-License-Identifier: Apache-2.0
import { measureIn, type Measure } from "@permitzip/bim-units";
import type { Command } from "@permitzip/bim-kernel/commands";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import type { ScriptExportRequest } from "./output";

/** Steel fabrication exports: the drawings, checks and files are the Structural add-on's. */
export interface ShearPlateFabricationSpec {
  /** A level steel beam. Its section, place and grade come from the model. */
  readonly beam: string;
  /** The steel columns at the beam's start and end. */
  readonly startColumn: string;
  readonly endColumn: string;
  /** Where the connection's sizes come from, such as a drawing or calculation. Printed in the report. */
  readonly source: string;
  readonly columnFace: "flange";
  /** The side of the beam's web the plates are on, as a direction in plan: `{ x: -1, y: 0 }` is west. */
  readonly plateSide: { readonly x: number; readonly y: number };
  readonly plate: { readonly thickness: Measure; readonly width: Measure; readonly height: Measure; readonly grade: string; readonly topBelowBeamTop: Measure };
  readonly bolts: {
    readonly diameter: Measure; readonly hole: Measure; readonly grade: string; readonly length: Measure; readonly rows: number; readonly pitch: Measure;
    /** From the plate's top and bottom edges to the nearest bolt. */
    readonly verticalEdge: Measure;
    readonly lineFromColumn: Measure; readonly firstBelowBeamTop: Measure;
  };
  readonly weld: { readonly type: "fillet_both_sides"; readonly size: Measure };
  /** Between the column's face and the beam's end. */
  readonly beamEndGap: Measure;
  /** Needed only where the model states no grade. One that disagrees with the model is refused. */
  readonly beamGrade?: string;
  readonly columnGrade?: string;
  readonly drawingUnits: "feet_inches" | "millimeters";
  readonly paper: "ARCH-D" | "ANSI-B" | "ANSI-C" | "ANSI-D" | "A3" | "A2";
  readonly label?: string;
  readonly fileName?: string;
}

export interface ShearPlateFabricationReport {
  readonly status: "NOT FOR FABRICATION";
  readonly note: string;
  /** Marks are provisional: they can change the next time the files are made. */
  readonly pieces: readonly { readonly provisionalMark: string; readonly piece: "beam" | "plate"; readonly profile: string; readonly grade: string; readonly quantity: number; readonly lengthMm: number; readonly weightKg: number }[];
  readonly bolts: { readonly count: number; readonly diameterMm: number; readonly lengthMm: number; readonly grade: string };
  readonly checks: readonly { readonly check: string; readonly passed: true }[];
  readonly warnings: readonly string[];
  /** What nobody has checked. Read it to the person before they use the files. */
  readonly notCovered: readonly string[];
  readonly files: readonly string[];
}

const SPEC_KEYS = knownOptionKeys<ShearPlateFabricationSpec>({
  beam: true, startColumn: true, endColumn: true, source: true, columnFace: true, plateSide: true, plate: true, bolts: true, weld: true, beamEndGap: true,
  beamGrade: true, columnGrade: true, drawingUnits: true, paper: true, label: true, fileName: true,
});
const SIDE_KEYS = knownOptionKeys<ShearPlateFabricationSpec["plateSide"]>({ x: true, y: true });
const PLATE_KEYS = knownOptionKeys<ShearPlateFabricationSpec["plate"]>({ thickness: true, width: true, height: true, grade: true, topBelowBeamTop: true });
const BOLT_KEYS = knownOptionKeys<ShearPlateFabricationSpec["bolts"]>({ diameter: true, hole: true, grade: true, length: true, rows: true, pitch: true, verticalEdge: true, lineFromColumn: true, firstBelowBeamTop: true });
const WELD_KEYS = knownOptionKeys<ShearPlateFabricationSpec["weld"]>({ type: true, size: true });
const CALL = "structural.exportShearPlateFabrication", TARGET = "struct.shear_plate_fabrication";

/** The host saves a file under the script's name for it, so that name has to carry the warning whatever the script asks for. */
const zipName = (asked: string | undefined, other: string, partial = ""): string => {
  const stem = (asked ?? "").replace(/\.zip$/i, "").replace(/^NOT[-_ ]FOR[-_ ]FABRICATION/i, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[._-]+|[.-]+$/g, "");
  return `NOT-FOR-FABRICATION_${partial}${stem || other}.zip`;
};

export function exportShearPlateFabrication(ctx: ScriptContext, spec: ShearPlateFabricationSpec): ShearPlateFabricationReport {
  assertKnownOptions(spec, SPEC_KEYS, CALL);
  const { plate, bolts, weld, plateSide } = spec;
  if (!plate || !bolts || !weld || !plateSide) throw new ScriptRunError(`${CALL}: give plate, bolts, weld and plateSide. The model doesn't hold them, so none is assumed.`);
  assertKnownOptions(plate, PLATE_KEYS, `${CALL} plate`);
  assertKnownOptions(bolts, BOLT_KEYS, `${CALL} bolts`);
  assertKnownOptions(weld, WELD_KEYS, `${CALL} weld`);
  assertKnownOptions(plateSide, SIDE_KEYS, `${CALL} plateSide`);
  const mm = (m: Measure, what: string): number => {
    if (typeof m !== "object" || m === null || m.kind !== "length") throw new ScriptRunError(`${CALL}: ${what} is a length, e.g. units.in(3).`);
    // Inches turned to millimeters pick up noise in the last digits. A nanometer is well under any size here.
    return Number(measureIn(m, "mm").toFixed(6));
  };
  const input = {
    beam: spec.beam, startColumn: spec.startColumn, endColumn: spec.endColumn, source: spec.source, columnFace: spec.columnFace, plateSide: [plateSide.x, plateSide.y],
    plateThickness: mm(plate.thickness, "plate.thickness"), plateWidth: mm(plate.width, "plate.width"), plateHeight: mm(plate.height, "plate.height"), plateGrade: plate.grade, plateTopBelowBeamTop: mm(plate.topBelowBeamTop, "plate.topBelowBeamTop"),
    boltDiameter: mm(bolts.diameter, "bolts.diameter"), holeDiameter: mm(bolts.hole, "bolts.hole"), boltGrade: bolts.grade, boltLength: mm(bolts.length, "bolts.length"), boltRows: bolts.rows, boltPitch: mm(bolts.pitch, "bolts.pitch"),
    boltVerticalEdge: mm(bolts.verticalEdge, "bolts.verticalEdge"), boltLineFromColumn: mm(bolts.lineFromColumn, "bolts.lineFromColumn"), firstBoltBelowBeamTop: mm(bolts.firstBelowBeamTop, "bolts.firstBelowBeamTop"),
    weldType: weld.type, weldSize: mm(weld.size, "weld.size"), beamEndGap: mm(spec.beamEndGap, "beamEndGap"),
    ...(spec.beamGrade === undefined ? {} : { beamGrade: spec.beamGrade }), ...(spec.columnGrade === undefined ? {} : { columnGrade: spec.columnGrade }),
    drawingUnits: spec.drawingUnits, paper: spec.paper,
  };
  // The read makes and checks every file, so a request that can't be built fails here and leaves no export behind.
  const report = ctx.read<ShearPlateFabricationReport>(TARGET, input);
  const request: ScriptExportRequest = {
    target: TARGET, scope: { kind: "elements", ids: [spec.beam, spec.startColumn, spec.endColumn] }, options: input,
    label: `NOT FOR FABRICATION: ${spec.label?.trim() || "shear plate files"}`.slice(0, 160),
    fileName: zipName(spec.fileName, "shear-plates"),
  };
  ctx.export(request);
  return report;
}

/**
 * How a joint's bolts go in and are tightened, as the shop or its tool's data sheet says. Nothing here has a default: a part of the
 * check with an input missing reads NOT CHECKED. No wrench or socket is known to the kit, so never guess one.
 */
export interface BoltAccess {
  /** The side the bolt is pushed in from, where its head ends up. */
  readonly headSide?: "plate" | "beam_web";
  /** Across the corners. */
  readonly headAcross?: Measure; readonly headHeight?: Measure; readonly nutAcross?: Measure; readonly nutHeight?: Measure; readonly washerAcross?: Measure; readonly washerThickness?: Measure;
  /** Free space wanted around and behind the bolt, nut and washers while they go in. */
  readonly insertClearance?: Measure;
  /** Which end the tool turns. */
  readonly turned?: "nut" | "head";
  /** The space the tool takes, from the end it turns outward, as up to five round lengths, and the free space it needs around and behind it. */
  readonly tool?: { readonly name?: string; readonly source?: { readonly basis: "manufacturer_data" | "shop_envelope" | "synthetic_example"; readonly document: string; readonly revision: string }; readonly steps?: readonly { readonly diameter: Measure; readonly length: Measure }[]; readonly radialClearance?: Measure; readonly axialClearance?: Measure };
  /** Which steel is up when these bolts go in. Without it, other steel in the way reads NOT CHECKED, since no erection sequence is assumed. */
  readonly steelInPlace?: "whole_job" | "this_joint";
}

/** One single-plate design. Every size is needed before a joint is ready. What is left out is listed, never assumed. */
export interface SinglePlateSpecification {
  /** `single_plate`, or one of the other kinds below. Any kind that is not covered makes its joints `unsupported`. */
  readonly kind: "single_plate" | (string & {});
  readonly support?: "column_flange" | "column_web" | "column_wall" | "girder_web";
  /** `top` cuts the beam's top corner away at a girder's web and needs the three sizes below. No other cope is covered. */
  readonly cope?: "none" | "top";
  /** In from the beam's own end. */
  readonly copeLength?: Measure;
  /** Down from the beam's top. */
  readonly copeDepth?: Measure;
  /** Of the cope's inside corner. */
  readonly copeRadius?: Measure;
  /** The document the sizes come from and its revision, never a person. */
  readonly design?: { readonly basis: "external_design" | "synthetic_example"; readonly document: string; readonly revision: string };
  readonly plateThickness?: Measure;
  /** Out from the face the plate is welded to. */
  readonly plateWidth?: Measure;
  readonly plateHeight?: Measure;
  readonly plateGrade?: string;
  readonly plateTopBelowBeamTop?: Measure;
  readonly boltDiameter?: Measure;
  readonly holeDiameter?: Measure;
  readonly boltGrade?: string;
  readonly boltLength?: Measure;
  readonly boltRows?: number;
  readonly boltPitch?: Measure;
  /** From the plate's top and bottom edges to the nearest bolt. */
  readonly boltVerticalEdge?: Measure;
  /** From the face the plate is welded to, to the bolts. */
  readonly boltLineFromSupport?: Measure;
  readonly firstBoltBelowBeamTop?: Measure;
  readonly weldType?: "fillet_both_sides";
  readonly weldSize?: Measure;
  /** From the support's nearest steel to the beam's end: a column's flange, or the tips of the flanges beside a web. */
  readonly beamEndGap?: Measure;
  /** What the design says of the fasteners beside their size. Anything left out is printed as not stated and listed. */
  readonly fastening?: {
    readonly holeType?: "standard" | "oversize"; readonly nutsPerBolt?: number; readonly nutGrade?: string; readonly washersPerBolt?: number; readonly washerGrade?: string;
    /** Which side the washer is on, and how the bolts are tightened, in the document's words. */
    readonly washerPlace?: string; readonly installation?: string;
    /** What the check of the room to put the bolts in and tighten them needs. Without it every joint reads NOT CHECKED. */
    readonly access?: BoltAccess;
  };
}

/** What every bolted connection beside a single plate states. No size is worked out from a load, and none has a default. */
export interface BoltedConnectionDesign {
  /** The document the sizes come from and its revision, never a person. */
  readonly design?: { readonly basis: "external_design" | "synthetic_example"; readonly document: string; readonly revision: string };
  readonly boltDiameter?: Measure; readonly holeDiameter?: Measure; readonly boltGrade?: string;
  readonly fastening?: SinglePlateSpecification["fastening"];
}
/** A plate welded square across a beam's end in the shop and bolted to a column in the field, two bolts to a row. */
export interface EndPlateSpecification extends BoltedConnectionDesign {
  readonly kind: "end_plate"; readonly support?: "column_flange" | "column_web";
  readonly plateThickness?: Measure; readonly plateWidth?: Measure; readonly plateHeight?: Measure; readonly plateGrade?: string;
  /** How far the plate stands above the beam's top. It hangs below the bottom by whatever is left of its height. */
  readonly plateAboveBeam?: Measure;
  readonly boltLength?: Measure; readonly boltRows?: number; readonly boltPitch?: Measure; readonly boltGauge?: Measure;
  /** Has to equal the space below the last row, the one arrangement covered. */
  readonly firstRowBelowPlateTop?: Measure;
  readonly weldType?: "fillet_all_around"; readonly weldSize?: Measure;
}
/** Two angles bolted to a beam's web in the shop, one on each side, and to a support in the field. */
export interface ClipAngleSpecification extends BoltedConnectionDesign {
  readonly kind: "clip_angles"; readonly support?: "column_flange" | "column_web" | "girder_web";
  readonly angle?: { readonly name: string; readonly legOnBeam: Measure; readonly legOnSupport: Measure; readonly thickness: Measure; /** Of the curve between the legs. */ readonly rootRadius: Measure };
  readonly angleGrade?: string;
  /** Has to equal its rows, pitch and two vertical edges. */
  readonly angleLength?: Measure;
  readonly angleTopBelowBeamTop?: Measure; readonly boltRows?: number; readonly boltPitch?: Measure; readonly boltVerticalEdge?: Measure;
  /** From the support's face to the bolts in the beam. */
  readonly beamBoltsFromSupport?: Measure;
  /** From the beam's web to the bolts in the support. */
  readonly supportBoltsFromWeb?: Measure;
  readonly beamBoltLength?: Measure; readonly supportBoltLength?: Measure; readonly beamEndGap?: Measure;
}
/** A plate on each flange with a single plate on the web, welded to a column's flange in the shop and bolted to the beam in the field. */
export interface MomentPlateSpecification extends BoltedConnectionDesign {
  readonly kind: "moment_plates"; readonly support?: "column_flange";
  /** The `single_plate` in the same `specifications` that joins the web. */
  readonly webSpecification?: string;
  readonly plateThickness?: Measure; readonly plateWidth?: Measure;
  /** Out from the column's flange. */
  readonly plateLength?: Measure;
  readonly plateGrade?: string; readonly boltLength?: Measure;
  /** Along the beam, in two lines. */
  readonly boltRows?: number;
  readonly boltPitch?: Measure; readonly boltGauge?: Measure; readonly firstBoltFromBeamEnd?: Measure; readonly boltEndEdge?: Measure;
  readonly weldType?: "fillet_both_sides"; readonly weldSize?: Measure;
}
/** Two pieces of one section end to end, with a plate on each flange and one on each side of the web, all bolted in the field. It goes in `splices`. */
export interface SplicePlateSpecification extends BoltedConnectionDesign {
  readonly kind: "splice_plates";
  /** Between the two ends. Zero where they bear. */
  readonly endGap?: Measure;
  readonly plateGrade?: string;
  /** Each length has to equal the gap, edges and pitches it is made of. Rows are on each side of the joint. */
  readonly flangePlateThickness?: Measure; readonly flangePlateWidth?: Measure; readonly flangePlateLength?: Measure;
  readonly flangeBoltRows?: number; readonly flangeBoltPitch?: Measure; readonly flangeBoltGauge?: Measure; readonly flangeBoltEdge?: Measure; readonly flangeBoltLength?: Measure;
  readonly webPlateThickness?: Measure; readonly webPlateHeight?: Measure; readonly webPlateLength?: Measure;
  readonly webBoltRows?: number; readonly webBoltColumns?: number; readonly webBoltPitch?: Measure; readonly webBoltColumnPitch?: Measure; readonly webBoltEdge?: Measure; readonly webBoltLength?: Measure;
}

/** A base plate under a column, with four rods set in concrete by others. */
export interface BasePlateSpecification {
  readonly kind: "base_plate";
  readonly design?: { readonly basis: "external_design" | "synthetic_example"; readonly document: string; readonly revision: string };
  /** What the foot of the column in the model is. With `plate_underside` the shaft is cut back by the plate's thickness. */
  readonly modelFoot?: "plate_underside" | "plate_top";
  readonly plateThickness?: Measure;
  /** Along the column's depth. */
  readonly plateLength?: Measure;
  /** Across the column's flanges. */
  readonly plateWidth?: Measure;
  readonly plateGrade?: string;
  readonly holeDiameter?: Measure;
  readonly rodDiameter?: Measure;
  readonly rodGrade?: string;
  readonly rodSpacingAlongDepth?: Measure;
  readonly rodSpacingAcross?: Measure;
  /** Above the top of the plate. */
  readonly rodProjection?: Measure;
  /** Below the underside of the grout. */
  readonly rodEmbedment?: Measure;
  readonly groutThickness?: Measure;
  /** A square plate washer on each rod, shipped loose. */
  readonly washerSize?: Measure;
  readonly washerThickness?: Measure;
  readonly washerHole?: Measure;
  readonly weldType?: "fillet_all_around";
  readonly weldSize?: Measure;
  /** What the design says of the rods beside their size. Anything left out is printed as not stated and listed. */
  readonly rodHardware?: { readonly nutsPerRod?: number; /** Of these, how many go under the plate, to level it. */ readonly nutsUnderPlate?: number; readonly nutGrade?: string; /** How the plate is set and leveled, in the document's words. */ readonly setting?: string };
}

/** The `job-record.json` of the last ZIP, whole and unchanged. */
export type SteelFrameJobRecord = Readonly<Record<string, unknown>>;

export interface SteelFrameJob {
  /** Beams and columns, 250 at most. Their place, section and grade come from the model. */
  readonly members: readonly string[];
  /** The designs somebody supplied, by name. */
  readonly specifications?: Readonly<Record<string, SinglePlateSpecification | EndPlateSpecification | ClipAngleSpecification | MomentPlateSpecification | SplicePlateSpecification | BasePlateSpecification>>;
  /** Which design goes at which beam end. Leave it out and the report lists every joint and what it needs. */
  readonly joints?: readonly { readonly beam: string; readonly end: "start" | "end"; readonly specification: string }[];
  /** Which two members a `splice_plates` design joins end to end. */
  readonly splices?: readonly { readonly members: readonly [string, string]; readonly specification: string }[];
  /** The shop's own preferences and where they come from. They never override a design's size. */
  readonly fabricator?: {
    readonly source?: string;
    /** The side of the beam's web the plate is on, for someone at the support looking along the beam. */
    readonly plateSide?: "left_from_support" | "right_from_support";
    readonly drawingUnits?: "feet_inches" | "millimeters";
    readonly paper?: "ARCH-D" | "ANSI-B" | "ANSI-C" | "ANSI-D" | "A3" | "A2";
  };
  /**
   * Members that are no wide flange from Mutiny's catalog need no more than an outline and a label: a channel, angle, tube or made-up wide
   * flange drawn with its rounded corners is read from the model. This adds what a model lacks.
   */
  readonly shapes?: {
    /** A steel catalogue in Mutiny's own format, with only the rows this job uses. It gives a labelled shape its published weight and the curves its outline lacks, and has to agree with the outline. */
    readonly catalogue?: unknown;
    /** A name for a member whose own record has none, by its ID. */
    readonly members?: Readonly<Record<string, string>>;
    /** Which wall a tube named only by its designation is made with. */
    readonly tubeWall?: "design" | "nominal";
  };
  /** Beams made with plain ends, whose connections are not in this job. The report says so. */
  readonly plainEnds?: readonly string[];
  /** `in_this_job` needs a base plate in `bases` for every column. `not_in_this_job` leaves every column's base detail out and says so. */
  readonly columnBases?: "in_this_job" | "not_in_this_job";
  /** Which base plate goes under which column. */
  readonly bases?: readonly { readonly column: string; readonly specification: string }[];
  /** What the model does not know, for the title block of every sheet. Left out, a cell reads NOT STATED. Nobody can be named as having checked or approved. */
  readonly titleBlock?: { readonly project?: string; readonly job?: string; readonly drawnBy?: string };
  /** The revision these files are given out as. Marks are then kept, and the ZIP carries `job-record.json` for the next issue. */
  readonly issue?: { readonly revision: string; readonly date: string; readonly note: string };
  /** The name the model keeps this job's issues under, such as `"Frame 1"`. The export then adds one edit that saves this issue in the model, and goes on from the last one by itself. Needs `issue`, `"struct.fabrication_issue"` in `reads.kinds`, and steel that is already saved. */
  readonly keepAs?: string;
  /** Only for a job with no issue in the model yet: the record from the last ZIP. Marks stay with their steel, an unchanged sheet keeps its revision, and the report says what changed. */
  readonly previous?: SteelFrameJobRecord;
  /** Needed only where the model states no grade. One that disagrees with the model is refused. */
  readonly beamGrade?: string;
  readonly columnGrade?: string;
}
export interface SteelFrameExport extends SteelFrameJob {
  /**
   * `validated_job` writes nothing until every joint is ready and room for its bolts reads PASS. NOT CHECKED stops it as much as FAIL does.
   * `complete_job` needs every joint ready, and is a preview. `ready_pieces` leaves out every member at a joint that is not, and says PARTIAL.
   * A preview says on every sheet where room for bolts is not checked. None of the three is release for fabrication.
   */
  readonly output: "validated_job" | "complete_job" | "ready_pieces";
  readonly label?: string;
  readonly fileName?: string;
}

/** `correct` counts those with nothing wrong. Files are made only where all three are the same. */
export interface SteelFrameCoverage { readonly what: string; readonly expected: number; readonly inFile: number; readonly correct: number }
export interface SteelFrameFabricationReport {
  readonly status: "NOT FOR FABRICATION";
  readonly note: string;
  /** True when every joint and member is ready. */
  readonly complete: boolean;
  /** `validated` only from a `validated_job`, and only of the room for its bolts. */
  readonly purpose: "preview" | "validated";
  /** The worst answer of any joint, and every joint that is not a PASS with what it lacks. Null where nothing is bolted. */
  readonly boltRoom: { readonly result: "PASS" | "FAIL" | "NOT CHECKED" | null; readonly joints: number; readonly open: readonly { readonly joint: string; readonly result: "PASS" | "FAIL" | "NOT CHECKED"; readonly says: readonly string[] }[] };
  /** Inputs the whole job still needs. */
  readonly missing: readonly string[];
  /** Three separate statements: whether its geometry can be made, what the design's document is, and that nothing is released. */
  readonly joints: readonly {
    /** The beam and its end, such as `B1:start`. */
    readonly id: string; readonly beam: string; readonly end: "start" | "end"; readonly support: string | null; readonly position: string | null; readonly specification: string | null;
    readonly geometry: "ready" | "missing_input" | "unsupported" | "blocked"; readonly engineering: string; readonly release: "not_released"; readonly reasons: readonly string[];
    /** Whether the bolts have room to go in and be tightened, for the stated sizes only. A FAIL makes the joint `blocked`. Null until the joint has its geometry. */
    readonly boltAccess: {
      readonly result: "PASS" | "FAIL" | "NOT CHECKED"; readonly scenario: string; readonly method: string | null; readonly envelope: string | null;
      /** The worst bolt's answer to each question. Room is in mm. */
      readonly answers: readonly { readonly question: "fit" | "entry" | "nut" | "tool"; readonly bolt: number; readonly result: "PASS" | "FAIL" | "NOT CHECKED"; readonly why: string; readonly radial: { readonly required: number; readonly available: number; readonly atLeast: boolean } | null; readonly axial: { readonly required: number; readonly available: number; readonly atLeast: boolean } | null; readonly part: string | null; readonly side: "plate" | "beam_web" | null; readonly next: string | null }[];
    } | null;
  }[];
  readonly members: readonly { readonly id: string; readonly name: string; readonly state: "included" | "withheld"; readonly reasons: readonly string[] }[];
  /** Without an issue, marks are provisional: they can change the next time the files are made. */
  readonly pieces: readonly { readonly provisionalMark: string; readonly piece: string; readonly profile: string; readonly grade: string; readonly quantity: number; readonly lengthMm: number; readonly weightKg: number }[];
  readonly assemblies: readonly { readonly provisionalMark: string; readonly pieces: readonly string[]; readonly quantity: number; readonly weightKg: number }[];
  readonly bases: readonly { readonly id: string; readonly column: string; readonly specification: string | null; readonly geometry: "ready" | "missing_input" | "unsupported"; readonly engineering: string; readonly release: "not_released"; readonly reasons: readonly string[] }[];
  readonly totals: { readonly pieces: number; readonly weightKg: number; readonly bolts: number; readonly anchorRods: number; readonly holes: number; readonly weldLengthMm: number };
  /** Every drawing with its number, revision and file. */
  readonly drawings: readonly { readonly number: string; readonly title: string; readonly kind: string; readonly revision: string; readonly date: string; readonly state: string; readonly file: string; /** The main view's scale and its share of the sheet's drawing room, measured on the PDF. */ readonly layout: { readonly scale: string; readonly width: number; readonly height: number; readonly verdict: string } }[];
  /** What a person has to know before using the files, each named by what it is about. */
  readonly exceptions: readonly { readonly kind: string; readonly about: string; readonly says: string }[];
  /** With `previous`: what is different from the files given out before. Otherwise null. */
  readonly changes: {
    readonly from: string; readonly to: string;
    readonly members: readonly { readonly id: string; readonly change: "new" | "changed" | "unchanged" | "removed"; readonly what: readonly string[] }[];
    readonly marks: readonly { readonly mark: string; readonly change: "new" | "changed" | "unchanged" | "removed"; readonly what: readonly string[] }[];
    /** Joints whose bolts have another answer, or other room around them, than before. */
    readonly boltAccess: readonly { readonly joint: string; readonly from: string; readonly to: string }[];
    readonly files: readonly { readonly name: string; readonly change: "new" | "changed" | "unchanged" | "removed"; readonly revision: string | null; readonly previous: string | null }[];
  } | null;
  readonly checks: readonly { readonly check: string; readonly passed: true }[];
  /** What the 3D model file holds against what the job calls for, each counted, and every relation left out of it with what it lacks. Null without files. */
  readonly modelFile: { readonly scope: string; readonly entities: readonly SteelFrameCoverage[]; readonly relations: readonly SteelFrameCoverage[]; readonly open: readonly SteelFrameOpenRelation[] } | null;
  readonly warnings: readonly string[];
  /** What nobody has checked. Read it to the person before they use the files. */
  readonly notCovered: readonly string[];
  readonly files: readonly string[];
}

const JOB_KEYS = { members: true, specifications: true, joints: true, splices: true, fabricator: true, shapes: true, plainEnds: true, columnBases: true, bases: true, titleBlock: true, issue: true, previous: true, keepAs: true, beamGrade: true, columnGrade: true } as const;
const FRAME_KEYS = knownOptionKeys<SteelFrameJob>(JOB_KEYS), FRAME_EXPORT_KEYS = knownOptionKeys<SteelFrameExport>({ ...JOB_KEYS, output: true, label: true, fileName: true });
const { issue: _issue, previous: _previous, keepAs: _keepAs, ...KEPT } = JOB_KEYS;
const KEPT_KEYS = knownOptionKeys<Omit<SteelFrameJob, "issue" | "previous" | "keepAs">>(KEPT);
const FRAME_LENGTHS = new Set(["plateThickness", "plateWidth", "plateHeight", "plateTopBelowBeamTop", "boltDiameter", "holeDiameter", "boltLength", "boltPitch", "boltVerticalEdge", "boltLineFromSupport", "firstBoltBelowBeamTop", "weldSize", "beamEndGap", "copeLength", "copeDepth", "copeRadius",
  "plateLength", "rodDiameter", "rodSpacingAlongDepth", "rodSpacingAcross", "rodProjection", "rodEmbedment", "groutThickness", "washerSize", "washerThickness", "washerHole",
  "plateAboveBeam", "boltGauge", "firstRowBelowPlateTop", "angleLength", "angleTopBelowBeamTop", "beamBoltsFromSupport", "supportBoltsFromWeb", "beamBoltLength", "supportBoltLength", "firstBoltFromBeamEnd", "boltEndEdge",
  "endGap", "flangePlateThickness", "flangePlateWidth", "flangePlateLength", "flangeBoltPitch", "flangeBoltGauge", "flangeBoltEdge", "flangeBoltLength", "webPlateThickness", "webPlateHeight", "webPlateLength", "webBoltPitch", "webBoltColumnPitch", "webBoltEdge", "webBoltLength"]);
const ANGLE_LENGTHS = new Set(["legOnBeam", "legOnSupport", "thickness", "rootRadius"]);
const FRAME_CHECK = "structural.checkSteelFrameFabrication", FRAME_EXPORT = "structural.exportSteelFrameFabrication", FRAME_TARGET = "struct.steel_frame_fabrication";

const isLength = (v: unknown): v is Measure => typeof v === "object" && v !== null && "kind" in v && v.kind === "length";
const ACCESS_LENGTHS = new Set(["headAcross", "headHeight", "nutAcross", "nutHeight", "washerAcross", "washerThickness", "insertClearance", "diameter", "length", "radialClearance", "axialClearance"]);
/** A bolt's hardware and tool, or an angle, in millimeters, however deep a size stands. */
function inMm(value: unknown, where: string, lengths: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map((v, i) => inMm(v, `${where}[${i}]`, lengths));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([key, v]) => {
    if (!lengths.has(key)) return [key, inMm(v, `${where}.${key}`, lengths)];
    if (!isLength(v)) throw new ScriptRunError(`${where}.${key} is a length, e.g. units.in(1.5).`);
    return [key, Number(measureIn(v, "mm").toFixed(6))];
  }));
}
/** The job as plain data in millimeters. What was left out stays left out. */
function frameInput(job: SteelFrameJob, call: string) {
  const specifications = Object.fromEntries(Object.entries(job.specifications ?? {}).map(([name, spec]) => [name, Object.fromEntries(Object.entries<unknown>({ ...spec }).filter(([, v]) => v !== undefined).map(([key, value]) => {
    if (key === "fastening" && typeof value === "object" && value !== null && "access" in value) return [key, { ...value, access: inMm(value.access, `${call}: specifications.${name}.fastening.access`, ACCESS_LENGTHS) }];
    if (key === "angle") return [key, inMm(value, `${call}: specifications.${name}.angle`, ANGLE_LENGTHS)];
    if (!FRAME_LENGTHS.has(key)) return [key, value];
    if (!isLength(value)) throw new ScriptRunError(`${call}: specifications.${name}.${key} is a length, e.g. units.in(3).`);
    return [key, Number(measureIn(value, "mm").toFixed(6))];
  }))]));
  return {
    members: job.members, specifications, joints: job.joints ?? [], fabricator: job.fabricator ?? {},
    ...(job.splices === undefined ? {} : { splices: job.splices }), ...(job.shapes === undefined ? {} : { shapes: job.shapes }), ...(job.plainEnds === undefined ? {} : { plainEnds: job.plainEnds }),
    ...(job.columnBases === undefined ? {} : { columnBases: job.columnBases }), ...(job.bases === undefined ? {} : { bases: job.bases }),
    ...(job.titleBlock === undefined ? {} : { titleBlock: job.titleBlock }), ...(job.issue === undefined ? {} : { issue: job.issue }), ...(job.previous === undefined ? {} : { previous: job.previous }), ...(job.keepAs === undefined ? {} : { keepAs: job.keepAs }),
    ...(job.beamGrade === undefined ? {} : { beamGrade: job.beamGrade }), ...(job.columnGrade === undefined ? {} : { columnGrade: job.columnGrade }),
  };
}

/** An export's options hold short text only, so the request goes as JSON in plain letters, cut into pieces. */
function inPieces(input: unknown): Record<string, string[]> {
  const text = JSON.stringify(input).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`), pieces = text.match(/.{1,200}/g) ?? [];
  if (pieces.length > 3200) throw new ScriptRunError(`${FRAME_EXPORT}: this job and its record are too long for one export. Split the frame into more jobs, and give shapes.catalogue only the rows it uses.`);
  return Object.fromEntries(Array.from({ length: Math.ceil(pieces.length / 100) }, (_, i) => [`request${i + 1}`, pieces.slice(i * 100, (i + 1) * 100)]));
}

/** The checked report, and apart from it the edit that keeps a new issue in the model. */
function readFrame(ctx: ScriptContext, input: unknown): { readonly report: SteelFrameFabricationReport; readonly keep: Command | null } {
  const { keep, ...report } = ctx.read<SteelFrameFabricationReport & { readonly keep: Command | null }>(FRAME_TARGET, input);
  return { report, keep };
}

/** A job the model keeps for its 3D fabrication view. */
export interface SteelFrameKeptJob { readonly id: string; readonly name: string; readonly members: readonly string[]; readonly specifications: readonly string[] }
const FRAME_SAVE = "structural.saveSteelFrameJob", FRAME_JOBS_TARGET = "struct.steel_frame_jobs";
export function steelFrameJobs(ctx: ScriptContext): readonly SteelFrameKeptJob[] {
  return ctx.read<{ readonly jobs: readonly SteelFrameKeptJob[] }>(FRAME_JOBS_TARGET, {}).jobs;
}
/** One edit that keeps a job in the model under a name, or changes the one of that name. */
export function saveSteelFrameJob(ctx: ScriptContext, name: string, job: Omit<SteelFrameJob, "issue" | "previous" | "keepAs">): void {
  assertKnownOptions(job, KEPT_KEYS, FRAME_SAVE);
  ctx.edit(ctx.read<{ readonly edit: Command }>(FRAME_JOBS_TARGET, { save: { name, request: frameInput(job, FRAME_SAVE) } }).edit);
}
export function removeSteelFrameJob(ctx: ScriptContext, name: string): void {
  ctx.edit(ctx.read<{ readonly edit: Command }>(FRAME_JOBS_TARGET, { remove: name }).edit);
}

/** The issues of a job that the model keeps, oldest first: what each gave out, and from which model revision. */
export interface SteelFrameIssue {
  readonly id: string; readonly revision: string; readonly date: string; readonly note: string; readonly modelRevision: number;
  /** What it was given out as. Null for an issue made before this was kept: it is not validated. */
  readonly purpose: "preview" | "validated" | null;
  /** Every drawing as it stood at that issue, with its own revision. */
  readonly drawings: readonly { readonly number: string; readonly revision: string; readonly date: string }[];
  /** Every member with the marks it had. */
  readonly members: readonly { readonly id: string; readonly mark: string; readonly assembly: string }[];
  readonly files: readonly { readonly name: string; readonly revision: string; readonly sha384: string }[];
}
export function steelFrameIssues(ctx: ScriptContext, keepAs: string): readonly SteelFrameIssue[] {
  return ctx.read<{ readonly issues: readonly SteelFrameIssue[] }>("struct.steel_frame_issues", { keepAs }).issues;
}

/** One piece, bolt, weld, hole, assembly or connection of a job, under the ID Mutiny gives it everywhere. */
export interface SteelFrameThing {
  readonly id: string; readonly kind: string; readonly state: "included" | "withheld"; readonly reasons: readonly string[];
  /** In the fabrication IFC file. Nothing for what is withheld. */
  readonly ifc: { readonly entity: string; readonly globalId: string } | null;
  /** The model elements it comes from: a member itself, or the two its connection is between. */
  readonly elements: readonly string[];
  /** A member's GlobalId in the design model's own IFC file. It is never the one above. A `derived` one holds where that file's project has the model's ID. */
  readonly design: { readonly globalId: string; readonly basis: "imported" | "element_id" | "derived" } | null;
  readonly connection: string | null; readonly assembly: string | null;
  /** The pieces it holds together, is cut in or is made of. */
  readonly of: readonly string[];
  /** Provisional. It and the drawing numbers can change from one issue to the next. The ID does not. */
  readonly mark: string | null; readonly drawings: readonly string[]; readonly machineFiles: readonly string[];
  /** Digests of what it is and where it is. One that is the same in two issues was not changed. */
  readonly shape: string | null; readonly material: string | null; readonly place: string | null;
}
export interface SteelFrameRelation { readonly id: string; readonly globalId: string; readonly kind: string; readonly relating: string; readonly related: string; readonly by: readonly string[] }
export interface SteelFrameOpenRelation { readonly id: string; readonly kind: string; readonly missing: readonly string[]; readonly why: string }
export interface SteelFrameIdentityMap {
  readonly status: "NOT FOR FABRICATION"; readonly model: { readonly id: string; readonly revision: number }; readonly complete: boolean; readonly issue: { readonly revision: string; readonly date: string; readonly note: string } | null;
  readonly things: readonly SteelFrameThing[]; readonly relations: readonly SteelFrameRelation[];
  /** Relations that are not in the file, with what each lacks. */
  readonly open: readonly SteelFrameOpenRelation[]; readonly loose: readonly { readonly id: string; readonly why: string }[];
  readonly drawings: readonly { readonly number: string; readonly revision: string; readonly title: string; readonly file: string }[];
}
export interface SteelFrameTrace {
  readonly thing: SteelFrameThing; readonly sources: readonly SteelFrameThing[];
  readonly assembly: SteelFrameThing | null; readonly holds: readonly SteelFrameThing[]; /** Why it is in no assembly. */ readonly loose: string | null;
  readonly connections: readonly { readonly id: string; readonly kind: string; readonly to: readonly string[]; readonly parts: readonly string[]; readonly fasteners: readonly string[]; readonly welds: readonly string[] }[];
  readonly relations: readonly SteelFrameRelation[]; readonly open: readonly SteelFrameOpenRelation[]; readonly drawings: SteelFrameIdentityMap["drawings"]; readonly issue: SteelFrameIdentityMap["issue"]; readonly model: SteelFrameIdentityMap["model"];
}
const FRAME_IDENTITY_TARGET = "struct.steel_frame_identity", FRAME_TRACE = "structural.traceSteelFrame", FRAME_IDENTITY = "structural.steelFrameIdentity";
/** Every thing of a job with its model element, GlobalId, assembly, marks, drawings and files. */
export function steelFrameIdentity(ctx: ScriptContext, job: SteelFrameJob): SteelFrameIdentityMap {
  assertKnownOptions(job, FRAME_KEYS, FRAME_IDENTITY);
  return ctx.read<{ readonly map: SteelFrameIdentityMap }>(FRAME_IDENTITY_TARGET, frameInput(job, FRAME_IDENTITY)).map;
}
/** Follows one thing both ways, by its Mutiny ID or a GlobalId of either IFC file. */
export function traceSteelFrame(ctx: ScriptContext, job: SteelFrameJob, about: string): SteelFrameTrace {
  assertKnownOptions(job, FRAME_KEYS, FRAME_TRACE);
  if (typeof about !== "string" || !about) throw new ScriptRunError(`${FRAME_TRACE}: say what to follow, by its ID or GlobalId.`);
  return ctx.read<{ readonly trace: SteelFrameTrace }>(FRAME_IDENTITY_TARGET, { ...frameInput(job, FRAME_TRACE), about }).trace;
}

export function checkSteelFrameFabrication(ctx: ScriptContext, job: SteelFrameJob): SteelFrameFabricationReport {
  assertKnownOptions(job, FRAME_KEYS, FRAME_CHECK);
  return readFrame(ctx, frameInput(job, FRAME_CHECK)).report;
}

export function exportSteelFrameFabrication(ctx: ScriptContext, spec: SteelFrameExport): SteelFrameFabricationReport {
  assertKnownOptions(spec, FRAME_EXPORT_KEYS, FRAME_EXPORT);
  if (spec.output !== "validated_job" && spec.output !== "complete_job" && spec.output !== "ready_pieces") throw new ScriptRunError(`${FRAME_EXPORT}: say output: "validated_job", "complete_job", or "ready_pieces" to leave out what is not ready.`);
  const input = { ...frameInput(spec, FRAME_EXPORT), output: spec.output };
  // The read makes and checks every file, so a job that can't be written fails here and leaves no export behind.
  const { report, keep } = readFrame(ctx, input), partial = report.complete ? "" : " PARTIAL";
  if (keep) ctx.edit(keep);
  ctx.export({
    target: FRAME_TARGET, scope: { kind: "elements", ids: [...spec.members] }, options: inPieces(input),
    label: `NOT FOR FABRICATION${partial}: ${spec.label?.trim() || "steel frame files"}`.slice(0, 160),
    fileName: zipName(spec.fileName, "steel-frame", partial ? "PARTIAL_" : ""),
  });
  return report;
}

export const steelFabrication = { exportShearPlateFabrication, checkSteelFrameFabrication, exportSteelFrameFabrication, steelFrameIssues, steelFrameIdentity, traceSteelFrame, saveSteelFrameJob, steelFrameJobs, removeSteelFrameJob };
