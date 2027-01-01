// SPDX-License-Identifier: Apache-2.0
import { defineCalc, isCalcUnit, type CalcOutput, type CalcUnit } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import {
  CalcRangeError,
  givenCite,
  notChecked,
  roundTo,
  sourced,
  type CalcCitation,
  type CalcIssueRow,
  type CalcStepRow,
  type CalcValueRow,
  type Sourced,
} from "./calc-inputs";
import { LOAD_COMBINATIONS_CALC_ID, LOAD_COMBINATIONS_CALC_VERSION } from "./load-combinations-id";
import { LOAD_COMBINATIONS_REFERENCES } from "./load-combinations-references";

/**
 * `struct.load_combinations`: ASCE/SEI 7-22 Chapter 2 load combination
 * envelope calculator for Strength Design (LRFD: §2.3.1 basic, §2.3.6 seismic
 * & §12.4.3 overstrength) and Allowable Stress Design (ASD: §2.4.1 basic,
 * §2.4.5 seismic & §12.4.3 overstrength) (#2318).
 *
 * Load combinations are linear across any consistent scalar structural demand
 * effect (axial force, shear, moment, reaction, line load or stress) in the
 * caller's explicit `unit`. Every load case (`D`, `L`, `Lr`, `S`, `R`, `W`,
 * `Eh`, `F`, `H`) and every seismic parameter (`sds`, `rho`, `omega0`) carries
 * its explicit `{ value, source }`: none are invented or silently defaulted.
 *
 * ASCE 7-22 maps ground snow load `S` at strength level (Chapter 7), so basic
 * and seismic snow factors follow published ASCE 7-22 values:
 *   - LRFD §2.3.1: 1.0S (primary, Comb. 3), 0.3S (companion, Comb. 2 & 4)
 *   - LRFD §2.3.6: 0.15S default in Comb. 6 (configurable via `snow_factor_in_seismic`)
 *   - ASD  §2.4.1: 0.7S (Comb. 3), 0.525S = 0.75×0.7S (Comb. 4 & 6a)
 *   - ASD  §2.4.5: 0.1S default in Comb. 9 (when LRFD `snow_factor_in_seismic` is 0.15)
 */

export { LOAD_COMBINATIONS_CALC_ID, LOAD_COMBINATIONS_CALC_VERSION } from "./load-combinations-id";

const asce = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "ASCE/SEI 7",
  edition: "7-22",
  clause,
  detail,
  text: `ASCE 7-22 ${clause}: ${detail}`,
});

export const LOAD_COMBINATIONS_INPUTS_NOTE =
  "Inputs taken as given: every unfactored load effect (D, L, Lr, S, R, W, Eh, F, H) and seismic parameter (S_DS, rho, Omega_0) comes from the project's gravity takeoff, lateral analysis, hazard report or ASCE 7-22 tables; none are built in. Snow load S follows ASCE 7-22 strength-level load factors (1.0S / 0.3S / 0.15S in LRFD; 0.7S / 0.525S / 0.1S in ASD). Compare controlling combinations with a hand check from the same inputs (the calc's reference cases show four).";

export const LOAD_COMBINATIONS_SCOPE_NOTE =
  "Scalar linear load combination envelope only (ASCE 7-22 §2.3.1, §2.3.6, §2.4.1, §2.4.5 and §12.4.3 overstrength). Outside this check: extraordinary events (§2.5), self-straining thermal/shrinkage loads T, flood Fa, ice Di/Wi, tornado WT, orthogonal seismic direction combinations (§12.5.3), live-load pattern/skip loading, and material-specific resistance or load-duration factors.";

export const ASCE7_22_COMBO_CITES = {
  lrfdBasic: asce("§2.3.1", "Basic strength design (LRFD) load combinations 1 through 5"),
  lrfdLiveException: asce("§2.3.1 Exception 1", "Companion live load factor f1 = 0.5 for L0 <= 100 psf (excluding garages and public assembly); otherwise f1 = 1.0"),
  lrfdSeismic: asce("§2.3.6", "Strength design (LRFD) load combinations with seismic load effects (Combinations 6 and 7)"),
  asdBasic: asce("§2.4.1", "Basic allowable stress design (ASD) load combinations 1 through 7"),
  asdSeismic: asce("§2.4.5", "Allowable stress design (ASD) load combinations with seismic load effects (Combinations 8, 9 and 10)"),
  seismicVertical: asce("§12.4.2.2", "Vertical seismic load effect Ev = 0.2 · S_DS · D"),
  redundancy: asce("§12.3.4", "Redundancy factor rho (1.0 or 1.3) applied to horizontal seismic effect QE"),
  overstrength: asce("§12.4.3", "Seismic load effects including overstrength factor Omega_0 applied to QE"),
  earthFluid: asce("§2.3.1 / §2.4.1", "Fluid load F takes the dead-load factor; lateral earth pressure H uses max factor when adding and min factor when permanently counteracting"),
} as const;

export const LOAD_EFFECT_CASE_KEYS = ["D", "L", "Lr", "S", "R", "W", "Eh", "F", "H"] as const;
export type LoadEffectCaseKey = (typeof LOAD_EFFECT_CASE_KEYS)[number];

export const LOAD_EFFECT_CASE_LABELS: Readonly<Record<LoadEffectCaseKey, string>> = {
  D: "Dead load",
  L: "Floor live load",
  Lr: "Roof live load",
  S: "Snow load (ASCE 7-22 strength-level)",
  R: "Rain load",
  W: "Wind load (strength-level)",
  Eh: "Horizontal seismic load effect (Q_E)",
  F: "Fluid load",
  H: "Lateral earth / groundwater load",
};

