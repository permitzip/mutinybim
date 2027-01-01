// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { FABRICATION_TEXT, PLATE_SIZES, plateProblems, schemaProblems, SHEAR_PLATE_PAPERS, SHEAR_PLATE_UNITS, type PlateSizes, type ShearPlateUnits } from "./request";
import type { UnitSystem } from "@permitzip/bim-kernel";

/**
 * What a frame fabrication job is asked for: the members, the connection designs somebody supplied, which design goes at
 * which beam end, and the shop's own preferences. The members come from the model and the rest is stated here. A missing
 * input is listed so it can be supplied. A wrong or contradictory one is refused. Nothing has a default. Millimeters.
 */
export const JOB_MEMBER_LIMIT = 60;
export const JOINT_POSITIONS = ["column_flange", "column_web", "girder_web"] as const;
export type JointPosition = (typeof JOINT_POSITIONS)[number];
export type BeamEnd = "start" | "end";
export const PLATE_SIDES = ["left_from_support", "right_from_support"] as const;
export const OUTPUT_MODES = ["complete_job", "ready_pieces"] as const;
export type OutputMode = (typeof OUTPUT_MODES)[number];

/** Who the sizes come from. A document and its revision, never a person. */
export interface DesignSource { readonly basis: "external_design" | "synthetic_example"; readonly document: string; readonly revision: string }
export interface PlateSpecification extends PlateSizes {
  readonly kind: "single_plate"; readonly support: JointPosition; readonly cope: "none"; readonly design: DesignSource;
  /** From the face the plate is welded to, to the bolts. */
  readonly boltLineFromSupport: number;
}
export interface FabricatorPreferences {
  /** Where the preferences come from. */
  readonly source: string;
  /** Which side of the beam's web the plate is on, for someone at the support looking along the beam. */
  readonly plateSide: (typeof PLATE_SIDES)[number];
  readonly drawingUnits: ShearPlateUnits; readonly paper: (typeof SHEAR_PLATE_PAPERS)[number];
}
/** A named design, as far as it can be used: complete, short of some inputs, or of a kind that is not covered. */
export type SpecificationState = { readonly name: string; readonly support?: JointPosition | undefined } & (
  | { readonly status: "ready"; readonly support: JointPosition; readonly value: PlateSpecification }
  | { readonly status: "missing_input"; readonly missing: readonly string[] }
  | { readonly status: "unsupported"; readonly reason: string });
export interface FrameJob {
  readonly members: readonly string[];
  readonly specifications: ReadonlyMap<string, SpecificationState>;
  /** The design at each beam end, by joint key. */
  readonly assigned: ReadonlyMap<string, string>;
  readonly fabricator: FabricatorPreferences | null;
  readonly beamGrade: string | undefined; readonly columnGrade: string | undefined;
  readonly output: OutputMode | null;
  /** Inputs the whole job still needs. */
  readonly missing: readonly string[];
}

/** A joint is named by the beam and which of its ends it is at. Never by a mark, which can change. */
export const jointKey = (beam: string, end: BeamEnd): string => `${beam}:${end}`;

