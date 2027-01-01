// SPDX-License-Identifier: Apache-2.0
import {
  compositeDeckBasis,
  STEEL_DECK_SDI_CATALOG,
  STEEL_DECK_SDI_PROFILES,
  STEEL_DECK_SDI_GAGES,
  STEEL_DECK_SDI_CALC_ID,
  STEEL_DECK_SDI_SHEET_ID,
  steelDeckSdiSheetOptions,
  type CustomDeckPropertiesInput,
  type SteelDeckBareProperties,
  type SteelDeckConcreteType,
  type SteelDeckDesignMethod,
  type SteelDeckFlexureMode,
  type SteelDeckGage,
  type SteelDeckProfile,
  type SteelDeckSdiResult,
  type SteelDeckSdiStatus,
  type SteelDeckSpanCondition,
  type SteelDeckUnshoredLimit,
} from "@permitzip/bim-pack-structural";
import { onCompleteWorking } from "./working";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

export type {
  CustomDeckPropertiesInput as SteelDeckCustomPropertiesSpec,
  SteelDeckBareProperties,
  SteelDeckConcreteType,
  SteelDeckDesignMethod,
  SteelDeckFlexureMode,
  SteelDeckGage,
  SteelDeckProfile,
  SteelDeckSdiResult,
  SteelDeckSdiStatus,
  SteelDeckSpanCondition,
  SteelDeckUnshoredLimit,
};

export interface SteelDeckSdiCheckSpec {
  readonly mark?: string;
  readonly deck_profile: SteelDeckProfile;
  readonly gage: SteelDeckGage;
  readonly fy_ksi?: number;
  readonly es_ksi?: number;
  readonly slab_total_depth_in: number;
  readonly concrete_type?: SteelDeckConcreteType;
  readonly unit_weight_pcf?: number;
  readonly fc_psi?: number;
  readonly span_ft: number;
  readonly span_condition?: SteelDeckSpanCondition;
  readonly design_method?: SteelDeckDesignMethod;
  readonly construction_uniform_psf?: number;
  readonly construction_line_plf?: number;
  readonly sdl_psf?: number;
  readonly ll_psf?: number;
  readonly deflection_limit_ratio?: number;
  readonly custom_deck?: CustomDeckPropertiesInput;
  readonly deck_source?: string;
}