const sourcedLoad = () => sourced(z.number().finite().min(-1e9).max(1e9));

export const loadEffectsMapSchema = z
  .object({
    D: sourcedLoad().optional(),
    L: sourcedLoad().optional(),
    Lr: sourcedLoad().optional(),
    S: sourcedLoad().optional(),
    R: sourcedLoad().optional(),
    W: sourcedLoad().optional(),
    Eh: sourcedLoad().optional(),
    F: sourcedLoad().optional(),
    H: sourcedLoad().optional(),
  })
  .strict();

export const earthFactorOptionSchema = z
  .object({
    /** Factor on H when lateral earth pressure adds to the primary variable load effect (default 1.6 LRFD / 1.0 ASD). */
    max: z.number().finite().min(0).max(5),
    /** Factor on H when permanent lateral earth pressure counteracts the primary load effect (default 0.9 LRFD / 0.6 ASD; use 0 if non-permanent). */
    min: z.number().finite().min(0).max(5),
  })
  .strict();

export const loadCombinationsInputSchema = z
  .object({
    /** Design methodology to evaluate: "LRFD", "ASD", or "both" (default "both"). */
    method: z.enum(["LRFD", "ASD", "both"]).default("both"),
    /** Explicit consistent unit label for all scalar demand effects (e.g. "kip", "lb", "kip.ft", "plf", "psf", "kN", "kN.m"). */
    unit: z.string().trim().min(1, "Give a non-empty consistent unit label (e.g. kip, lb, kip.ft, plf, psf, kN)").max(32),
    /** Named unfactored load effects, each carrying its explicit { value, source }. Supply at least one load case. */
    loads: loadEffectsMapSchema,
    /** Evaluate wind in both +W and -W directions (default true). Set false only when W is already signed for a one-way check. */
    reversible_wind: z.boolean().optional(),
    /** Companion live-load factor f1 in LRFD Comb. 3, 4 and 6 (§2.3.1 Exception 1): 1.0 by default. Choose 0.5 only for eligible occupancies with L0 <= 100 psf. */
    live_factor_in_companion: z.union([z.literal(0.5), z.literal(1)]).optional(),
    /** Companion snow-load factor f2 in LRFD seismic Comb. 6: 0.15 (default per ASCE 7-22 §2.3.6 strength-level snow), or 0.2 / 0.5 / 0.7 where roof configuration or local amendment requires higher retention. */
    snow_factor_in_seismic: z.union([z.literal(0.15), z.literal(0.2), z.literal(0.5), z.literal(0.7)]).optional(),
    /** Design spectral acceleration at short periods S_DS (in g) for vertical seismic effect Ev = 0.2·S_DS·D (§12.4.2.2). Required whenever loads.Eh is supplied. */
    sds: sourced(z.number().finite().min(0).max(10)).optional(),
    /** Redundancy factor rho (1.0 or 1.3 per ASCE 7-22 §12.3.4). When Eh is supplied without rho, defaults to 1.0 with an explicit Not checked warning. */
    rho: sourced(z.number().finite().min(1).max(1.3)).optional(),
    /** Seismic overstrength factor Omega_0 >= 1.0 (ASCE 7-22 Table 12.2-1 / §12.4.3). When supplied alongside Eh, also evaluates separate overstrength combinations and envelope. */
    omega0: sourced(z.number().finite().min(1).max(5)).optional(),
    /** Optional explicit factors on lateral earth load H (min <= max). Defaults to { max: 1.6, min: 0.9 } (LRFD) and { max: 1.0, min: 0.6 } (ASD). */
    earth_factor: earthFactorOptionSchema.optional(),
  })
  .strict()
  .superRefine((i, ctx) => {
    const present = LOAD_EFFECT_CASE_KEYS.filter((k) => i.loads[k] !== undefined);
    if (present.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["loads"],
        message: "Give at least one named load effect (D, L, Lr, S, R, W, Eh, F, or H) with its source.",
      });
    }
    if (i.rho !== undefined && i.rho.value !== 1 && i.rho.value !== 1.3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["rho", "value"],
        message: "Redundancy factor rho must be 1.0 or 1.3 per ASCE 7-22 §12.3.4.",
      });
    }
    if (i.loads.Eh !== undefined && i.sds === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sds"],
        message: "Supply sds with its source when providing loads.Eh so vertical seismic effects can be calculated.",
      });
    }
    if (i.loads.Eh === undefined) {
      if (i.sds !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["sds"],
          message: "Supply loads.Eh (use value 0 if horizontal seismic demand is zero on this member) when providing sds for seismic combinations.",
        });
      }
      if (i.rho !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["rho"],
          message: "Supply loads.Eh when providing redundancy factor rho.",
        });
      }
      if (i.omega0 !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["omega0"],
          message: "Supply loads.Eh when providing overstrength factor omega0.",
        });
      }
    }
    if (i.earth_factor !== undefined) {
      if (i.loads.H === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["earth_factor"],
          message: "Supply loads.H when providing earth_factor.",
        });
      } else if (i.earth_factor.min > i.earth_factor.max) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["earth_factor", "min"],
          message: "earth_factor.min cannot exceed earth_factor.max.",
        });
      }
    }
  });

export type LoadCombinationsInput = z.input<typeof loadCombinationsInputSchema>;
export type LoadCombinationMethod = "LRFD" | "ASD";
export type LoadCombinationMethodInput = "LRFD" | "ASD" | "both";
export type LoadCombinationCategory = "basic" | "seismic" | "overstrength";
export type EarthFactorOption = z.infer<typeof earthFactorOptionSchema>;
export type LoadEffectMap = z.input<typeof loadEffectsMapSchema>;

