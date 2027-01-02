// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { FABRICATION_TEXT, PLATE_SIZES, plateProblems, schemaProblems, SHEAR_PLATE_PAPERS, SHEAR_PLATE_UNITS, type PlateSizes, type ShearPlateUnits } from "./request";
import { fineLengthText, type UnitSystem } from "@permitzip/bim-kernel";
import { JOB_RECORD, type JobRecord } from "./frame-record";
import { loadSteelCatalogue, type SteelCatalogue } from "../steel-catalogue/catalogue";
import { absent, DESIGN, FASTENING, size, unprintable } from "./fastening";
import { LINK_KINDS, readLink, type LinkSpecification, type LinkState } from "./link-request";
import { TUBE_WALLS, type JobShapes } from "./section-profile";

/**
 * What a frame fabrication job is asked for: the members, the connection designs somebody supplied, which design goes at
 * which beam end, the base plate under each column, and the shop's own preferences. The members come from the model and
 * the rest is stated here. A missing input is listed so it can be supplied. A wrong or contradictory one is refused.
 * Nothing has a default. Millimeters.
 */
export const JOB_MEMBER_LIMIT = 250;
export const JOINT_POSITIONS = ["column_flange", "column_web", "column_wall", "girder_web"] as const;
export type JointPosition = (typeof JOINT_POSITIONS)[number];
export type BeamEnd = "start" | "end";
export const PLATE_SIDES = ["left_from_support", "right_from_support"] as const;
/** `validated_job` is a complete job whose bolts all have room as stated. The other two are previews and say what is still open. */
export const OUTPUT_MODES = ["validated_job", "complete_job", "ready_pieces"] as const;
export type OutputMode = (typeof OUTPUT_MODES)[number];

/** How the bolts of a joint are put in. Every line is the design's to state. What it leaves out is printed as not stated and listed. */
export interface Fastening {
  readonly holeType?: "standard" | "oversize" | undefined; readonly nutsPerBolt?: number | undefined; readonly nutGrade?: string | undefined;
  readonly washersPerBolt?: number | undefined; readonly washerGrade?: string | undefined;
  /** Where the washer goes, and how the bolt is tightened, in the document's own words. */
  readonly washerPlace?: string | undefined; readonly installation?: string | undefined;
  readonly access?: BoltAccess | undefined;
}
export const TOOL_BASES = ["manufacturer_data", "shop_envelope", "synthetic_example"] as const;
/** The room a tool takes: round spaces one behind the other, out from what it sits on, and the clearance wanted around and behind them. */
export interface ToolEnvelope {
  /** Only with the maker's own data. */
  readonly name?: string | undefined;
  readonly source: { readonly basis: (typeof TOOL_BASES)[number]; readonly document: string; readonly revision: string };
  readonly steps: readonly { readonly diameter: number; readonly length: number }[];
  readonly radialClearance: number; readonly axialClearance: number;
}
/** What the room around a bolt is checked for: the real sizes of its parts, the sides it is worked from, and the tool. Nothing here has a default. */
export interface BoltAccess {
  /** The side the bolt is pushed in from, where its head ends up. */
  readonly headSide?: "plate" | "beam_web" | undefined;
  /** Across the corners, so whichever way a head or nut turns. */
  readonly headAcross?: number | undefined; readonly headHeight?: number | undefined; readonly nutAcross?: number | undefined; readonly nutHeight?: number | undefined;
  readonly washerAcross?: number | undefined; readonly washerThickness?: number | undefined;
  /** Free space wanted around and behind the bolt, nut and washers while they go in. */
  readonly insertClearance?: number | undefined;
  /** Which end the tool turns. */
  readonly turned?: "nut" | "head" | undefined;
  readonly tool?: ToolEnvelope | undefined;
  /** Which of the job's steel is up when these bolts are put in and tightened. */
  readonly steelInPlace?: "whole_job" | "this_joint" | undefined;
}
/** The nuts on each anchor rod, and how the plate is set and leveled. The plate washers are part of the base itself. */
export interface RodHardware { readonly nutsPerRod?: number | undefined; /** Of these, how many go under the plate, to level it. */ readonly nutsUnderPlate?: number | undefined; readonly nutGrade?: string | undefined; readonly setting?: string | undefined }
/** Who the sizes come from. A document and its revision, never a person. */
export interface DesignSource { readonly basis: "external_design" | "synthetic_example"; readonly document: string; readonly revision: string }
export interface PlateSpecification extends PlateSizes {
  readonly kind: "single_plate"; readonly support: JointPosition; readonly cope: "none" | "top"; readonly design: DesignSource;
  /** What is cut out of the beam's top corner: in from the beam's own end, down from its top, and the radius of the inside corner. */
  readonly copeLength?: number; readonly copeDepth?: number; readonly copeRadius?: number;
  /** From the face the plate is welded to, to the bolts. */
  readonly boltLineFromSupport: number;
  readonly fastening?: Fastening | undefined;
}
export const MODEL_FEET = ["plate_underside", "plate_top"] as const;
/** A base plate under a column, with four rods set in concrete by others. */
export interface BaseSpecification {
  readonly kind: "base_plate"; readonly design: DesignSource;
  /** What the foot of the column in the model is: the underside of the plate, or its top. */
  readonly modelFoot: (typeof MODEL_FEET)[number];
  readonly plateThickness: number;
  /** Along the column's depth, and across its flanges. */
  readonly plateLength: number; readonly plateWidth: number;
  readonly plateGrade: string; readonly holeDiameter: number;
  readonly rodDiameter: number; readonly rodGrade: string; readonly rodSpacingAlongDepth: number; readonly rodSpacingAcross: number;
  /** Above the top of the plate, and below the underside of the grout. */
  readonly rodProjection: number; readonly rodEmbedment: number;
  readonly groutThickness: number;
  /** A square plate washer on each rod, shipped loose. */
  readonly washerSize: number; readonly washerThickness: number; readonly washerHole: number;
  readonly weldType: "fillet_all_around"; readonly weldSize: number;
  readonly rodHardware?: RodHardware | undefined;
}
export interface JobIssue { readonly revision: string; readonly date: string; readonly note: string }
export interface FabricatorPreferences {
  /** Where the preferences come from. */
  readonly source: string;
  /** Which side of the beam's web the plate is on, for someone at the support looking along the beam. */
  readonly plateSide: (typeof PLATE_SIDES)[number];
  readonly drawingUnits: ShearPlateUnits; readonly paper: (typeof SHEAR_PLATE_PAPERS)[number];
}
/** What the title blocks say that no model or file knows. Left out, a cell reads NOT STATED. */
export interface TitleBlock { readonly project?: string | undefined; readonly job?: string | undefined; readonly drawnBy?: string | undefined }
/** A named design, as far as it can be used: complete, short of some inputs, or of a kind that is not covered. */
export type SpecificationState = { readonly name: string; readonly support?: JointPosition | undefined } & (
  | { readonly status: "ready"; readonly support: JointPosition; readonly value: PlateSpecification }
  | Unready);
