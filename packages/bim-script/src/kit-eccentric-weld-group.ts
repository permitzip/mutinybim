// SPDX-License-Identifier: Apache-2.0
import {
  ECCENTRIC_WELD_GROUP_CALC_ID,
  ECCENTRIC_WELD_GROUP_SHEET_ID,
  eccentricWeldGroupSheetOptions,
  type BaseMetalGoverningState,
  type EccentricWeldBaseMetalResult,
  type EccentricWeldGroupResult,
  type EccentricWeldOutputItem,
  type EccentricWeldStatus,
  type WeldDesignMethod,
  type WeldElectrode,
  type WeldGroupShape,
  type WeldPresetShape,
  type WeldSegmentInput,
} from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

export type {
  EccentricWeldBaseMetalResult,
  EccentricWeldGroupResult,
  EccentricWeldOutputItem,
  EccentricWeldStatus,
};

export type EccentricWeldPresetShape = WeldPresetShape;
export type EccentricWeldGroupShape = WeldGroupShape;
export type EccentricWeldElectrode = WeldElectrode;
export type EccentricWeldDesignMethod = WeldDesignMethod;
export type EccentricWeldBaseMetalState = BaseMetalGoverningState;
export type EccentricWeldSegmentSpec = WeldSegmentInput;

export interface EccentricWeldBaseMetalSpec {
  readonly t_min_in: number;
  readonly fu_ksi: number;
  readonly fy_ksi: number;
  readonly double_sided?: boolean;
}

export interface EccentricWeldGroupCheckSpec {
  readonly mark?: string;
  readonly shape?: EccentricWeldGroupShape;
  readonly l_in?: number;
  readonly kl_in?: number;
  readonly segments?: readonly EccentricWeldSegmentSpec[];
  readonly weld_size_sixteenths: number;
  readonly electrode: EccentricWeldElectrode;
  readonly base_metal?: EccentricWeldBaseMetalSpec;
  readonly pu_kips: number;
  readonly load_angle_deg?: number;
  readonly eccentricity_x_in: number;
  readonly eccentricity_y_in?: number;
  readonly design_method?: EccentricWeldDesignMethod;
}

export interface EccentricWeldGroupCheckResult {
  readonly calc: "struct.eccentric_weld_group";
  readonly status: EccentricWeldStatus;
  readonly detail: EccentricWeldGroupResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface EccentricWeldGroupBlockResult {
  readonly template: "struct.eccentric_weld_group";
  readonly options: Readonly<Record<string, string | number>>;
}

const ALLOWED_OPTIONS = knownOptionKeys<EccentricWeldGroupCheckSpec>({
  mark: true,
  shape: true,
  l_in: true,
  kl_in: true,
  segments: true,
  weld_size_sixteenths: true,
  electrode: true,
  base_metal: true,
  pu_kips: true,
  load_angle_deg: true,
  eccentricity_x_in: true,
  eccentricity_y_in: true,
  design_method: true,
});

const SEGMENT_KEYS = knownOptionKeys<EccentricWeldSegmentSpec>({
  x1_in: true,
  y1_in: true,
  x2_in: true,
  y2_in: true,
});

const BASE_METAL_KEYS = knownOptionKeys<EccentricWeldBaseMetalSpec>({
  t_min_in: true,
  fu_ksi: true,
  fy_ksi: true,
  double_sided: true,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNestedWeldOptions(spec: EccentricWeldGroupCheckSpec, label: string): void {
  if (isRecord(spec.base_metal)) {
    assertKnownOptions(spec.base_metal, BASE_METAL_KEYS, `${label} base_metal`);
  }
  if (Array.isArray(spec.segments)) {
    spec.segments.forEach((seg, idx) => {
      if (isRecord(seg)) {
        assertKnownOptions(seg, SEGMENT_KEYS, `${label} segments[${idx}]`);
      }
    });
  }
}

/**
 * Analyze an in-plane eccentrically loaded fillet weld group per AISC Steel
 * Construction Manual (16th Ed.) Part 8 and AISC 360-22 §J2.4 (`struct.eccentric_weld_group`):
 * Instantaneous Center of Rotation (ICR) with Eq. J2-5 directional strength increase
 * and Lesik & Kennedy (1990) load-deformation compatibility, side-by-side Elastic
 * Vector Method baseline, minimum required weld size D_req, and optional Table J2.4 /
 * §J2.2b / §J4.2 base metal checks. Read-only.
 */
function eccentricWeldGroupCheck(ctx: ScriptContext, spec: EccentricWeldGroupCheckSpec): EccentricWeldGroupCheckResult {
  assertKnownOptions(spec, ALLOWED_OPTIONS, "structural.eccentricWeldGroupCheck");
  assertNestedWeldOptions(spec, "structural.eccentricWeldGroupCheck");
  const calculation = ctx.calc({ calc: ECCENTRIC_WELD_GROUP_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`struct.eccentric_weld_group did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as EccentricWeldGroupResult;
  return { calc: ECCENTRIC_WELD_GROUP_CALC_ID, status: detail.status, detail, calculation };
}

/**
 * Build a live `struct.eccentric_weld_group` calculation sheet block spec
 * (`{ template, options }`) to pass directly into
 * `documents.placeCalcBlock(ctx, sheet, block.template, at, { options: block.options })`.
 */
function eccentricWeldGroupBlock(spec: EccentricWeldGroupCheckSpec): EccentricWeldGroupBlockResult {
  assertKnownOptions(spec, ALLOWED_OPTIONS, "structural.eccentricWeldGroupBlock");
  assertNestedWeldOptions(spec, "structural.eccentricWeldGroupBlock");
  const normalized = spec.segments ? { ...spec, segments: [...spec.segments] } : { ...spec, segments: undefined };
  const built = eccentricWeldGroupSheetOptions(normalized);
  if ("refused" in built) throw new ScriptRunError(`structural.eccentricWeldGroupBlock: ${built.refused}`);
  return { template: ECCENTRIC_WELD_GROUP_SHEET_ID, options: built.options };
}

export const eccentricWeldGroup = Object.freeze({ eccentricWeldGroupCheck, eccentricWeldGroupBlock });