export interface LoadCombinationTerm {
  readonly loadCase: LoadEffectCaseKey;
  readonly factor: number;
  readonly unfactored: number;
  readonly contribution: number;
}

export interface EvaluatedLoadCombination {
  readonly id: string;
  readonly clause: string;
  readonly method: LoadCombinationMethod;
  readonly category: LoadCombinationCategory;
  readonly label: string;
  readonly equation: string;
  readonly value: number;
  readonly terms: readonly LoadCombinationTerm[];
}

export interface LoadCombinationEnvelopeExtreme {
  readonly id: string;
  readonly clause: string;
  readonly label: string;
  readonly equation: string;
  readonly value: number;
}

export interface LoadCombinationEnvelope {
  readonly governingMax: LoadCombinationEnvelopeExtreme;
  readonly governingMin: LoadCombinationEnvelopeExtreme;
  /** True when governingMax.value > 0 and governingMin.value < 0 (load effect reverses sign, e.g. uplift or lateral reversal). */
  readonly hasReversal: boolean;
  /** Peak absolute magnitude max(|governingMax.value|, |governingMin.value|). */
  readonly governingAbsMax: number;
}

export interface LoadCombinationMethodResult {
  readonly method: LoadCombinationMethod;
  readonly combinations: readonly EvaluatedLoadCombination[];
  /** Controlling envelope across basic (§2.3.1 / §2.4.1) and standard seismic (§2.3.6 / §2.4.5) combinations (excludes overstrength). */
  readonly envelope: LoadCombinationEnvelope;
  /** Separate controlling envelope across seismic overstrength combinations (§2.3.6 / §2.4.5 with Omega_0 per §12.4.3), or null when omega0 is omitted. */
  readonly overstrengthEnvelope: LoadCombinationEnvelope | null;
}

export interface LoadCombinationsResult {
  readonly unit: string;
  readonly method: LoadCombinationMethodInput;
  readonly activeCases: readonly LoadEffectCaseKey[];
  readonly reversibleWind: boolean;
  readonly liveFactorInCompanion: 0.5 | 1;
  readonly snowFactorInSeismicLrfd: 0.15 | 0.2 | 0.5 | 0.7;
  readonly snowFactorInSeismicAsd: number;
  readonly sds: number | null;
  readonly evIncluded: boolean;
  readonly rho: number | null;
  readonly rhoDefaulted: boolean;
  readonly omega0: number | null;
  readonly lrfd: LoadCombinationMethodResult | null;
  readonly asd: LoadCombinationMethodResult | null;
  readonly combinations: readonly EvaluatedLoadCombination[];
}

const cleanCoeff = (v: number): number => {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
};

const fmtCoeff = (v: number): string => {
  const c = cleanCoeff(Math.abs(v));
  return String(c);
};

function formatEquation(terms: readonly LoadCombinationTerm[]): string {
  if (terms.length === 0) return "0";
  let out = "";
  for (const t of terms) {
    const f = cleanCoeff(t.factor);
    const absText = Math.abs(f) === 1 ? "" : fmtCoeff(f);
    if (!out) {
      out = `${f < 0 ? "-" : ""}${absText}${t.loadCase}`;
    } else {
      out += `${f < 0 ? " - " : " + "}${absText}${t.loadCase}`;
    }
  }
  return out;
}

function buildEnvelope(combos: readonly EvaluatedLoadCombination[]): LoadCombinationEnvelope {
  const first = combos[0];
  if (!first) throw new CalcRangeError();
  let maxCombo = first;
  let minCombo = first;
  for (let idx = 1; idx < combos.length; idx++) {
    const c = combos[idx];
    if (!c) continue;
    if (c.value > maxCombo.value) maxCombo = c;
    if (c.value < minCombo.value) minCombo = c;
  }
  const toExtreme = (c: EvaluatedLoadCombination): LoadCombinationEnvelopeExtreme => ({
    id: c.id,
    clause: c.clause,
    label: c.label,
    equation: c.equation,
    value: c.value,
  });
  return {
    governingMax: toExtreme(maxCombo),
    governingMin: toExtreme(minCombo),
    hasReversal: maxCombo.value > 0 && minCombo.value < 0,
    governingAbsMax: roundTo(Math.max(Math.abs(maxCombo.value), Math.abs(minCombo.value)), 4),
  };
}

interface RawSpec {
  readonly id: string;
  readonly clause: string;
  readonly method: LoadCombinationMethod;
  readonly category: LoadCombinationCategory;
  readonly label: string;
  readonly factors: readonly (readonly [LoadEffectCaseKey, number])[];
}

