// SPDX-License-Identifier: Apache-2.0
import {
  WIND_VERTICAL_CALC_ID,
  WIND_VERTICAL_SHEET_ID,
  windVerticalInputSchema,
  windVerticalInputsFromOptions,
  windVerticalSheetOptions,
  type WindExposure,
  type WindVerticalInput,
  type WindVerticalLevelResult,
  type WindVerticalParapetResult,
  type WindVerticalResult,
} from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

/**
 * ASCE 7-22 Ch. 27 MWFRS vertical distribution of wind pressures to horizontal
 * diaphragms (`struct.wind_vertical`) from a script: run the calculation on
 * explicitly sourced site/code inputs and build live calculation sheet blocks
 * for `documents.placeCalcBlock`.
 */

export interface WindVerticalSourcedNumber {
  readonly value: number;
  readonly source: string;
}

export interface WindVerticalSourcedExposure {
  readonly value: WindExposure;
  readonly source: string;
}

export interface WindVerticalLevelSpec {
  /** Diaphragm level label (e.g. "Level 2", "Roof"). */
  readonly name: string;
  /** Diaphragm elevation above base z = 0, ft (strictly positive, strictly increasing). */
  readonly elevationFt: number;
  /** Optional tributary building width normal to wind for setbacks, ft (overrides default widthFt). */
  readonly widthFt?: number;
}

export interface WindVerticalParapetSpec {
  /** Parapet height above top (roof) diaphragm, ft. */
  readonly heightFt: number;
  /** Combined net pressure coefficient GCpn per ASCE 7-22 §27.3.4 with its source. */
  readonly gcpn: WindVerticalSourcedNumber;
}

export interface WindVerticalSpec {
  /** Basic wind speed V, mph, with its source. */
  readonly vMph: WindVerticalSourcedNumber;
  /** Wind exposure category ("B" | "C" | "D") per ASCE 7-22 §26.7, with its source. */
  readonly exposure: WindVerticalSourcedExposure;
  /** Wind directionality factor Kd (Table 26.6-1), with its source. */
  readonly kd: WindVerticalSourcedNumber;
  /** Topographic factor Kzt (§26.8.2), with its source. */
  readonly kzt: WindVerticalSourcedNumber;
  /** Optional ground elevation factor Ke (§26.9). Omit to use conservative 1.0 with a Not checked warning. */
  readonly ke?: WindVerticalSourcedNumber;
  /** Gust-effect factor G (§26.11), with its source. */
  readonly g: WindVerticalSourcedNumber;
  /** Windward wall external pressure coefficient Cp (Fig. 27.3-1, typically 0.8), with its source. */
  readonly cpWindward: WindVerticalSourcedNumber;
  /** Leeward wall external pressure coefficient Cp (Fig. 27.3-1, typically -0.5 to -0.2), with its source. */
  readonly cpLeeward: WindVerticalSourcedNumber;
  /** Default building width normal to wind, ft (may be overridden per level for setbacks). */
  readonly widthFt: number;
  /** Optional minimum wall wind pressure, psf (defaults to 16 psf per ASCE 7-22 §27.1.5). */
  readonly minPressurePsf?: number;
  /** Ordered diaphragm levels above base z = 0 (strictly increasing elevationFt > 0). */
  readonly levels: readonly WindVerticalLevelSpec[];
  /** Optional roof parapet above the highest diaphragm per ASCE 7-22 §27.3.4. */
  readonly parapet?: WindVerticalParapetSpec;
}

export interface WindVerticalBlockSpec extends WindVerticalSpec {
  /** Optional short label appended to the block title (e.g. "East-West Wind"). */
  readonly mark?: string;
}

export interface WindVerticalScriptResult {
  readonly calc: "struct.wind_vertical";
  readonly detail: WindVerticalResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface WindVerticalBlock {
  readonly template: "struct.wind_vertical";
  readonly options: Readonly<Record<string, string | number>>;
}

export type { WindExposure, WindVerticalLevelResult, WindVerticalParapetResult, WindVerticalResult };

const SOURCED_KEYS = knownOptionKeys<WindVerticalSourcedNumber>({ value: true, source: true });
const LEVEL_KEYS = knownOptionKeys<WindVerticalLevelSpec>({ name: true, elevationFt: true, widthFt: true });
const PARAPET_KEYS = knownOptionKeys<WindVerticalParapetSpec>({ heightFt: true, gcpn: true });
const WIND_VERTICAL_KEYS = knownOptionKeys<WindVerticalSpec>({
  vMph: true,
  exposure: true,
  kd: true,
  kzt: true,
  ke: true,
  g: true,
  cpWindward: true,
  cpLeeward: true,
  widthFt: true,
  minPressurePsf: true,
  levels: true,
  parapet: true,
});
const WIND_VERTICAL_BLOCK_KEYS = knownOptionKeys<WindVerticalBlockSpec>({
  vMph: true,
  exposure: true,
  kd: true,
  kzt: true,
  ke: true,
  g: true,
  cpWindward: true,
  cpLeeward: true,
  widthFt: true,
  minPressurePsf: true,
  levels: true,
  parapet: true,
  mark: true,
});

function checkSourced(value: unknown, where: string): void {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    assertKnownOptions(value as Record<string, unknown>, SOURCED_KEYS, where);
  }
}