export type BaseState = { readonly name: string } & ({ readonly status: "ready"; readonly value: BaseSpecification } | Unready);
type Unready =
  | { readonly status: "missing_input"; readonly missing: readonly string[] }
  | { readonly status: "unsupported"; readonly reason: string };
export interface FrameJob {
  readonly members: readonly string[];
  readonly specifications: ReadonlyMap<string, SpecificationState>;
  readonly baseSpecifications: ReadonlyMap<string, BaseState>;
  /** Designs of every other kind, by name. */
  readonly links: ReadonlyMap<string, LinkState>;
  /** Members joined end to end, each pair with its design. */
  readonly splices: readonly SpliceAsked[];
  /** The design at each beam end, by joint key. */
  readonly assigned: ReadonlyMap<string, string>;
  /** The base design under each column, or null when the job leaves every base out. */
  readonly bases: ReadonlyMap<string, string> | null;
  /** The revision these files are given out as, and the record that came with the last ones. */
  readonly issue: JobIssue | null; readonly previous: JobRecord | null;
  /** The name the model keeps this job's issues under, or null when the caller keeps the record. */
  readonly keepAs: string | null;
  /** Beams cut square at the ends of their own line, with nothing joined to them in this job. */
  readonly plainEnds: ReadonlySet<string>;
  readonly fabricator: FabricatorPreferences | null;
  /** Where sections the model only names get their sizes. */
  readonly shapes: JobShapes;
  readonly titleBlock: TitleBlock;
  readonly beamGrade: string | undefined; readonly columnGrade: string | undefined;
  readonly output: OutputMode | null;
  /** Inputs the whole job still needs. */
  readonly missing: readonly string[];
}

export interface SpliceAsked { readonly members: readonly [string, string]; readonly specification: string }