function evaluateMethod(
  method: LoadCombinationMethod,
  i: z.output<typeof loadCombinationsInputSchema>,
  f1: 0.5 | 1,
  f2Lrfd: 0.15 | 0.2 | 0.5 | 0.7,
  f2Asd: number,
  rhoVal: number,
): LoadCombinationMethodResult {
  const loads = i.loads;
  const has = (k: LoadEffectCaseKey): boolean => loads[k] !== undefined;
  const reversibleWind = i.reversible_wind ?? true;
  const windSigns: readonly (1 | -1)[] = reversibleWind ? [1, -1] : [1];
  const signSuffix = (s: 1 | -1, sym: string) => (s > 0 ? `+${sym}` : `-${sym}`);
  const signId = (s: 1 | -1, sym: string) => (s > 0 ? `${sym}+` : `${sym}-`);

  const roofCases = (["Lr", "S", "R"] as const).filter((k) => has(k));
  const raw: RawSpec[] = [];

  const pushSpec = (
    id: string,
    clause: string,
    category: LoadCombinationCategory,
    label: string,
    entries: readonly (readonly [LoadEffectCaseKey, number])[],
    fluidFactor: number,
  ) => {
    const kept: [LoadEffectCaseKey, number][] = [];
    for (const [k, f] of entries) {
      const cf = cleanCoeff(f);
      if (has(k) && cf !== 0) kept.push([k, cf]);
    }
    if (has("F") && fluidFactor !== 0) kept.push(["F", cleanCoeff(fluidFactor)]);

    if (!has("H")) {
      if (kept.length > 0) raw.push({ id, clause, method, category, label, factors: kept });
      return;
    }

    const defaultH = method === "LRFD" ? { max: 1.6, min: 0.9 } : { max: 1.0, min: 0.6 };
    const hMax = cleanCoeff(i.earth_factor?.max ?? defaultH.max);
    const hMin = cleanCoeff(i.earth_factor?.min ?? defaultH.min);
    const variants: { readonly suffixId: string; readonly suffixLabel: string; readonly hFactor: number }[] =
      hMax === hMin
        ? [{ suffixId: "", suffixLabel: "", hFactor: hMax }]
        : [
            { suffixId: "-Hmax", suffixLabel: ` (Hmax = ${hMax})`, hFactor: hMax },
            { suffixId: "-Hmin", suffixLabel: ` (Hmin = ${hMin})`, hFactor: hMin },
          ];
    for (const v of variants) {
      const withH: [LoadEffectCaseKey, number][] = v.hFactor !== 0 ? [...kept, ["H", v.hFactor]] : [...kept];
      if (withH.length > 0 || has("H")) {
        raw.push({
          id: `${id}${v.suffixId}`,
          clause,
          method,
          category,
          label: `${label}${v.suffixLabel}`,
          factors: withH,
        });
      }
    }
  };

  if (method === "LRFD") {
    // §2.3.1 Comb. 1: 1.4D (+ 1.4F)
    if (has("D") || has("F") || (!has("L") && roofCases.length === 0 && !has("W") && !has("Eh") && has("H"))) {
      pushSpec("LRFD-1", "§2.3.1(1)", "basic", "Dead (1.4D)", [["D", 1.4]], 1.4);
    }

    // §2.3.1 Comb. 2: 1.2D + 1.6L + (0.5Lr or 0.3S or 0.5R)
    if (has("L") || roofCases.length > 0) {
      if (roofCases.length === 0) {
        pushSpec("LRFD-2", "§2.3.1(2)", "basic", "Dead + Live", [["D", 1.2], ["L", 1.6]], 1.2);
      } else {
        for (const rc of roofCases) {
          const rf = rc === "S" ? 0.3 : 0.5;
          pushSpec(
            `LRFD-2-${rc}`,
            "§2.3.1(2)",
            "basic",
            `Dead + Live + ${rf}${rc}`,
            [["D", 1.2], ["L", 1.6], [rc, rf]],
            1.2,
          );
        }
      }
    }

    // §2.3.1 Comb. 3: 1.2D + (1.6Lr or 1.0S or 1.6R) + (f1·L or ±0.5W)
    for (const rc of roofCases) {
      const rf = rc === "S" ? 1.0 : 1.6;
      const companions: { readonly idPart: string; readonly labelPart: string; readonly term: readonly [LoadEffectCaseKey, number] | null }[] = [];
      if (has("L")) companions.push({ idPart: "L", labelPart: `${f1}L`, term: ["L", f1] });
      if (has("W")) {
        for (const s of windSigns) {
          companions.push({ idPart: signId(s, "W"), labelPart: `${s > 0 ? "+" : "-"}0.5W`, term: ["W", 0.5 * s] });
        }
      }
      if (companions.length === 0) {
        pushSpec(`LRFD-3-${rc}`, "§2.3.1(3)", "basic", `Dead + ${rf}${rc}`, [["D", 1.2], [rc, rf]], 1.2);
      } else {
        for (const comp of companions) {
          pushSpec(
            `LRFD-3-${rc}-${comp.idPart}`,
            "§2.3.1(3)",
            "basic",
            `Dead + ${rf}${rc} + ${comp.labelPart}`,
            comp.term ? [["D", 1.2], [rc, rf], comp.term] : [["D", 1.2], [rc, rf]],
            1.2,
          );
        }
      }
    }

    // §2.3.1 Comb. 4: 1.2D ± 1.0W + f1·L + (0.5Lr or 0.3S or 0.5R)
    if (has("W")) {
      for (const s of windSigns) {
        if (roofCases.length === 0) {
          pushSpec(
            `LRFD-4-${signId(s, "W")}`,
            "§2.3.1(4)",
            "basic",
            `Dead ${signSuffix(s, "1.0W")}${has("L") ? ` + ${f1}L` : ""}`,
            [["D", 1.2], ["W", 1.0 * s], ["L", f1]],
            1.2,
          );
        } else {
          for (const rc of roofCases) {
            const rf = rc === "S" ? 0.3 : 0.5;
            pushSpec(
              `LRFD-4-${signId(s, "W")}-${rc}`,
              "§2.3.1(4)",
              "basic",
              `Dead ${signSuffix(s, "1.0W")}${has("L") ? ` + ${f1}L` : ""} + ${rf}${rc}`,
              [["D", 1.2], ["W", 1.0 * s], ["L", f1], [rc, rf]],
              1.2,
            );
          }
        }
      }

      // §2.3.1 Comb. 5: 0.9D ± 1.0W
      for (const s of windSigns) {
        pushSpec(
          `LRFD-5-${signId(s, "W")}`,
          "§2.3.1(5)",
          "basic",
          `Wind uplift/reversal (0.9D ${signSuffix(s, "1.0W")})`,
          [["D", 0.9], ["W", 1.0 * s]],
          0.9,
        );
      }
    }

    // §2.3.6 Seismic Combinations (6 & 7) + optional §12.4.3 Overstrength (6O & 7O)
    if (has("Eh")) {
      if (!i.sds) throw new CalcRangeError();
      const ev = 0.2 * i.sds.value;
      const d6 = cleanCoeff(1.2 + ev);
      const d7 = cleanCoeff(0.9 - ev);
      for (const s of [1, -1] as const) {
        pushSpec(
          `LRFD-6-${signId(s, "Eh")}`,
          "§2.3.6(6)",
          "seismic",
          `Seismic gravity (${d6}D ${signSuffix(s, `${rhoVal}Eh`)})`,
          [["D", d6], ["Eh", rhoVal * s], ["L", f1], ["S", f2Lrfd]],
          1.2,
        );
      }
      for (const s of [1, -1] as const) {
        pushSpec(
          `LRFD-7-${signId(s, "Eh")}`,
          "§2.3.6(7)",
          "seismic",
          `Seismic uplift/reversal (${d7}D ${signSuffix(s, `${rhoVal}Eh`)})`,
          [["D", d7], ["Eh", rhoVal * s]],
          0.9,
        );
      }
      if (i.omega0 !== undefined) {
        const om = i.omega0.value;
        for (const s of [1, -1] as const) {
          pushSpec(
            `LRFD-6O-${signId(s, "Eh")}`,
            "§2.3.6(6) / §12.4.3",
            "overstrength",
            `Seismic overstrength gravity (${d6}D ${signSuffix(s, `${om}Eh`)})`,
            [["D", d6], ["Eh", om * s], ["L", f1], ["S", f2Lrfd]],
            1.2,
          );
        }
        for (const s of [1, -1] as const) {
          pushSpec(
            `LRFD-7O-${signId(s, "Eh")}`,
            "§2.3.6(7) / §12.4.3",
            "overstrength",
            `Seismic overstrength uplift/reversal (${d7}D ${signSuffix(s, `${om}Eh`)})`,
            [["D", d7], ["Eh", om * s]],
            0.9,
          );
        }
      }
    }
  } else {
    // ASD (§2.4.1 Basic Combinations 1 through 7)
    // §2.4.1 Comb. 1: D (+ F)
    if (has("D") || has("F") || (!has("L") && roofCases.length === 0 && !has("W") && !has("Eh") && has("H"))) {
      pushSpec("ASD-1", "§2.4.1(1)", "basic", "Dead (D)", [["D", 1.0]], 1.0);
    }

    // §2.4.1 Comb. 2: D + L
    if (has("L")) {
      pushSpec("ASD-2", "§2.4.1(2)", "basic", "Dead + Live", [["D", 1.0], ["L", 1.0]], 1.0);
    }

    // §2.4.1 Comb. 3: D + (Lr or 0.7S or R)
    for (const rc of roofCases) {
      const rf = rc === "S" ? 0.7 : 1.0;
      pushSpec(`ASD-3-${rc}`, "§2.4.1(3)", "basic", `Dead + ${rf === 1 ? "" : rf}${rc}`, [["D", 1.0], [rc, rf]], 1.0);
    }

    // §2.4.1 Comb. 4: D + 0.75L + 0.75(Lr or 0.7S or R)
    if (has("L") && roofCases.length > 0) {
      for (const rc of roofCases) {
        const rf = rc === "S" ? 0.525 : 0.75;
        pushSpec(
          `ASD-4-${rc}`,
          "§2.4.1(4)",
          "basic",
          `Dead + 0.75L + ${rf}${rc}`,
          [["D", 1.0], ["L", 0.75], [rc, rf]],
          1.0,
        );
      }
    }

    // §2.4.1 Comb. 5, 6a, 7 (Wind)
    if (has("W")) {
      for (const s of windSigns) {
        pushSpec(
          `ASD-5-${signId(s, "W")}`,
          "§2.4.1(5)",
          "basic",
          `Dead ${signSuffix(s, "0.6W")}`,
          [["D", 1.0], ["W", 0.6 * s]],
          1.0,
        );
      }
      if (has("L") || roofCases.length > 0) {
        for (const s of windSigns) {
          if (roofCases.length === 0) {
            pushSpec(
              `ASD-6a-${signId(s, "W")}`,
              "§2.4.1(6a)",
              "basic",
              `Dead + 0.75L ${signSuffix(s, "0.45W")}`,
              [["D", 1.0], ["L", 0.75], ["W", 0.45 * s]],
              1.0,
            );
          } else {
            for (const rc of roofCases) {
              const rf = rc === "S" ? 0.525 : 0.75;
              pushSpec(
                `ASD-6a-${signId(s, "W")}-${rc}`,
                "§2.4.1(6a)",
                "basic",
                `Dead${has("L") ? " + 0.75L" : ""} ${signSuffix(s, "0.45W")} + ${rf}${rc}`,
                [["D", 1.0], ["L", 0.75], ["W", 0.45 * s], [rc, rf]],
                1.0,
              );
            }
          }
        }
      }
      for (const s of windSigns) {
        pushSpec(
          `ASD-7-${signId(s, "W")}`,
          "§2.4.1(7)",
          "basic",
          `Wind uplift/reversal (0.6D ${signSuffix(s, "0.6W")})`,
          [["D", 0.6], ["W", 0.6 * s]],
          0.6,
        );
      }
    }

    // §2.4.5 Seismic Combinations (8, 9 & 10) + optional §12.4.3 Overstrength (8O, 9O & 10O)
    if (has("Eh")) {
      if (!i.sds) throw new CalcRangeError();
      const ev8 = 0.14 * i.sds.value;
      const ev9 = 0.105 * i.sds.value;
      const d8 = cleanCoeff(1.0 + ev8);
      const d9 = cleanCoeff(1.0 + ev9);
      const d10 = cleanCoeff(0.6 - ev8);
      const e8 = cleanCoeff(0.7 * rhoVal);
      const e9 = cleanCoeff(0.525 * rhoVal);

      for (const s of [1, -1] as const) {
        pushSpec(
          `ASD-8-${signId(s, "Eh")}`,
          "§2.4.5(8)",
          "seismic",
          `Seismic gravity (${d8}D ${signSuffix(s, `${e8}Eh`)})`,
          [["D", d8], ["Eh", e8 * s]],
          1.0,
        );
      }
      for (const s of [1, -1] as const) {
        pushSpec(
          `ASD-9-${signId(s, "Eh")}`,
          "§2.4.5(9)",
          "seismic",
          `Seismic gravity + companion (${d9}D ${signSuffix(s, `${e9}Eh`)})`,
          [["D", d9], ["L", 0.75], ["Eh", e9 * s], ["S", f2Asd]],
          1.0,
        );
      }
      for (const s of [1, -1] as const) {
        pushSpec(
          `ASD-10-${signId(s, "Eh")}`,
          "§2.4.5(10)",
          "seismic",
          `Seismic uplift/reversal (${d10}D ${signSuffix(s, `${e8}Eh`)})`,
          [["D", d10], ["Eh", e8 * s]],
          0.6,
        );
      }

      if (i.omega0 !== undefined) {
        const om8 = cleanCoeff(0.7 * i.omega0.value);
        const om9 = cleanCoeff(0.525 * i.omega0.value);
        for (const s of [1, -1] as const) {
          pushSpec(
            `ASD-8O-${signId(s, "Eh")}`,
            "§2.4.5(8) / §12.4.3",
            "overstrength",
            `Seismic overstrength gravity (${d8}D ${signSuffix(s, `${om8}Eh`)})`,
            [["D", d8], ["Eh", om8 * s]],
            1.0,
          );
        }
        for (const s of [1, -1] as const) {
          pushSpec(
            `ASD-9O-${signId(s, "Eh")}`,
            "§2.4.5(9) / §12.4.3",
            "overstrength",
            `Seismic overstrength + companion (${d9}D ${signSuffix(s, `${om9}Eh`)})`,
            [["D", d9], ["L", 0.75], ["Eh", om9 * s], ["S", f2Asd]],
            1.0,
          );
        }
        for (const s of [1, -1] as const) {
          pushSpec(
            `ASD-10O-${signId(s, "Eh")}`,
            "§2.4.5(10) / §12.4.3",
            "overstrength",
            `Seismic overstrength uplift/reversal (${d10}D ${signSuffix(s, `${om8}Eh`)})`,
            [["D", d10], ["Eh", om8 * s]],
            0.6,
          );
        }
      }
    }
  }

  const evaluated: EvaluatedLoadCombination[] = raw.map((spec) => {
    const terms: LoadCombinationTerm[] = spec.factors.map(([loadCase, factor]) => {
      const sourcedVal = loads[loadCase];
      if (!sourcedVal) throw new CalcRangeError();
      const unfactored = sourcedVal.value;
      const contribution = cleanCoeff(factor * unfactored);
      if (!Number.isFinite(contribution)) throw new CalcRangeError();
      return { loadCase, factor: cleanCoeff(factor), unfactored, contribution };
    });
    const sum = terms.reduce((acc, t) => acc + t.contribution, 0);
    if (!Number.isFinite(sum)) throw new CalcRangeError();
    const value = roundTo(sum, 4);
    return {
      id: spec.id,
      clause: spec.clause,
      method: spec.method,
      category: spec.category,
      label: spec.label,
      equation: formatEquation(terms),
      value,
      terms,
    };
  });

  const standardCombos = evaluated.filter((c) => c.category !== "overstrength");
  const overstrengthCombos = evaluated.filter((c) => c.category === "overstrength");

  return {
    method,
    combinations: evaluated,
    envelope: buildEnvelope(standardCombos),
    overstrengthEnvelope: overstrengthCombos.length > 0 ? buildEnvelope(overstrengthCombos) : null,
  };
}