const id = z.string().min(1).max(200), size = z.number().finite().positive();
const sentence = z.string().trim().min(1).max(200);
const DESIGN = z.strictObject({ basis: z.enum(["external_design", "synthetic_example"]), document: FABRICATION_TEXT, revision: FABRICATION_TEXT });
const SPECIFICATION = z.strictObject({ kind: z.literal("single_plate"), support: z.enum(JOINT_POSITIONS), cope: z.enum(["none", "coped"]), design: DESIGN, boltLineFromSupport: size, ...PLATE_SIZES });
const FABRICATOR = z.strictObject({ source: sentence, plateSide: z.enum(PLATE_SIDES), drawingUnits: z.enum(SHEAR_PLATE_UNITS), paper: z.enum(SHEAR_PLATE_PAPERS) });
const JOB = z.strictObject({
  members: z.array(id).min(1).max(JOB_MEMBER_LIMIT, `a job holds ${JOB_MEMBER_LIMIT} members at most. Split the frame into more jobs`),
  specifications: z.record(FABRICATION_TEXT, z.looseObject({ kind: z.string().min(1) })).optional(),
  joints: z.array(z.strictObject({ beam: id, end: z.enum(["start", "end"]), specification: FABRICATION_TEXT })).max(2 * JOB_MEMBER_LIMIT).optional(),
  fabricator: FABRICATOR.partial().optional(),
  columnBases: z.literal("not_in_this_job", "base plates are not covered, so this can only be \"not_in_this_job\"").optional(),
  beamGrade: FABRICATION_TEXT.optional(), columnGrade: FABRICATION_TEXT.optional(),
  output: z.enum(OUTPUT_MODES).optional(),
});

const absent = (shape: object, got: Readonly<Record<string, unknown>> | undefined): readonly string[] => Object.keys(shape).filter((k) => got?.[k] === undefined);

/** Reads the request. Anything wrong is a problem, and anything merely left out is listed. */
export function readFrameJob(input: unknown, units: UnitSystem): { readonly job: FrameJob } | { readonly problems: readonly string[] } {
  const parsed = JOB.safeParse(input);
  if (!parsed.success) return { problems: schemaProblems(parsed.error) };
  const r = parsed.data, problems: string[] = [], specifications = new Map<string, SpecificationState>();
  if (new Set(r.members).size !== r.members.length) problems.push("members lists the same member twice");
  const fabricator = FABRICATOR.safeParse(r.fabricator ?? {}), sheet = r.fabricator?.drawingUnits;
  for (const [name, spec] of Object.entries(r.specifications ?? {})) {
    if (spec.kind !== "single_plate") { specifications.set(name, { name, status: "unsupported", reason: `${name} is a ${spec.kind} connection. Only single_plate is covered` }); continue; }
    const some = SPECIFICATION.partial().safeParse(spec);
    if (!some.success) { problems.push(...schemaProblems(some.error).map((p) => `specifications.${name}.${p}`)); continue; }
    const support = some.data.support;
    if (some.data.cope === "coped") { specifications.set(name, { name, support, status: "unsupported", reason: `${name} asks for a coped beam. Copes are not covered` }); continue; }
    const missing = absent(SPECIFICATION.shape, some.data), all = SPECIFICATION.safeParse(spec);
    if (missing.length || !all.success) { specifications.set(name, { name, support, status: "missing_input", missing }); continue; }
    const value: PlateSpecification = { ...all.data, cope: "none" };
    problems.push(...plateProblems(value, { name: "boltLineFromSupport", at: value.boltLineFromSupport }, sheet, units).map((p) => `specifications.${name}: ${p}`));
    specifications.set(name, { name, support: value.support, status: "ready", value });
  }
  const assigned = new Map<string, string>();
  for (const j of r.joints ?? []) {
    const key = jointKey(j.beam, j.end);
    if (assigned.has(key)) problems.push(`joints gives ${key} two specifications`);
    if (!Object.hasOwn(r.specifications ?? {}, j.specification)) problems.push(`joints gives ${key} the specification ${j.specification}, which is not in specifications`);
    if (!r.members.includes(j.beam)) problems.push(`joints names ${j.beam}, which is not in members`);
    assigned.set(key, j.specification);
  }
  if (problems.length) return { problems };
  const missing = [...absent(FABRICATOR.shape, r.fabricator).map((k) => `fabricator.${k}`), ...(r.columnBases ? [] : ["columnBases: say \"not_in_this_job\". Base plates are not covered, so every column's base detail will be missing"])];
  return { job: { members: r.members, specifications, assigned, fabricator: fabricator.success ? fabricator.data : null, beamGrade: r.beamGrade, columnGrade: r.columnGrade, output: r.output ?? null, missing } };
}