/** A joint is named by the beam and which of its ends it is at. Never by a mark, which can change. */
export const jointKey = (beam: string, end: BeamEnd): string => `${beam}:${end}`;
export const baseKey = (column: string): string => `${column}:base`;

const id = z.string().min(1).max(200);
const sentence = z.string().trim().min(1).max(200);
const ROD_HARDWARE = z.strictObject({ nutsPerRod: z.number().int().min(1).max(4).optional(), nutsUnderPlate: z.number().int().min(0).max(2).optional(), nutGrade: FABRICATION_TEXT.optional(), setting: FABRICATION_TEXT.optional() })
  .refine((h) => h.nutsUnderPlate === undefined || (h.nutsPerRod ?? 0) > h.nutsUnderPlate, "at least one of nutsPerRod goes over the plate, so nutsUnderPlate is smaller than nutsPerRod");
const SPECIFICATION = z.strictObject({ kind: z.literal("single_plate"), support: z.enum(JOINT_POSITIONS), cope: z.enum(["none", "top", "coped"]), design: DESIGN, boltLineFromSupport: size, ...PLATE_SIZES, fastening: FASTENING.optional() });
const COPE = { copeLength: size, copeDepth: size, copeRadius: size };
const ANY_SPECIFICATION = SPECIFICATION.extend(COPE).partial();
const BASE = z.strictObject({
  kind: z.literal("base_plate"), design: DESIGN, modelFoot: z.enum(MODEL_FEET), plateThickness: size, plateLength: size, plateWidth: size, plateGrade: FABRICATION_TEXT, holeDiameter: size,
  rodDiameter: size, rodGrade: FABRICATION_TEXT, rodSpacingAlongDepth: size, rodSpacingAcross: size, rodProjection: size, rodEmbedment: size, groutThickness: z.number().finite().nonnegative(),
  washerSize: size, washerThickness: size, washerHole: size, weldType: z.literal("fillet_all_around", "only a fillet weld all around the column is covered"), weldSize: size, rodHardware: ROD_HARDWARE.optional(),
});
const ISSUE = z.strictObject({ revision: z.string().regex(/^[A-Z0-9]{1,3}$/, "a revision is one to three capital letters or digits, like A or 0"), date: z.iso.date(), note: z.string().trim().min(1).max(60).regex(/^[\x20-\x7e]+$/, "use plain letters, digits and signs") });
const FABRICATOR = z.strictObject({ source: sentence, plateSide: z.enum(PLATE_SIDES), drawingUnits: z.enum(SHEAR_PLATE_UNITS), paper: z.enum(SHEAR_PLATE_PAPERS) });
const SHAPES = z.strictObject({
  /** A steel catalogue in Mutiny's own format, as `importSteelShapes` makes it. */
  catalogue: z.unknown().optional(),
  /** Members whose own record has no section name. */
  members: z.record(id, FABRICATION_TEXT).optional(),
  /** Which wall a tube named by its designation is made with. */
  tubeWall: z.enum(TUBE_WALLS).optional(),
});
const TITLE_BLOCK = z.strictObject({ project: FABRICATION_TEXT.optional(), job: FABRICATION_TEXT.optional(), drawnBy: FABRICATION_TEXT.optional() });
const JOB = z.strictObject({
  members: z.array(id).min(1).max(JOB_MEMBER_LIMIT, `a job holds ${JOB_MEMBER_LIMIT} members at most. Split the frame into more jobs`),
  specifications: z.record(FABRICATION_TEXT, z.looseObject({ kind: z.string().min(1) })).optional(),
  splices: z.array(z.strictObject({ members: z.tuple([id, id]), specification: FABRICATION_TEXT })).max(JOB_MEMBER_LIMIT).optional(),
  bases: z.array(z.strictObject({ column: id, specification: FABRICATION_TEXT })).max(JOB_MEMBER_LIMIT).optional(),
  issue: ISSUE.optional(), previous: JOB_RECORD.optional(), keepAs: FABRICATION_TEXT.optional(),
  joints: z.array(z.strictObject({ beam: id, end: z.enum(["start", "end"]), specification: FABRICATION_TEXT })).max(2 * JOB_MEMBER_LIMIT).optional(),
  fabricator: FABRICATOR.partial().optional(), titleBlock: TITLE_BLOCK.optional(), shapes: SHAPES.optional(), plainEnds: z.array(id).max(JOB_MEMBER_LIMIT).optional(),
  columnBases: z.enum(["in_this_job", "not_in_this_job"]).optional(),
  beamGrade: FABRICATION_TEXT.optional(), columnGrade: FABRICATION_TEXT.optional(),
  output: z.enum(OUTPUT_MODES).optional(),
});

