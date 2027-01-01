// SPDX-License-Identifier: Apache-2.0
import {
  LOAD_COMBINATIONS_CALC_ID,
  LOAD_COMBINATIONS_SHEET_ID,
  LOAD_EFFECT_CASE_KEYS,
  loadCombinationsSheetOptions,
  loadCombinationsSheetSpec,
  type EarthFactorOption,
  type EvaluatedLoadCombination,
  type LoadCombinationCategory,
  type LoadCombinationEnvelope,
  type LoadCombinationEnvelopeExtreme,
  type LoadCombinationMethod,
  type LoadCombinationMethodInput,
  type LoadCombinationMethodResult,
  type LoadCombinationTerm,
  type LoadCombinationsInput,
  type LoadCombinationsResult,
  type LoadEffectCaseKey,
  type Sourced,
} from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

export type {
  EarthFactorOption,
  EvaluatedLoadCombination,
  LoadCombinationCategory,
  LoadCombinationEnvelope,
  LoadCombinationEnvelopeExtreme,
  LoadCombinationMethod,
  LoadCombinationMethodInput,
  LoadCombinationMethodResult,
  LoadCombinationTerm,
  LoadEffectCaseKey,
};

export interface LoadCombinationSourced {
  readonly value: number;
  readonly source: string;
}

export interface LoadCombinationLoadsSpec {
  readonly D?: LoadCombinationSourced;
  readonly L?: LoadCombinationSourced;
  readonly Lr?: LoadCombinationSourced;
  readonly S?: LoadCombinationSourced;
  readonly R?: LoadCombinationSourced;
  readonly W?: LoadCombinationSourced;
  readonly Eh?: LoadCombinationSourced;
  readonly F?: LoadCombinationSourced;
  readonly H?: LoadCombinationSourced;
}

export interface LoadCombinationEnvelopeSpec {
  /** Design methodology: "LRFD", "ASD", or "both" (default "both"). */
  readonly method?: LoadCombinationMethodInput;
  /** Consistent unit label for the scalar demand effect (e.g. "kip", "lb", "kip.ft", "plf", "psf", "kN"). */
  readonly unit: string;
  /** Named unfactored load effects, each with its explicit { value, source }. */
  readonly loads: LoadCombinationLoadsSpec;
  /** Evaluate wind in both +W and -W directions (default true). */
  readonly reversibleWind?: boolean;
  /** Companion live-load factor f1 in LRFD Comb. 3, 4 and 6 (§2.3.1 Exception 1): 1 by default. Use 0.5 only where the exception applies. */
  readonly liveFactorInCompanion?: 0.5 | 1;
  /** Companion snow-load factor f2 in LRFD seismic Comb. 6: 0.15 (default per ASCE 7-22 §2.3.6), or 0.2 | 0.5 | 0.7. */
  readonly snowFactorInSeismic?: 0.15 | 0.2 | 0.5 | 0.7;
  /** Required with Eh. Design spectral acceleration S_DS (g) for vertical seismic effect Ev = 0.2·S_DS·D (§12.4.2.2). */
  readonly sds?: LoadCombinationSourced;
  /** Redundancy factor rho (1.0 or 1.3 per ASCE 7-22 §12.3.4). */
  readonly rho?: LoadCombinationSourced;
  /** Overstrength factor Omega_0 >= 1.0 (§12.4.3). When given with Eh, evaluates separate overstrength combinations. */
  readonly omega0?: LoadCombinationSourced;
  /** Explicit earth pressure factors { max, min } when H is present (min <= max). */
  readonly earthFactor?: EarthFactorOption;
}

export interface LoadCombinationEnvelopeResult extends LoadCombinationsResult {
  readonly calc: "struct.load_combinations";
  readonly warnings: readonly string[];
}

export interface LoadCombinationsBlockSpec extends LoadCombinationEnvelopeSpec {
  /** Optional member/element mark shown in the calculation sheet block title (e.g. "Col C-3", "SW-1"). */
  readonly mark?: string;
}

export interface LoadCombinationsBlock {
  readonly template: "struct.load_combinations";
  readonly options: Readonly<Record<string, string | number | boolean>>;
}

const ENVELOPE_KEYS = knownOptionKeys<LoadCombinationEnvelopeSpec>({
  method: true,
  unit: true,
  loads: true,
  reversibleWind: true,
  liveFactorInCompanion: true,
  snowFactorInSeismic: true,
  sds: true,
  rho: true,
  omega0: true,
  earthFactor: true,
});

const BLOCK_KEYS = knownOptionKeys<LoadCombinationsBlockSpec>({
  method: true,
  unit: true,
  loads: true,
  reversibleWind: true,
  liveFactorInCompanion: true,
  snowFactorInSeismic: true,
  sds: true,
  rho: true,
  omega0: true,
  earthFactor: true,
  mark: true,
});

