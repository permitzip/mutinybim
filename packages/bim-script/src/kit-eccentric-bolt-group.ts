// SPDX-License-Identifier: Apache-2.0
import {
  ECCENTRIC_BOLT_GROUP_CALC_ID,
  ECCENTRIC_BOLT_GROUP_SHEET_ID,
  eccentricBoltGroupSheetOptions,
  type BoltDesignMethod,
  type BoltDiameterIn,
  type BoltGoverningLimitState,
  type BoltGrade,
  type BoltHoleType,
  type EccentricBoltForceDetail,
  type EccentricBoltGroupOutputItem,
  type EccentricBoltGroupResult,
  type EccentricBoltGroupStatus,
  type SlipSurfaceClass,
} from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

export type {
  BoltDesignMethod,
  BoltDiameterIn,
  BoltGoverningLimitState,
  BoltGrade,
  BoltHoleType,
  EccentricBoltForceDetail,
  EccentricBoltGroupOutputItem,
  EccentricBoltGroupResult,
  EccentricBoltGroupStatus,
  SlipSurfaceClass,
};

export interface EccentricBoltGridSpec {
  readonly rows: number;
  readonly cols: number;
  readonly pitch_in?: number;
  readonly gage_in?: number;
}

export interface EccentricBoltCoordSpec {
  readonly x_in: number;
  readonly y_in: number;
}

export interface EccentricBoltSlipCriticalSpec {
  readonly mu_class: SlipSurfaceClass;
  readonly hole_type: BoltHoleType;
  readonly du?: number;
  readonly hf?: number;
}

export interface EccentricBoltPlateBearingSpec {
  readonly t_in: number;
  readonly fu_ksi: number;
  readonly lc_edge_in?: number;
  readonly lc_spacing_in?: number;
  readonly deformation_considered?: boolean;
}

export interface EccentricBoltGroupCheckSpec {
  readonly mark?: string;
  readonly grid?: EccentricBoltGridSpec;
  readonly bolts?: readonly EccentricBoltCoordSpec[];
  readonly bolt_diameter_in: BoltDiameterIn;
  readonly bolt_grade: BoltGrade;
  readonly shear_planes?: 1 | 2;
  readonly slip_critical?: EccentricBoltSlipCriticalSpec;
  readonly plate_bearing?: EccentricBoltPlateBearingSpec;
  readonly pu_kips: number;
  readonly load_angle_deg?: number;
  readonly eccentricity_x_in: number;
  readonly eccentricity_y_in?: number;
  readonly design_method?: BoltDesignMethod;
}

export interface EccentricBoltGroupCheckResult {
  readonly calc: "struct.eccentric_bolt_group";
  readonly status: EccentricBoltGroupStatus;
  readonly detail: EccentricBoltGroupResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface EccentricBoltGroupBlockResult {
  readonly template: "struct.eccentric_bolt_group";
  readonly options: Readonly<Record<string, string | number>>;
}

const ALLOWED_OPTIONS = knownOptionKeys<EccentricBoltGroupCheckSpec>({
  mark: true,
  grid: true,
  bolts: true,
  bolt_diameter_in: true,
  bolt_grade: true,
  shear_planes: true,
  slip_critical: true,
  plate_bearing: true,
  pu_kips: true,
  load_angle_deg: true,
  eccentricity_x_in: true,
  eccentricity_y_in: true,
  design_method: true,
});

const GRID_KEYS = knownOptionKeys<EccentricBoltGridSpec>({
  rows: true,
  cols: true,
  pitch_in: true,
  gage_in: true,
});

const BOLT_COORD_KEYS = knownOptionKeys<EccentricBoltCoordSpec>({
  x_in: true,
  y_in: true,
});

const SLIP_CRITICAL_KEYS = knownOptionKeys<EccentricBoltSlipCriticalSpec>({
  mu_class: true,
  hole_type: true,
  du: true,
  hf: true,
});

const PLATE_BEARING_KEYS = knownOptionKeys<EccentricBoltPlateBearingSpec>({
  t_in: true,
  fu_ksi: true,
  lc_edge_in: true,
  lc_spacing_in: true,
  deformation_considered: true,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNestedOptions(spec: EccentricBoltGroupCheckSpec, label: string): void {
  if (isRecord(spec.grid)) {
    assertKnownOptions(spec.grid, GRID_KEYS, `${label} grid`);
  }
  if (Array.isArray(spec.bolts)) {
    spec.bolts.forEach((bolt, idx) => {
      if (isRecord(bolt)) {
        assertKnownOptions(bolt, BOLT_COORD_KEYS, `${label} bolts[${idx}]`);
      }
    });
  }
  if (isRecord(spec.slip_critical)) {
    assertKnownOptions(spec.slip_critical, SLIP_CRITICAL_KEYS, `${label} slip_critical`);
  }
  if (isRecord(spec.plate_bearing)) {
    assertKnownOptions(spec.plate_bearing, PLATE_BEARING_KEYS, `${label} plate_bearing`);
  }
}

/**
 * Analyze an eccentrically loaded structural bolt group per AISC Steel Construction
 * Manual (16th Ed.) Part 7 and ANSI/AISC 360-22 Chapter J (`struct.eccentric_bolt_group`):
 * exact 2D Instantaneous Center of Rotation (ICR, Crawford & Kulak nonlinear law) and
 * Elastic Vector Method side-by-side, with single-bolt shear (§J3.7), optional plate
 * bearing/tearout (§J3.10), and optional slip-critical (§J3.8, Table J3.1) checks in
 * LRFD or ASD. Read-only.
 */
function eccentricBoltGroupCheck(ctx: ScriptContext, spec: EccentricBoltGroupCheckSpec): EccentricBoltGroupCheckResult {
  assertKnownOptions(spec, ALLOWED_OPTIONS, "structural.eccentricBoltGroupCheck");
  assertNestedOptions(spec, "structural.eccentricBoltGroupCheck");
  const calculation = ctx.calc({ calc: ECCENTRIC_BOLT_GROUP_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`struct.eccentric_bolt_group did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as EccentricBoltGroupResult;
  return { calc: ECCENTRIC_BOLT_GROUP_CALC_ID, status: detail.status, detail, calculation };
}

/**
 * Build a live `struct.eccentric_bolt_group` calculation sheet block spec
 * (`{ template, options }`) to pass directly into
 * `documents.placeCalcBlock(ctx, sheet, block.template, at, { options: block.options })`.
 */
function eccentricBoltGroupBlock(spec: EccentricBoltGroupCheckSpec): EccentricBoltGroupBlockResult {
  assertKnownOptions(spec, ALLOWED_OPTIONS, "structural.eccentricBoltGroupBlock");
  assertNestedOptions(spec, "structural.eccentricBoltGroupBlock");
  const { bolts, ...rest } = spec;
  const built = eccentricBoltGroupSheetOptions({
    ...rest,
    ...(bolts !== undefined ? { bolts: bolts.map((b) => ({ ...b })) } : {}),
  });
  if ("refused" in built) throw new ScriptRunError(`structural.eccentricBoltGroupBlock: ${built.refused}`);
  return { template: ECCENTRIC_BOLT_GROUP_SHEET_ID, options: built.options };
}

export const eccentricBoltGroup = Object.freeze({ eccentricBoltGroupCheck, eccentricBoltGroupBlock });