/** What a design that can be drawn still leaves to somebody else: listed with the files and printed where it is missing. */
export function notStated(s: PlateSpecification | BaseSpecification | LinkSpecification): readonly string[] {
  const { washersPerBolt } = s.kind === "base_plate" ? {} : s.fastening ?? {};
  const wants = s.kind !== "base_plate" ? ["holeType", "nutsPerBolt", "nutGrade", "washersPerBolt", ...(washersPerBolt === 0 ? [] : ["washerGrade", "washerPlace"]), "installation"] : ["nutsPerRod", "nutsUnderPlate", "nutGrade", "setting"], got: Readonly<Record<string, unknown>> = { ...(s.kind === "base_plate" ? s.rodHardware : s.fastening) };
  return wants.filter((k) => got[k] === undefined);
}

/** Sizes no bolt, nut or tool can have together. */
function accessProblems(p: PlateSpecification): readonly string[] {
  const a = p.fastening?.access, out: string[] = [], no = (bad: boolean, words: string) => { if (bad) out.push(`fastening.access: ${words}`); }, d = p.boltDiameter;
  if (!a) return out;
  for (const [k, v] of [["headAcross", a.headAcross], ["nutAcross", a.nutAcross], ["washerAcross", a.washerAcross]] as const) no(v !== undefined && (v <= d || v > 4 * d), `${k} does not go with this bolt's diameter. Check the units`);
  const inner = a.turned === "head" ? a.headAcross : a.turned === "nut" ? a.nutAcross : undefined, nose = a.tool?.steps[0];
  no(inner !== undefined && nose !== undefined && nose.diameter <= inner, `the tool's first step is no wider than the ${a.turned} it goes over`);
  return out;
}

function copeProblems(p: PlateSpecification, sheet: ShearPlateUnits | undefined, units: UnitSystem): readonly string[] {
  const out: string[] = [], { copeLength = 0, copeDepth = 0, copeRadius = 0 } = p, no = (bad: boolean, words: string) => { if (bad) out.push(words); };
  no(p.support !== "girder_web", "a cope is covered only where a beam meets a girder's web");
  no(copeRadius > Math.min(copeLength, copeDepth, 50), "copeRadius does not fit in the cope");
  no(p.plateTopBelowBeamTop < copeDepth, "the plate stands above the cope");
  no(p.firstBoltBelowBeamTop - copeDepth <= p.holeDiameter / 2, "the first hole runs through the cope");
  return [...out, ...unprintable({ copeLength, copeDepth, copeRadius }, sheet, units)];
}

function baseProblems(b: BaseSpecification, sheet: ShearPlateUnits | undefined, units: UnitSystem): readonly string[] {
  const out: string[] = [], no = (bad: boolean, words: string) => { if (bad) out.push(words); };
  no(b.holeDiameter <= b.rodDiameter, "holeDiameter must be larger than rodDiameter");
  no(b.holeDiameter >= 3 * b.rodDiameter, "holeDiameter is three times the rod or more. Check the units");
  no(b.rodSpacingAlongDepth + b.holeDiameter >= b.plateLength || b.rodSpacingAcross + b.holeDiameter >= b.plateWidth, "the rods' holes run through the edge of the plate");
  no(b.washerHole <= b.rodDiameter, "washerHole must be larger than rodDiameter");
  // The drawing code cuts a washer's hole a sixteenth of an inch over its rod.
  no(Math.abs(b.washerHole - b.rodDiameter - 25.4 / 16) > 0.01, `washerHole is ${fineLengthText(b.washerHole, units)}. Only a hole ${fineLengthText(25.4 / 16, units)} larger than the rod is covered`);
  no(b.washerSize <= b.holeDiameter, "the washer is no larger than the hole it covers");
  no(b.washerSize >= Math.min(b.rodSpacingAlongDepth, b.rodSpacingAcross), "the washers run into each other");
  no(b.rodProjection <= b.washerThickness, "the rods end inside their washers");
  no(b.weldSize > b.plateThickness, "weldSize is larger than the plate's thickness. Check the units");
  const { plateThickness, plateLength, plateWidth, holeDiameter, rodDiameter, rodSpacingAlongDepth, rodSpacingAcross, rodProjection, rodEmbedment, groutThickness, washerSize, washerThickness, weldSize } = b;
  return [...out, ...unprintable({ plateThickness, plateLength, plateWidth, holeDiameter, rodDiameter, rodSpacingAlongDepth, rodSpacingAcross, rodProjection, rodEmbedment, groutThickness, washerSize, washerThickness, weldSize }, sheet, units)];
}