export interface SteelDeckSdiCheckResult {
  readonly calc: "struct.steel_deck_sdi";
  readonly status: SteelDeckSdiStatus;
  readonly shoringRequired: boolean;
  readonly maxUnshoredSpanFt: number;
  readonly detail: SteelDeckSdiResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface SteelDeckSdiBlockSpec extends SteelDeckSdiCheckSpec {
  /** Optional explicit sheet block title; defaults to an ANSI/SDI C-2017 heading. */
  readonly title?: string;
}

export interface SteelDeckSdiBlockResult {
  readonly template: "struct.steel_deck_sdi";
  readonly title: string;
  readonly options: Readonly<Record<string, string | number>>;
}

const STEEL_DECK_SDI_CHECK_KEYS = knownOptionKeys<SteelDeckSdiCheckSpec>({
  mark: true,
  deck_profile: true,
  gage: true,
  fy_ksi: true,
  es_ksi: true,
  slab_total_depth_in: true,
  concrete_type: true,
  unit_weight_pcf: true,
  fc_psi: true,
  span_ft: true,
  span_condition: true,
  design_method: true,
  construction_uniform_psf: true,
  construction_line_plf: true,
  sdl_psf: true,
  ll_psf: true,
  deflection_limit_ratio: true,
  custom_deck: true,
  deck_source: true,
});

const STEEL_DECK_SDI_BLOCK_KEYS = knownOptionKeys<SteelDeckSdiBlockSpec>({
  mark: true,
  deck_profile: true,
  gage: true,
  fy_ksi: true,
  es_ksi: true,
  slab_total_depth_in: true,
  concrete_type: true,
  unit_weight_pcf: true,
  fc_psi: true,
  span_ft: true,
  span_condition: true,
  design_method: true,
  construction_uniform_psf: true,
  construction_line_plf: true,
  sdl_psf: true,
  ll_psf: true,
  deflection_limit_ratio: true,
  custom_deck: true,
  deck_source: true,
  title: true,
});

const CUSTOM_DECK_KEYS = knownOptionKeys<CustomDeckPropertiesInput>({
  rib_depth_in: true,
  t_in: true,
  w_deck_psf: true,
  as_in2_ft: true,
  ip_in4_ft: true,
  sp_in3_ft: true,
  sn_in3_ft: true,
  ysb_in: true,
  vn_kip_ft: true,
  flute_fill_ratio: true,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Check a composite steel floor deck slab per ANSI/SDI C-2017, AISI S100, and
 * ACI 318 (`struct.steel_deck_sdi`): Stage 1 unshored wet-concrete construction
 * bending, web shear, ponding deflection (<= min(L/180, 0.75 in)), maximum
 * unshored span, and shoring flag; Stage 2 composite inertia I_d, flexural
 * strength M_n, vertical concrete shear V_c, live-load deflection, minimum
 * 2.0 in topping, and §2.4.1 shrinkage/temperature WWR. Read-only.
 */
function steelDeckSdiCheck(ctx: ScriptContext, spec: SteelDeckSdiCheckSpec): SteelDeckSdiCheckResult {
  assertKnownOptions(spec, STEEL_DECK_SDI_CHECK_KEYS, "structural.steelDeckSdiCheck");
  if (isRecord(spec.custom_deck)) {
    assertKnownOptions(spec.custom_deck, CUSTOM_DECK_KEYS, "structural.steelDeckSdiCheck custom_deck");
  }
  const calculation = ctx.calc({ calc: STEEL_DECK_SDI_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`${STEEL_DECK_SDI_CALC_ID} did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as SteelDeckSdiResult;
  return {
    calc: STEEL_DECK_SDI_CALC_ID,
    status: detail.status,
    shoringRequired: detail.shoringRequired,
    maxUnshoredSpanFt: detail.maxUnshoredSpanFt,
    detail,
    calculation,
  };
}

/**
 * Build a live `struct.steel_deck_sdi` ANSI/SDI C-2017 composite steel floor
 * deck calculation sheet block (`{ template, title, options }`) ready to pass
 * directly into `documents.placeCalcBlock`.
 */
function steelDeckSdiBlock(spec: SteelDeckSdiBlockSpec): SteelDeckSdiBlockResult {
  assertKnownOptions(spec, STEEL_DECK_SDI_BLOCK_KEYS, "structural.steelDeckSdiBlock");
  if (isRecord(spec.custom_deck)) {
    assertKnownOptions(spec.custom_deck, CUSTOM_DECK_KEYS, "structural.steelDeckSdiBlock custom_deck");
  }
  const { title, ...rawInputs } = spec;
  const built = steelDeckSdiSheetOptions(rawInputs);
  if ("refused" in built) throw new ScriptRunError(`structural.steelDeckSdiBlock: ${built.refused}`);
  const cleanMark = typeof rawInputs.mark === "string" && rawInputs.mark.trim() ? rawInputs.mark.trim() : undefined;
  const resolvedTitle =
    typeof title === "string" && title.trim()
      ? title.trim()
      : cleanMark
        ? `COMPOSITE STEEL DECK SLAB (ANSI/SDI C-2017) — ${cleanMark.toUpperCase()}`
        : `COMPOSITE STEEL DECK SLAB (ANSI/SDI C-2017) — ${rawInputs.deck_profile} ${rawInputs.gage} GA`;
  return { template: STEEL_DECK_SDI_SHEET_ID, title: resolvedTitle, options: built.options };
}

export type ModeledSteelDeckSpec = Omit<SteelDeckSdiCheckSpec, "deck_profile" | "gage" | "span_ft">;

/** Resolve profile, gauge, load and spacing on the current model. The deck
 * sheet may end on a beam, so the caller must confirm continuity. */
function steelDeckSdiFromModel(ctx: ScriptContext, deckId: string, spec: ModeledSteelDeckSpec): SteelDeckSdiCheckResult {
  const model = onCompleteWorking(ctx, "structural.steelDeckSdiFromModel", state => compositeDeckBasis(state, deckId));
  if (model.refused !== undefined) throw new ScriptRunError(model.refused);
  if ("span_ft" in spec || "deck_profile" in spec || "gage" in spec) {
    throw new ScriptRunError("Omit span_ft, deck_profile and gage. The model supplies them.");
  }
  const profile = STEEL_DECK_SDI_PROFILES.find(p => p === model.profile);
  const gage = STEEL_DECK_SDI_GAGES.find(g => String(g) === model.gauge);
  if (!profile || !gage) throw new ScriptRunError("Set a supported composite struct.deck_profile and struct.deck_gauge.");
  const bare = STEEL_DECK_SDI_CATALOG[profile][gage];
  if (Math.abs((spec.custom_deck?.rib_depth_in ?? bare.rib_depth_in) * 25.4 - model.depthMm) > 0.5) {
    throw new ScriptRunError("The modeled rib depth differs from the deck section.");
  }
  const condition = spec.span_condition ?? (model.equalBays === 1 ? "single" : undefined);
  const count = condition === "triple" ? 3 : condition === "double" ? 2 : 1;
  if (!condition || (count > 1 && (!model.equalBays || model.equalBays % count !== 0))) {
    throw new ScriptRunError("State span_condition for the sheet continuity. Double or triple requires matching equal supported bays.");
  }
  const { selfWeightPsf, superimposedDeadPsf, liveLoadPsf, status, why } = model.check;
  if (status === "over") throw new ScriptRunError(why);
  if (selfWeightPsf !== null && Math.abs((spec.custom_deck?.w_deck_psf ?? bare.w_deck_psf) - selfWeightPsf) > 1e-6) {
    throw new ScriptRunError("The modeled deck weight differs from the bare section.");
  }
  if ((superimposedDeadPsf !== null && spec.sdl_psf !== undefined && Math.abs(spec.sdl_psf - superimposedDeadPsf) > 1e-6)
    || (liveLoadPsf !== null && spec.ll_psf !== undefined && Math.abs(spec.ll_psf - liveLoadPsf) > 1e-6)) {
    throw new ScriptRunError("The supplied loads differ from the deck's modeled use or superimposed dead load.");
  }
  const sdl = superimposedDeadPsf ?? spec.sdl_psf, live = liveLoadPsf ?? spec.ll_psf;
  if (sdl === undefined || live === undefined) throw new ScriptRunError("Provide missing sdl_psf and ll_psf for this deck.");
  return steelDeckSdiCheck(ctx, {
    ...spec, deck_profile: profile, gage, span_ft: model.spanMm / 304.8, span_condition: condition,
    sdl_psf: sdl, ll_psf: live,
  });
}

export const steelDeckSdiKit = Object.freeze({ steelDeckSdiCheck, steelDeckSdiFromModel, steelDeckSdiBlock });
