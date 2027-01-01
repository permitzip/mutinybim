// SPDX-License-Identifier: Apache-2.0
import {
  WOOD_SHEAR_WALL_CALC_ID,
  woodShearWallInputSchema,
  woodShearWallSheetOptions,
  type WoodShearWallAspectMethod,
  type WoodShearWallBasis,
  type WoodShearWallHoldDownFace,
  type WoodShearWallLoadType,
  type WoodShearWallNailSize,
  type WoodShearWallPanelGrade,
  type WoodShearWallResult,
  type WoodShearWallSegmentResult,
} from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

export type {
  WoodShearWallAspectMethod,
  WoodShearWallBasis,
  WoodShearWallHoldDownFace,
  WoodShearWallLoadType,
  WoodShearWallNailSize,
  WoodShearWallPanelGrade,
  WoodShearWallResult,
  WoodShearWallSegmentResult,
};

export interface WoodShearWallSourcedInput {
  readonly value: number;
  readonly source: string;
}

export interface WoodShearWallSegmentSpec {
  readonly id: string;
  readonly length_ft: number;
  readonly height_ft: number;
  readonly hold_down_arm_ft?: number;
  readonly dead_load_plf?: number;
  readonly m_top_kip_ft?: number;
  readonly chord_area_in2?: number;
  readonly chord_e_psi?: number;
  readonly delta_a_in?: number;
  readonly hold_down_capacity_kip?: WoodShearWallSourcedInput;
}

export interface WoodShearWallCheckSpec {
  readonly basis: WoodShearWallBasis;
  readonly load_type: WoodShearWallLoadType;
  readonly panel_grade: WoodShearWallPanelGrade;
  readonly panel_thickness_in: number;
  readonly nail_size: WoodShearWallNailSize;
  readonly edge_nail_spacing_in: number;
  readonly field_nail_spacing_in?: number;
  readonly stud_spacing_in?: number;
  readonly blocked?: boolean;
  readonly sheathing_sides?: 1 | 2;
  readonly hold_down_face?: WoodShearWallHoldDownFace;
  readonly specific_gravity: WoodShearWallSourcedInput;
  readonly nominal_unit_shear_plf: WoodShearWallSourcedInput;
  readonly apparent_shear_stiffness_kips_in?: WoodShearWallSourcedInput;
  readonly v_demand_kip: number;
  readonly dead_load_factor?: WoodShearWallSourcedInput;
  readonly sds?: WoodShearWallSourcedInput;
  readonly drift_shear_kip?: WoodShearWallSourcedInput;
  readonly hold_down_capacity_kip?: WoodShearWallSourcedInput;
  readonly anchor_bolt_capacity_kip?: WoodShearWallSourcedInput;
  readonly chord_area_in2?: number;
  readonly chord_e_psi?: number;
  readonly delta_a_in?: number;
  readonly cd?: WoodShearWallSourcedInput;
  readonly ie?: WoodShearWallSourcedInput;
  readonly allowable_drift_ratio?: WoodShearWallSourcedInput;
  readonly aspect_ratio_method?: WoodShearWallAspectMethod;
  readonly segments: readonly WoodShearWallSegmentSpec[];
}

