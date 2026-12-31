import {
  ACI_PUNCHING_SHEAR_CALC_ID,
  ACI_PUNCHING_SHEAR_SHEET_ID,
  aciPunchingShearInputsFromOptions,
  aciPunchingShearSheetOptions,
  type AciPunchingColumnLocation,
  type AciPunchingShearInput,
  type AciPunchingShearResult,
  type AciPunchingVcEquation,
} from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

/**
 * ACI 318-19 Chapter 22 two-way (punching) shear & eccentric unbalanced moment
 * transfer (`struct.aci_punching_shear`) from a script: run the calculation on
 * typed inputs with explicit concrete strength provenance, and build validated
 * live calc sheet block options for `documents.placeCalcBlock`.
 */

export type { AciPunchingColumnLocation, AciPunchingShearInput, AciPunchingShearResult, AciPunchingVcEquation };

export interface AciPunchingShearCheckSpec {
  readonly mark?: string;
  readonly column_location: AciPunchingColumnLocation;
  readonly c1_in: number;
  readonly c2_in: number;
  readonly d_in: number;
  readonly edge_offset_in?: number;
  readonly fc_psi: { readonly value: number; readonly source: string };
  readonly lambda?: number;
  readonly vu_kip: number;
  /** About the critical section centroid. Confirm explicit zero at an edge or corner. */
  readonly mu_kip_ft?: number;
  readonly is_isolated_footing?: boolean;
}

export interface AciPunchingShearCheckResult {
  readonly calc: "struct.aci_punching_shear";
  readonly status: AciPunchingShearResult["status"];
  readonly utilization: number;
  readonly detail: AciPunchingShearResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface AciPunchingShearBlock {
  readonly template: "struct.aci_punching_shear";
  readonly options: Readonly<Record<string, string | number | boolean>>;
}

const PUNCHING_SHEAR_OPTIONS = knownOptionKeys<AciPunchingShearCheckSpec>({
  mark: true,
  column_location: true,
  c1_in: true,
  c2_in: true,
  d_in: true,
  edge_offset_in: true,
  fc_psi: true,
  lambda: true,
  vu_kip: true,
  mu_kip_ft: true,
  is_isolated_footing: true,
});

const FC_SOURCE_OPTIONS = knownOptionKeys<{ readonly value: number; readonly source: string }>({
  value: true,
  source: true,
});

function validatePunchingSpec(spec: AciPunchingShearCheckSpec, helper: string): AciPunchingShearInput {
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) {
    throw new ScriptRunError(`${helper}: pass an object with column_location, c1_in, c2_in, d_in, fc_psi: { value, source }, and vu_kip.`);
  }
  assertKnownOptions(spec, PUNCHING_SHEAR_OPTIONS, helper);
  if (spec.fc_psi !== undefined && spec.fc_psi !== null && typeof spec.fc_psi === "object" && !Array.isArray(spec.fc_psi)) {
    assertKnownOptions(spec.fc_psi, FC_SOURCE_OPTIONS, `${helper}.fc_psi`);
  }
  return spec;
}

/** Run `struct.aci_punching_shear` on typed inputs (ACI 318-19 Chapter 22 two-way punching shear & unbalanced moment transfer). Read only. */
function aciPunchingShearCheck(ctx: ScriptContext, spec: AciPunchingShearCheckSpec): AciPunchingShearCheckResult {
  const input = validatePunchingSpec(spec, "structural.aciPunchingShearCheck");
  const calculation = ctx.calc({ calc: ACI_PUNCHING_SHEAR_CALC_ID, inputs: input });
  if (!calculation.ok) throw new ScriptRunError(`struct.aci_punching_shear did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as AciPunchingShearResult;
  return {
    calc: ACI_PUNCHING_SHEAR_CALC_ID,
    status: detail.status,
    utilization: detail.utilization,
    detail,
    calculation,
  };
}

/** Build validated `{ template, options }` for `documents.placeCalcBlock(ctx, sheet, block.template, at, { options: block.options })`. */
function aciPunchingShearBlock(spec: AciPunchingShearCheckSpec): AciPunchingShearBlock {
  const helper = "structural.aciPunchingShearBlock";
  const input = validatePunchingSpec(spec, helper);
  let options: Readonly<Record<string, string | number | boolean>>;
  try {
    options = aciPunchingShearSheetOptions(input);
  } catch (err) {
    throw new ScriptRunError(`${helper}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const back = aciPunchingShearInputsFromOptions(options);
  if ("refused" in back) throw new ScriptRunError(`${helper}: ${back.refused}`);
  return { template: ACI_PUNCHING_SHEAR_SHEET_ID, options };
}

export const aciPunchingShearKit = Object.freeze({ aciPunchingShearCheck, aciPunchingShearBlock });