function toCalcInputs(spec: WindVerticalSpec, helper: string): WindVerticalInput {
  checkSourced(spec.vMph, `${helper} vMph`);
  checkSourced(spec.exposure, `${helper} exposure`);
  checkSourced(spec.kd, `${helper} kd`);
  checkSourced(spec.kzt, `${helper} kzt`);
  if (spec.ke !== undefined) checkSourced(spec.ke, `${helper} ke`);
  checkSourced(spec.g, `${helper} g`);
  checkSourced(spec.cpWindward, `${helper} cpWindward`);
  checkSourced(spec.cpLeeward, `${helper} cpLeeward`);

  if (!Array.isArray(spec.levels)) {
    throw new ScriptRunError(`${helper}: levels must be an ordered list of diaphragm levels above base z = 0.`);
  }
  const rawLevels: readonly WindVerticalLevelSpec[] = spec.levels;
  const levels = rawLevels.map((lvl, idx) => {
    if (lvl === null || typeof lvl !== "object" || Array.isArray(lvl)) {
      throw new ScriptRunError(`${helper}: levels[${idx}] must be an object with name and elevationFt.`);
    }
    assertKnownOptions(lvl, LEVEL_KEYS, `${helper} levels[${idx}]`);
    return {
      name: lvl.name,
      elevation_ft: lvl.elevationFt,
      ...(lvl.widthFt !== undefined ? { width_ft: lvl.widthFt } : {}),
    };
  });

  let parapet: WindVerticalInput["parapet"];
  if (spec.parapet !== undefined) {
    if (spec.parapet === null || typeof spec.parapet !== "object" || Array.isArray(spec.parapet)) {
      throw new ScriptRunError(`${helper}: parapet must be an object with heightFt and gcpn.`);
    }
    assertKnownOptions(spec.parapet, PARAPET_KEYS, `${helper} parapet`);
    checkSourced(spec.parapet.gcpn, `${helper} parapet.gcpn`);
    parapet = {
      height_ft: spec.parapet.heightFt,
      gcpn: spec.parapet.gcpn,
    };
  }

  return {
    v_mph: spec.vMph,
    exposure: spec.exposure,
    kd: spec.kd,
    kzt: spec.kzt,
    ...(spec.ke !== undefined ? { ke: spec.ke } : {}),
    g: spec.g,
    cp_windward: spec.cpWindward,
    cp_leeward: spec.cpLeeward,
    width_ft: spec.widthFt,
    ...(spec.minPressurePsf !== undefined ? { min_pressure_psf: spec.minPressurePsf } : {}),
    levels,
    ...(parapet !== undefined ? { parapet } : {}),
  };
}

/**
 * Run ASCE 7-22 Ch. 27 MWFRS vertical distribution of wind pressures to
 * horizontal diaphragms (`struct.wind_vertical`). Read only.
 */
function windVertical(ctx: ScriptContext, spec: WindVerticalSpec): WindVerticalScriptResult {
  const helper = "structural.windVertical";
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) {
    throw new ScriptRunError(`${helper} takes a wind vertical distribution spec object.`);
  }
  assertKnownOptions(spec, WIND_VERTICAL_KEYS, helper);
  const inputs = toCalcInputs(spec, helper);
  const calculation = ctx.calc({ calc: WIND_VERTICAL_CALC_ID, inputs });
  if (!calculation.ok) throw new ScriptRunError(`${WIND_VERTICAL_CALC_ID} did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as WindVerticalResult;
  return { calc: WIND_VERTICAL_CALC_ID, detail, calculation };
}

/**
 * Build a validated live calculation sheet block for `struct.wind_vertical`
 * ready to pass to `documents.placeCalcBlock(ctx, sheet, block.template, at, { options: block.options })`.
 */
function windVerticalBlock(spec: WindVerticalBlockSpec): WindVerticalBlock {
  const helper = "structural.windVerticalBlock";
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) {
    throw new ScriptRunError(`${helper} takes a wind vertical distribution block spec object.`);
  }
  assertKnownOptions(spec, WIND_VERTICAL_BLOCK_KEYS, helper);
  const inputs = toCalcInputs(spec, helper);
  const parsed = windVerticalInputSchema.safeParse(inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ScriptRunError(`${helper}: ${first ? `${first.path.join(".") || "spec"}: ${first.message}` : "invalid inputs"}`);
  }
  if (spec.mark !== undefined && typeof spec.mark !== "string") {
    throw new ScriptRunError(`${helper}: mark must be a string.`);
  }
  const options = windVerticalSheetOptions(inputs, spec.mark);
  const back = windVerticalInputsFromOptions(options);
  if ("refused" in back) throw new ScriptRunError(`${helper}: ${back.refused}`);
  return { template: WIND_VERTICAL_SHEET_ID, options };
}

export const windVerticalKit = Object.freeze({ windVertical, windVerticalBlock });