const LOADS_KEYS = knownOptionKeys<LoadCombinationLoadsSpec>({
  D: true,
  L: true,
  Lr: true,
  S: true,
  R: true,
  W: true,
  Eh: true,
  F: true,
  H: true,
});

const SOURCED_KEYS = knownOptionKeys<Sourced>({ value: true, source: true });
const EARTH_KEYS = knownOptionKeys<EarthFactorOption>({ max: true, min: true });

function checkSourced(obj: unknown, label: string): void {
  if (obj !== undefined && typeof obj === "object" && obj !== null && !Array.isArray(obj)) {
    assertKnownOptions(obj as Record<string, unknown>, SOURCED_KEYS, label);
  }
}

function toCalcInput(spec: LoadCombinationEnvelopeSpec, caller: string): LoadCombinationsInput {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    throw new ScriptRunError(`${caller} expects an options object with { unit, loads, ... }.`);
  }
  if (spec.loads !== undefined && typeof spec.loads === "object" && spec.loads !== null && !Array.isArray(spec.loads)) {
    assertKnownOptions(spec.loads as Record<string, unknown>, LOADS_KEYS, `${caller}.loads`);
    for (const k of LOAD_EFFECT_CASE_KEYS) {
      checkSourced(spec.loads[k], `${caller}.loads.${k}`);
    }
  }
  checkSourced(spec.sds, `${caller}.sds`);
  checkSourced(spec.rho, `${caller}.rho`);
  checkSourced(spec.omega0, `${caller}.omega0`);
  if (spec.earthFactor !== undefined && typeof spec.earthFactor === "object" && spec.earthFactor !== null && !Array.isArray(spec.earthFactor)) {
    assertKnownOptions(spec.earthFactor, EARTH_KEYS, `${caller}.earthFactor`);
  }
  return {
    ...(spec.method !== undefined ? { method: spec.method } : {}),
    unit: spec.unit,
    loads: spec.loads,
    ...(spec.reversibleWind !== undefined ? { reversible_wind: spec.reversibleWind } : {}),
    ...(spec.liveFactorInCompanion !== undefined ? { live_factor_in_companion: spec.liveFactorInCompanion } : {}),
    ...(spec.snowFactorInSeismic !== undefined ? { snow_factor_in_seismic: spec.snowFactorInSeismic } : {}),
    ...(spec.sds !== undefined ? { sds: spec.sds } : {}),
    ...(spec.rho !== undefined ? { rho: spec.rho } : {}),
    ...(spec.omega0 !== undefined ? { omega0: spec.omega0 } : {}),
    ...(spec.earthFactor !== undefined ? { earth_factor: spec.earthFactor } : {}),
  };
}

/**
 * Evaluate ASCE/SEI 7-22 LRFD (§2.3.1 / §2.3.6) and/or ASD (§2.4.1 / §2.4.5)
 * load combinations and controlling max/min envelopes (plus optional §12.4.3
 * seismic overstrength envelopes) on unfactored scalar load effects via
 * `struct.load_combinations`. Read only.
 */
function loadCombinationEnvelope(ctx: ScriptContext, spec: LoadCombinationEnvelopeSpec): LoadCombinationEnvelopeResult {
  assertKnownOptions(spec, ENVELOPE_KEYS, "structural.loadCombinationEnvelope");
  const inputs = toCalcInput(spec, "structural.loadCombinationEnvelope");
  const calculation = ctx.calc({ calc: LOAD_COMBINATIONS_CALC_ID, inputs });
  if (!calculation.ok) throw new ScriptRunError(`${LOAD_COMBINATIONS_CALC_ID} did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as LoadCombinationsResult;
  const warnings = calculation.run.issues.filter((i) => i.severity === "warning").map((i) => i.message);
  return { calc: "struct.load_combinations", ...detail, warnings };
}

/**
 * Build a live `struct.load_combinations` calculation block specification for
 * `documents.placeCalcBlock`. Validates every option upfront so bad inputs fail
 * immediately rather than on sheet render.
 */
function loadCombinationsBlock(spec: LoadCombinationsBlockSpec): LoadCombinationsBlock {
  assertKnownOptions(spec, BLOCK_KEYS, "structural.loadCombinationsBlock");
  const inputs = toCalcInput(spec, "structural.loadCombinationsBlock");
  const options = loadCombinationsSheetOptions(inputs, spec.mark);
  const check = loadCombinationsSheetSpec({ options });
  if ("refused" in check) throw new ScriptRunError(`structural.loadCombinationsBlock: ${check.refused}`);
  return { template: LOAD_COMBINATIONS_SHEET_ID, options };
}

export const loadCombinationKit = Object.freeze({ loadCombinationEnvelope, loadCombinationsBlock });