/** Pure arithmetic for ASCE/SEI 7-22 §2.3.1, §2.3.6, §2.4.1, §2.4.5 and §12.4.3 load combinations. */
export function evaluateLoadCombinations(i: z.output<typeof loadCombinationsInputSchema>): LoadCombinationsResult {
  const activeCases = LOAD_EFFECT_CASE_KEYS.filter((k) => i.loads[k] !== undefined);
  const reversibleWind = i.reversible_wind ?? true;
  const f1 = i.live_factor_in_companion ?? 1;
  const f2Lrfd = i.snow_factor_in_seismic ?? 0.15;
  const f2Asd = f2Lrfd === 0.15 ? 0.1 : cleanCoeff(0.75 * f2Lrfd);
  const hasEh = i.loads.Eh !== undefined;
  const sds = i.sds?.value ?? null;
  const evIncluded = hasEh && sds !== null;
  const rhoDefaulted = hasEh && i.rho === undefined;
  const rhoVal = hasEh ? (i.rho?.value ?? 1.0) : null;
  const omega0 = i.omega0?.value ?? null;

  const lrfd = i.method === "LRFD" || i.method === "both" ? evaluateMethod("LRFD", i, f1, f2Lrfd, f2Asd, rhoVal ?? 1.0) : null;
  const asd = i.method === "ASD" || i.method === "both" ? evaluateMethod("ASD", i, f1, f2Lrfd, f2Asd, rhoVal ?? 1.0) : null;
  const combinations = [...(lrfd?.combinations ?? []), ...(asd?.combinations ?? [])];

  return {
    unit: i.unit,
    method: i.method,
    activeCases,
    reversibleWind,
    liveFactorInCompanion: f1,
    snowFactorInSeismicLrfd: f2Lrfd,
    snowFactorInSeismicAsd: f2Asd,
    sds,
    evIncluded,
    rho: rhoVal,
    rhoDefaulted,
    omega0,
    lrfd,
    asd,
    combinations,
  };
}