export interface WoodShearWallCheckResult {
  readonly calc: "struct.wood_shear_wall";
  readonly passes: boolean;
  readonly aspectRatioPasses: boolean;
  readonly shearPasses: boolean;
  readonly holdDownPasses: boolean | null;
  readonly driftPasses: boolean | null;
  readonly detail: WoodShearWallResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface WoodShearWallBlockSpec extends WoodShearWallCheckSpec {
  /** Optional mark appended to the sheet block heading (e.g. "Grid A Shear Wall"). */
  readonly mark?: string;
  /** Optional explicit sheet block title; defaults to an AWC SDPWS-2021 Ch. 4 heading. */
  readonly title?: string;
}

export interface WoodShearWallBlockOptions {
  readonly template: "struct.wood_shear_wall";
  readonly title: string;
  readonly options: Readonly<Record<string, string | number | boolean>>;
}

const SOURCED_KEYS = knownOptionKeys<WoodShearWallSourcedInput>({ value: true, source: true });
const SEGMENT_KEYS = knownOptionKeys<WoodShearWallSegmentSpec>({
  id: true,
  length_ft: true,
  height_ft: true,
  hold_down_arm_ft: true,
  dead_load_plf: true,
  m_top_kip_ft: true,
  chord_area_in2: true,
  chord_e_psi: true,
  delta_a_in: true,
  hold_down_capacity_kip: true,
});
const CHECK_KEYS = knownOptionKeys<WoodShearWallCheckSpec>({
  basis: true,
  load_type: true,
  panel_grade: true,
  panel_thickness_in: true,
  nail_size: true,
  edge_nail_spacing_in: true,
  field_nail_spacing_in: true,
  stud_spacing_in: true,
  blocked: true,
  sheathing_sides: true,
  hold_down_face: true,
  specific_gravity: true,
  nominal_unit_shear_plf: true,
  apparent_shear_stiffness_kips_in: true,
  v_demand_kip: true,
  dead_load_factor: true,
  sds: true,
  drift_shear_kip: true,
  hold_down_capacity_kip: true,
  anchor_bolt_capacity_kip: true,
  chord_area_in2: true,
  chord_e_psi: true,
  delta_a_in: true,
  cd: true,
  ie: true,
  allowable_drift_ratio: true,
  aspect_ratio_method: true,
  segments: true,
});
const BLOCK_KEYS = knownOptionKeys<WoodShearWallBlockSpec>({
  basis: true,
  load_type: true,
  panel_grade: true,
  panel_thickness_in: true,
  nail_size: true,
  edge_nail_spacing_in: true,
  field_nail_spacing_in: true,
  stud_spacing_in: true,
  blocked: true,
  sheathing_sides: true,
  hold_down_face: true,
  specific_gravity: true,
  nominal_unit_shear_plf: true,
  apparent_shear_stiffness_kips_in: true,
  v_demand_kip: true,
  dead_load_factor: true,
  sds: true,
  drift_shear_kip: true,
  hold_down_capacity_kip: true,
  anchor_bolt_capacity_kip: true,
  chord_area_in2: true,
  chord_e_psi: true,
  delta_a_in: true,
  cd: true,
  ie: true,
  allowable_drift_ratio: true,
  aspect_ratio_method: true,
  segments: true,
  mark: true,
  title: true,
});

const TOP_SOURCED = [
  "specific_gravity",
  "nominal_unit_shear_plf",
  "apparent_shear_stiffness_kips_in",
  "dead_load_factor",
  "sds",
  "drift_shear_kip",
  "hold_down_capacity_kip",
  "anchor_bolt_capacity_kip",
  "cd",
  "ie",
  "allowable_drift_ratio",
] as const;

function assertNestedWoodShearWallSpec(spec: WoodShearWallCheckSpec, who: string): void {
  for (const key of TOP_SOURCED) {
    const val = spec[key];
    if (val !== undefined && typeof val === "object" && val !== null) {
      assertKnownOptions(val, SOURCED_KEYS, `${who} ${key}`);
    }
  }
  if (Array.isArray(spec.segments)) {
    const segments: readonly WoodShearWallSegmentSpec[] = spec.segments;
    for (let idx = 0; idx < segments.length; idx += 1) {
      const seg = segments[idx];
      if (seg && typeof seg === "object") {
        assertKnownOptions(seg, SEGMENT_KEYS, `${who} segments[${idx}]`);
        const hd = seg.hold_down_capacity_kip;
        if (hd !== undefined && typeof hd === "object" && hd !== null) {
          assertKnownOptions(hd, SOURCED_KEYS, `${who} segments[${idx}].hold_down_capacity_kip`);
        }
      }
    }
  }
}

/**
 * Run ANSI/AWC SDPWS-2021 Chapter 4 wood structural panel shear wall design
 * (`struct.wood_shear_wall`) via `ctx.calc`: §4.1.4 ASD/LRFD capacity
 * conversion, framing specific gravity factor C_G, unblocked factor C_ub,
 * Table 4.3.3 fail-closed aspect ratio check, §4.3.3.2 / §4.3.5.5.1 aspect
 * ratio reduction, overturning/hold-down tension, compression chord, sill anchor
 * bolt spacing/count, and §4.3.2 Eq. 4.3-1 three-term deflection. Read only.
 */
function woodShearWallCheck(ctx: ScriptContext, spec: WoodShearWallCheckSpec): WoodShearWallCheckResult {
  assertKnownOptions(spec, CHECK_KEYS, "structural.woodShearWallCheck");
  assertNestedWoodShearWallSpec(spec, "structural.woodShearWallCheck");
  const calculation = ctx.calc({ calc: WOOD_SHEAR_WALL_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`${WOOD_SHEAR_WALL_CALC_ID} did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as WoodShearWallResult;
  return {
    calc: WOOD_SHEAR_WALL_CALC_ID,
    passes: detail.passes,
    aspectRatioPasses: detail.aspectRatioPasses,
    shearPasses: detail.shearPasses,
    holdDownPasses: detail.holdDownPasses,
    driftPasses: detail.driftPasses,
    detail,
    calculation,
  };
}

/**
 * Validate ANSI/AWC SDPWS-2021 Chapter 4 wood shear wall inputs and build flat
 * live calculation sheet block options (`template`, `title`, `options`,
 * chunking `segments_json` when longer than 400 characters). Pass directly to
 * `documents.placeCalcBlock`.
 */
function woodShearWallBlock(spec: WoodShearWallBlockSpec): WoodShearWallBlockOptions {
  assertKnownOptions(spec, BLOCK_KEYS, "structural.woodShearWallBlock");
  assertNestedWoodShearWallSpec(spec, "structural.woodShearWallBlock");
  const { mark, title, ...rawInputs } = spec;
  const parsed = woodShearWallInputSchema.safeParse(rawInputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ScriptRunError(`structural.woodShearWallBlock: ${first ? `${first.path.join(".") || "spec"}: ${first.message}` : "invalid inputs"}`);
  }
  const cleanMark = typeof mark === "string" && mark.trim() ? mark.trim() : undefined;
  const resolvedTitle =
    typeof title === "string" && title.trim()
      ? title.trim()
      : cleanMark
        ? `WOOD SHEAR WALL DESIGN (AWC SDPWS-2021 CH. 4) — ${cleanMark.toUpperCase()}`
        : "WOOD SHEAR WALL DESIGN (AWC SDPWS-2021 CH. 4)";
  return {
    template: WOOD_SHEAR_WALL_CALC_ID,
    title: resolvedTitle,
    options: woodShearWallSheetOptions(parsed.data, cleanMark),
  };
}

export const woodShearWallKit = Object.freeze({ woodShearWallCheck, woodShearWallBlock });