/** Reads the request. Anything wrong is a problem, and anything merely left out is listed. */
export function readFrameJob(input: unknown, units: UnitSystem): { readonly job: FrameJob } | { readonly problems: readonly string[] } {
  const parsed = JOB.safeParse(input);
  if (!parsed.success) return { problems: schemaProblems(parsed.error) };
  const r = parsed.data, problems: string[] = [], specifications = new Map<string, SpecificationState>(), baseSpecifications = new Map<string, BaseState>(), links = new Map<string, LinkState>();
  if (new Set(r.members).size !== r.members.length) problems.push("members lists the same member twice");
  const fabricator = FABRICATOR.safeParse(r.fabricator ?? {}), sheet = r.fabricator?.drawingUnits;
  for (const [name, spec] of Object.entries(r.specifications ?? {})) {
    if (spec.kind === "base_plate") {
      const some = BASE.partial().safeParse(spec), all = BASE.safeParse(spec);
      if (!some.success) problems.push(...schemaProblems(some.error).map((p) => `specifications.${name}.${p}`));
      else if (!all.success) baseSpecifications.set(name, { name, status: "missing_input", missing: absent(BASE.shape, some.data) });
      else { problems.push(...baseProblems(all.data, sheet, units).map((p) => `specifications.${name}: ${p}`)); baseSpecifications.set(name, { name, status: "ready", value: all.data }); }
      continue;
    }
    const link = readLink(name, spec, sheet, units);
    if (link) { if ("problems" in link) problems.push(...link.problems); else links.set(name, link.state); continue; }
    if (spec.kind !== "single_plate") { specifications.set(name, { name, status: "unsupported", reason: `${name} is a ${spec.kind} connection. Only single_plate, ${LINK_KINDS.join(", ")} and base_plate are covered` }); continue; }
    const some = ANY_SPECIFICATION.safeParse(spec);
    if (!some.success) { problems.push(...schemaProblems(some.error).map((p) => `specifications.${name}.${p}`)); continue; }
    const support = some.data.support;
    if (some.data.cope === "coped") { specifications.set(name, { name, support, status: "unsupported", reason: `${name} asks for a coped beam without saying where. Only "top" is covered, with copeLength, copeDepth and copeRadius` }); continue; }
    const cut = some.data.cope === "top", shape = cut ? SPECIFICATION.extend(COPE) : SPECIFICATION, missing = absent(shape.shape, some.data), all = shape.safeParse(spec);
    if (!missing.length && !all.success) { problems.push(...schemaProblems(all.error).map((p) => `specifications.${name}.${p}`)); continue; }
    if (missing.length || !all.success) { specifications.set(name, { name, support, status: "missing_input", missing }); continue; }
    const value: PlateSpecification = { ...all.data, cope: cut ? "top" : "none" };
    if (cut) problems.push(...copeProblems(value, sheet, units).map((p) => `specifications.${name}: ${p}`));
    problems.push(...accessProblems(value).map((p) => `specifications.${name}: ${p}`));
    problems.push(...plateProblems(value, { name: "boltLineFromSupport", at: value.boltLineFromSupport }, sheet, units).map((p) => `specifications.${name}: ${p}`));
    specifications.set(name, { name, support: value.support, status: "ready", value });
  }
  let catalogue: SteelCatalogue | null = null;
  if (r.shapes?.catalogue !== undefined) try { catalogue = loadSteelCatalogue(r.shapes.catalogue); } catch (error) { problems.push(...(error instanceof z.ZodError ? schemaProblems(error).slice(0, 5) : [error instanceof Error ? error.message : "it cannot be read"]).map((p) => `shapes.catalogue: ${p}`)); }
  for (const m of Object.keys(r.shapes?.members ?? {})) if (!r.members.includes(m)) problems.push(`shapes.members names ${m}, which is not in members`);
  const assigned = new Map<string, string>();
  for (const j of r.joints ?? []) {
    const key = jointKey(j.beam, j.end);
    if (assigned.has(key)) problems.push(`joints gives ${key} two specifications`);
    if (!Object.hasOwn(r.specifications ?? {}, j.specification)) problems.push(`joints gives ${key} the specification ${j.specification}, which is not in specifications`);
    if (links.get(j.specification)?.kind === "splice_plates") problems.push(`joints gives ${key} the specification ${j.specification}, which joins two members end to end. Put it in splices`);
    if (baseSpecifications.has(j.specification)) problems.push(`joints gives ${key} the specification ${j.specification}, which is for a column's base`);
    if (!r.members.includes(j.beam)) problems.push(`joints names ${j.beam}, which is not in members`);
    assigned.set(key, j.specification);
  }
  for (const id of r.plainEnds ?? []) if (!r.members.includes(id)) problems.push(`plainEnds names ${id}, which is not in members`); else if (assigned.has(`${id}:start`) || assigned.has(`${id}:end`)) problems.push(`plainEnds names ${id}, and joints gives it a connection`);
  const spliced = new Set<string>();
  for (const { members: [a, b], specification } of r.splices ?? []) {
    const pair = [a, b].sort().join(" and ");
    if (a === b || spliced.has(pair)) problems.push(`splices gives ${pair} ${a === b ? "one member" : "two specifications"}`);
    if (!Object.hasOwn(r.specifications ?? {}, specification)) problems.push(`splices gives ${pair} the specification ${specification}, which is not in specifications`);
    else if (links.get(specification)?.kind !== "splice_plates") problems.push(`splices gives ${pair} the specification ${specification}, which is not a splice_plates`);
    for (const m of [a, b]) if (!r.members.includes(m)) problems.push(`splices names ${m}, which is not in members`);
    spliced.add(pair);
  }
  for (const { value: s } of [...links.values()].flatMap((l) => (l.status === "ready" ? [l] : []))) if (s.kind === "moment_plates") {
    const web = specifications.get(s.webSpecification), name = [...links.values()].find((l) => l.status === "ready" && l.value === s)?.name;
    if (!web) problems.push(`specifications.${name}: webSpecification names ${s.webSpecification}, which is not a single_plate in specifications`);
    else if (web.status === "ready" && JSON.stringify(web.value.fastening ?? {}) !== JSON.stringify(s.fastening ?? {})) problems.push(`specifications.${name}: its fastening is not the web design's. One fastening for the whole joint is covered`);
  }
  const bases = new Map<string, string>();
  for (const b of r.bases ?? []) {
    if (bases.has(b.column)) problems.push(`bases gives ${b.column} two specifications`);
    if (!Object.hasOwn(r.specifications ?? {}, b.specification)) problems.push(`bases gives ${b.column} the specification ${b.specification}, which is not in specifications`);
    else if (specifications.has(b.specification) || links.has(b.specification)) problems.push(`bases gives ${b.column} the specification ${b.specification}, which is not a base_plate`);
    if (!r.members.includes(b.column)) problems.push(`bases names ${b.column}, which is not in members`);
    bases.set(b.column, b.specification);
  }
  if (r.columnBases === "not_in_this_job" && bases.size) problems.push("bases gives columns a base plate, but columnBases says they are not in this job");
  if (r.previous && !r.issue) problems.push("previous is given without issue. Say which revision these files are");
  if (r.keepAs && !r.issue) problems.push("keepAs is given without issue. Say which revision these files are");
  if (problems.length) return { problems };
  const missing = [...absent(FABRICATOR.shape, r.fabricator).map((k) => `fabricator.${k}`), ...(r.columnBases ? [] : ["columnBases: say \"in_this_job\" and give each column its base plate in bases, or \"not_in_this_job\" to leave every column's base detail out"])];
  return { job: { members: r.members, specifications, baseSpecifications, links, splices: r.splices ?? [], assigned, bases: r.columnBases === "in_this_job" ? bases : null, issue: r.issue ?? null, previous: r.previous ?? null, plainEnds: new Set(r.plainEnds), keepAs: r.keepAs ?? null, fabricator: fabricator.success ? fabricator.data : null, titleBlock: r.titleBlock ?? {}, shapes: { catalogue, named: new Map(Object.entries(r.shapes?.members ?? {})), tubeWall: r.shapes?.tubeWall ?? null, units }, beamGrade: r.beamGrade, columnGrade: r.columnGrade, output: r.output ?? null, missing } };
}