const UNIT_ALIASES: Readonly<Record<string, string>> = {
  lb: "lbf",
  lbs: "lbf",
  "kip-ft": "kip.ft",
  "k-ft": "kip.ft",
  "ft-kip": "kip.ft",
  "kN-m": "kN.m",
  "kn-m": "kN.m",
  "N-m": "N.m",
};

function resolveCalcUnit(label: string): CalcUnit | null {
  if (isCalcUnit(label)) return label as CalcUnit;
  const alias = UNIT_ALIASES[label];
  if (alias !== undefined && isCalcUnit(alias)) return alias as CalcUnit;
  return null;
}

type Output = CalcOutput<LoadCombinationsResult>;

export function runLoadCombinations(i: z.output<typeof loadCombinationsInputSchema>): Output {
  const r = evaluateLoadCombinations(i);
  const valueUnit = resolveCalcUnit(r.unit);
  const loadCites: CalcCitation[] = r.activeCases.map((k) => {
    const s = i.loads[k] as Sourced;
    return givenCite(`${k} (${r.unit})`, s, "design_criteria");
  });
  const sdsCite = i.sds ? givenCite("S_DS", i.sds, "design_criteria") : null;
  const rhoCite = i.rho ? givenCite("rho", i.rho, "code") : null;
  const omega0Cite = i.omega0 ? givenCite("Omega_0", i.omega0, "code") : null;

  const values: CalcValueRow[] = [];
  const steps: CalcStepRow[] = [];

  const pushMethodRows = (m: LoadCombinationMethodResult, prefix: "lrfd" | "asd") => {
    const basicCite = m.method === "LRFD" ? ASCE7_22_COMBO_CITES.lrfdBasic : ASCE7_22_COMBO_CITES.asdBasic;
    const seismicCite = m.method === "LRFD" ? ASCE7_22_COMBO_CITES.lrfdSeismic : ASCE7_22_COMBO_CITES.asdSeismic;
    const methodCites: CalcCitation[] = [
      basicCite,
      ...(m.method === "LRFD" && i.loads.L !== undefined ? [ASCE7_22_COMBO_CITES.lrfdLiveException] : []),
      ...(i.loads.Eh !== undefined ? [seismicCite] : []),
      ...(r.evIncluded ? [ASCE7_22_COMBO_CITES.seismicVertical] : []),
      ...(sdsCite ? [sdsCite] : []),
      ...(rhoCite ? [ASCE7_22_COMBO_CITES.redundancy, rhoCite] : []),
      ...(i.loads.F !== undefined || i.loads.H !== undefined ? [ASCE7_22_COMBO_CITES.earthFluid] : []),
      ...loadCites,
    ];

    values.push(
      { key: `${prefix}_governing_max`, label: `${m.method} governing maximum demand (${r.unit})`, value: roundTo(m.envelope.governingMax.value, 2), unit: valueUnit, cite: methodCites },
      { key: `${prefix}_governing_max_id`, label: `${m.method} governing maximum combination`, value: m.envelope.governingMax.id, unit: null, cite: [basicCite] },
      { key: `${prefix}_governing_min`, label: `${m.method} governing minimum (reversal/uplift) demand (${r.unit})`, value: roundTo(m.envelope.governingMin.value, 2), unit: valueUnit, cite: methodCites },
      { key: `${prefix}_governing_min_id`, label: `${m.method} governing minimum combination`, value: m.envelope.governingMin.id, unit: null, cite: [basicCite] },
      { key: `${prefix}_has_reversal`, label: `${m.method} sign reversal present`, value: m.envelope.hasReversal, unit: null, cite: [basicCite] },
      { key: `${prefix}_combo_count`, label: `${m.method} combinations evaluated`, value: m.combinations.length, unit: null, cite: [basicCite] },
      {
        key: `${prefix}_overstrength_max`,
        label: `${m.method} seismic overstrength governing maximum (${r.unit})`,
        value: m.overstrengthEnvelope ? roundTo(m.overstrengthEnvelope.governingMax.value, 2) : null,
        unit: m.overstrengthEnvelope ? valueUnit : null,
        cite: [ASCE7_22_COMBO_CITES.overstrength, ...(omega0Cite ? [omega0Cite] : []), ...methodCites],
      },
      {
        key: `${prefix}_overstrength_min`,
        label: `${m.method} seismic overstrength governing minimum (${r.unit})`,
        value: m.overstrengthEnvelope ? roundTo(m.overstrengthEnvelope.governingMin.value, 2) : null,
        unit: m.overstrengthEnvelope ? valueUnit : null,
        cite: [ASCE7_22_COMBO_CITES.overstrength, ...(omega0Cite ? [omega0Cite] : []), ...methodCites],
      },
    );

    steps.push({
      label: `${m.method} controlling envelope (${m.combinations.filter((c) => c.category !== "overstrength").length} basic/seismic combinations)`,
      detail: `Max = ${roundTo(m.envelope.governingMax.value, 2)} ${r.unit} (${m.envelope.governingMax.id}: ${m.envelope.governingMax.equation}); Min = ${roundTo(m.envelope.governingMin.value, 2)} ${r.unit} (${m.envelope.governingMin.id}: ${m.envelope.governingMin.equation}); reversal: ${m.envelope.hasReversal ? "yes" : "no"}`,
      cite: methodCites,
    });

    if (m.overstrengthEnvelope) {
      steps.push({
        label: `${m.method} seismic overstrength envelope (Omega_0 = ${r.omega0})`,
        detail: `Max = ${roundTo(m.overstrengthEnvelope.governingMax.value, 2)} ${r.unit} (${m.overstrengthEnvelope.governingMax.id}: ${m.overstrengthEnvelope.governingMax.equation}); Min = ${roundTo(m.overstrengthEnvelope.governingMin.value, 2)} ${r.unit} (${m.overstrengthEnvelope.governingMin.id}: ${m.overstrengthEnvelope.governingMin.equation})`,
        cite: [ASCE7_22_COMBO_CITES.overstrength, ...(omega0Cite ? [omega0Cite] : []), ...methodCites],
      });
    }

    for (const c of m.combinations) {
      steps.push({
        label: `${c.id} (${c.clause})`,
        detail: `${c.equation} = ${roundTo(c.value, 2)} ${r.unit}`,
        cite: [c.category === "overstrength" ? ASCE7_22_COMBO_CITES.overstrength : c.category === "seismic" ? seismicCite : basicCite],
      });
    }
  };

  if (r.lrfd) pushMethodRows(r.lrfd, "lrfd");
  if (r.asd) pushMethodRows(r.asd, "asd");

  const issues: CalcIssueRow[] = [];
  if (i.loads.H !== undefined && i.earth_factor === undefined) {
    issues.push({
      severity: "warning",
      message: "The default resisting earth pressure factors (0.9 LRFD, 0.6 ASD) assume permanent pressure. Set earth_factor.min to 0 if the pressure can be removed.",
      cite: [ASCE7_22_COMBO_CITES.earthFluid],
    });
  }
  if (r.rhoDefaulted) {
    issues.push(
      notChecked(
        "redundancy factor rho was not given; seismic combinations used rho = 1.0 by default. Verify ASCE 7-22 §12.3.4 (Seismic Design Categories D–F require rho = 1.3 unless exempt) and supply rho with its source.",
      ),
    );
  }
  if (i.loads.Eh !== undefined && i.omega0 === undefined) {
    issues.push(
      notChecked(
        "omega0 was not given, so ASCE 7-22 §12.4.3 seismic overstrength load combinations (required for collectors, discontinuous elements and connections where specified) were not evaluated.",
      ),
    );
  }
  if (i.loads.L !== undefined && r.lrfd !== null && r.liveFactorInCompanion === 0.5) {
    issues.push({
      severity: "info",
      message:
        "Companion live-load factor f1 = 0.5 applied in LRFD combinations 3, 4 and 6 per ASCE 7-22 §2.3.1 Exception 1 (valid only for L0 <= 100 psf, excluding garages and places of public assembly). Pass live_factor_in_companion: 1.0 otherwise.",
      cite: [ASCE7_22_COMBO_CITES.lrfdLiveException],
    });
  }
  issues.push({ severity: "info", message: LOAD_COMBINATIONS_SCOPE_NOTE, cite: [] });
  issues.push({ severity: "info", message: LOAD_COMBINATIONS_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

const EX_BASIS = "Synthetic load analysis basis (use project gravity & lateral model)";
export const LOAD_COMBINATIONS_EXAMPLE: LoadCombinationsInput = {
  method: "both",
  unit: "kip",
  loads: {
    D: { value: 50, source: `${EX_BASIS}: member dead axial demand` },
    L: { value: 20, source: `${EX_BASIS}: floor live axial demand (L0 <= 100 psf)` },
    S: { value: 20, source: `${EX_BASIS}: ASCE 7-22 Ch. 7 strength-level roof snow axial demand` },
    Eh: { value: 60, source: `${EX_BASIS}: horizontal seismic axial demand QE` },
  },
  live_factor_in_companion: 0.5,
  snow_factor_in_seismic: 0.15,
  sds: { value: 1.0, source: `${EX_BASIS}: site hazard report S_DS` },
  rho: { value: 1.3, source: "ASCE 7-22 §12.3.4.2, Seismic Design Category D (example value)" },
  omega0: { value: 3.0, source: "ASCE 7-22 Table 12.2-1, special reinforced concrete shear wall / SMF (example value)" },
};

export const LOAD_COMBINATIONS_CALC = defineCalc({
  id: LOAD_COMBINATIONS_CALC_ID,
  version: LOAD_COMBINATIONS_CALC_VERSION,
  domain: "struct",
  title: "Load combinations envelope — LRFD & ASD (ASCE 7-22 §2.3.1, §2.3.6, §2.4.1, §2.4.5)",
  summary:
    "ASCE/SEI 7-22 Chapter 2 load combination envelope calculator for LRFD (§2.3.1 basic, §2.3.6 seismic, §12.4.3 overstrength) and ASD (§2.4.1 basic, §2.4.5 seismic, §12.4.3 overstrength) on unfactored scalar demand effects (D, L, Lr, S, R, W, Eh, F, H) in any consistent unit. Evaluates ±W and ±Eh reversals, Ev = 0.2·S_DS·D, redundancy rho, companion live factor f1, ASCE 7-22 strength-level snow factors, and separate overstrength envelopes. Every load case and seismic parameter carries its explicit source; omitted S_DS, rho or Omega_0 emit explicit Not checked warnings.",
  codeFamily: null,
  needsModel: false,
  input: loadCombinationsInputSchema,
  example: LOAD_COMBINATIONS_EXAMPLE,
  references: LOAD_COMBINATIONS_REFERENCES,
  run: (input) => runLoadCombinations(input),
});
