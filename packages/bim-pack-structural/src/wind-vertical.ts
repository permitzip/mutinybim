// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { CalcRangeError, givenCite, notChecked, roundTo, sourced, type CalcCitation, type CalcIssueRow, type CalcStepRow, type CalcValueRow } from "./calc-inputs";
import { windKz, windVelocityPressurePsf, type WindExposure } from "./wind-velocity";
import { WIND_VERTICAL_CALC_ID, WIND_VERTICAL_CALC_VERSION } from "./wind-vertical-id";
import { WIND_VERTICAL_REFERENCES } from "./wind-vertical-references";

/**
 * `struct.wind_vertical`: ASCE/SEI 7-22 Ch. 27 MWFRS directional procedure
 * vertical distribution of wind pressures to horizontal diaphragms (#2318).
 *
 * Velocity pressure at each diaphragm elevation z and mean roof height h
 * (Eq. 26.10-1, using the Table 26.10-1 Note 1 power law for Kz):
 *   Kz(z) = 2.41 · (min(max(z, 15), zg) / zg)^(2 / alpha)
 *   qz(z) = 0.00256 · Kz(z) · Kzt · Ke · V²   (psf, V in mph)
 *   qh    = 0.00256 · Kh · Kzt · Ke · V²      (psf, at h = top elevation)
 *
 * Net lateral wall pressure per diaphragm (Eq. 27.3-1):
 *   p_w(z)  = Kd · qz(z) · G · Cp_windward    (inward windward wall)
 *   p_l     = Kd · qh · G · Cp_leeward        (uniform leeward suction, <= 0)
 *   p_net   = p_w(z) - p_l                    (internal ±GCpi cancels across
 *                                              opposite walls for overall
 *                                              diaphragm shear transfer)
 *
 * Optional roof parapet (ASCE 7-22 §27.3.4, Eq. 27.3-4):
 *   p_p     = Kd · qp · GCpn   (qp evaluated at top of parapet h + h_p)
 *   F_p     = p_p · h_p · B_roof / 1000  (applied to roof diaphragm;
 *             overturning moment arm = h_roof + h_p / 2)
 *
 * Minimum design wind load check (ASCE 7-22 §27.1.5):
 *   Compares the calculated directional total base shear against the whole-
 *   building 16 psf minimum wall-load case (or caller-supplied min_pressure_psf)
 *   applied to the vertical wall (+ parapet) area tributary to diaphragms.
 *   Each diaphragm takes its larger line load and force. Reactions and
 *   overturning moments retain the internally consistent whole-building
 *   case with greater base shear (directional on ties). Other responses can
 *   be larger in the other case. Keep both base moments for comparison.
 */

export { WIND_VERTICAL_CALC_ID, WIND_VERTICAL_CALC_VERSION } from "./wind-vertical-id";

const asce = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "ASCE/SEI 7",
  edition: "7-22",
  clause,
  detail,
  text: `ASCE 7-22 ${clause}: ${detail}`,
});

/** Statutory minimum MWFRS wall wind pressure per ASCE 7-22 §27.1.5, in psf. */
export const ASCE7_22_MIN_MWFRS_WALL_PSF = 16;

/** ASCE 7-22 equation numbers cited by this calc, in one table. */
export const ASCE7_22_WIND_VERTICAL_EQ = {
  /** Velocity pressure qz = 0.00256·Kz·Kzt·Ke·V² (psf). */
  velocityPressure: "26.10-1",
  /** MWFRS directional design wind pressure p = Kd·[q·G·Cp - qi·(GCpi)]. */
  designPressure: "27.3-1",
  /** MWFRS parapet design wind pressure p_p = Kd·qp·(GCpn). */
  parapetPressure: "27.3-4",
} as const;
const EQ = ASCE7_22_WIND_VERTICAL_EQ;

export const WIND_VERTICAL_KZ = asce("Table 26.10-1 Note 1 & Table 26.11-1", "velocity pressure exposure coefficient Kz = 2.41·(min(max(z, 15), zg)/zg)^(2/alpha)");
export const WIND_VERTICAL_VELOCITY = asce(`§26.10.2, Eq. ${EQ.velocityPressure}`, "velocity pressure qz = 0.00256·Kz·Kzt·Ke·V² (psf)");
export const WIND_VERTICAL_PRESSURE = asce(`§27.3.1, Eq. ${EQ.designPressure}`, "MWFRS net lateral wall pressure p_net = Kd·G·(qz·Cp_w - qh·Cp_l); internal ±GCpi cancels between opposite windward and leeward walls");
export const WIND_VERTICAL_PARAPET = asce(`§27.3.4, Eq. ${EQ.parapetPressure}`, "MWFRS parapet design wind pressure p_p = Kd·qp·(GCpn) with qp evaluated at top of parapet (h + h_p)");
export const WIND_VERTICAL_MIN_LOAD = asce("§27.1.5", "minimum MWFRS design wind load of 16 psf applied to projected vertical wall area");
export const WIND_VERTICAL_KE_DEFAULT = asce("§26.9, Table 26.9-1", "ground elevation factor Ke permitted to be taken as 1.0 conservatively for all elevations");

/** Said on every run: what the calc takes on trust and what to compare it with. */
export const WIND_VERTICAL_INPUTS_NOTE =
  "Inputs taken as given: Pressures and forces are strength-level for ultimate wind speeds (apply the governing load-combination factor, such as 0.6W for ASD, once). Basic wind speed V, exposure category, Kd, Kzt, Ke, G, Cp_windward, Cp_leeward, building width, diaphragm elevations and optional parapet GCpn come from the project's hazard report, drawings and ASCE 7-22 tables; none are invented. Check each against its source and compare against a hand calculation (four worked reference cases ship with this calc).";

/** Said on every run: explicit engineering scope of this calculation. */
export const WIND_VERTICAL_SCOPE_NOTE =
  "Rigid/simple diaphragm tributary vertical distribution along one principal wind direction only (lower half of first story transfers directly to base/foundation; windward Kz evaluated at each diaphragm elevation). Does not cover torsional load cases (ASCE 7-22 Fig. 27.3-8 Cases 2 and 4), pitched-roof projected vertical wind load (8 psf roof projection in §27.1.5), roof suction uplift, flexible-building gust factor Gf, tornado loads (Ch. 32), or Components & Cladding pressures (Ch. 30).";

const sourcedExposure = z
  .object({
    value: z.enum(["B", "C", "D"]),
    source: z.string().trim().min(3, "Say where this value came from (a table, a map, a study or a report)").max(200),
  })
  .strict();

export const windDiaphragmLevelSchema = z
  .object({
    /** Diaphragm label (e.g. "Level 2", "Roof"). Must be unique across levels. */
    name: z.string().trim().min(1, "Give each diaphragm level a non-empty name").max(80),
    /** Diaphragm elevation above base z = 0, ft (strictly positive, strictly increasing). */
    elevation_ft: z.number().finite().positive().max(3000),
    /** Optional per-level tributary building width normal to wind, ft (overrides building width_ft for setbacks). */
    width_ft: z.number().finite().positive().max(5000).optional(),
  })
  .strict();

export const windParapetSchema = z
  .object({
    /** Parapet height h_p above the top (roof) diaphragm elevation, ft. */
    height_ft: z.number().finite().positive().max(100),
    /** Combined net pressure coefficient GCpn per ASCE 7-22 §27.3.4 (e.g. 1.5 windward parapet, or 2.5 windward + leeward combined). */
    gcpn: sourced(z.number().finite().positive().max(10)),
  })
  .strict();

export const windVerticalInputSchema = z
  .object({
    /** Basic wind speed V, mph (from ASCE 7-22 hazard map or tool). */
    v_mph: sourced(z.number().finite().positive().max(400)),
    /** Wind exposure category ("B" | "C" | "D") per ASCE 7-22 §26.7 with its source. */
    exposure: sourcedExposure,
    /** Wind directionality factor Kd (ASCE 7-22 Table 26.6-1). */
    kd: sourced(z.number().finite().positive().max(1.5)),
    /** Topographic factor Kzt (ASCE 7-22 §26.8.2). */
    kzt: sourced(z.number().finite().positive().max(10)),
    /** Ground elevation factor Ke (ASCE 7-22 §26.9). Optional: defaults to conservative 1.0 with a Not checked warning. */
    ke: sourced(z.number().finite().positive().max(1.5)).optional(),
    /** Gust-effect factor G (ASCE 7-22 §26.11). */
    g: sourced(z.number().finite().positive().max(5)),
    /** Windward wall external pressure coefficient Cp (ASCE 7-22 Fig. 27.3-1, typically 0.8). */
    cp_windward: sourced(z.number().finite().positive().max(5)),
    /** Leeward wall external pressure coefficient Cp (ASCE 7-22 Fig. 27.3-1, typically -0.5 to -0.2 based on L/B). */
    cp_leeward: sourced(z.number().finite().min(-5).max(0)),
    /** Default building width B normal to the wind direction, ft (may be overridden per level for setbacks). */
    width_ft: z.number().finite().positive().max(5000),
    /** Optional minimum wall wind pressure, psf (defaults to 16 psf per ASCE 7-22 §27.1.5). */
    min_pressure_psf: z.number().finite().min(ASCE7_22_MIN_MWFRS_WALL_PSF).max(200).optional(),
    /** Ordered diaphragm levels above base z = 0 (1 to 100 levels, strictly increasing elevation_ft > 0). */
    levels: z.array(windDiaphragmLevelSchema).min(1, "Give at least one diaphragm level above base z = 0").max(100),
    /** Optional roof parapet above the highest diaphragm per ASCE 7-22 §27.3.4. */
    parapet: windParapetSchema.optional(),
  })
  .strict()
  .superRefine((i, ctx) => {
    const seenNames = new Set<string>();
    let prevElev = 0;
    i.levels.forEach((lvl, idx) => {
      const norm = lvl.name.toLowerCase();
      if (seenNames.has(norm)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["levels", idx, "name"],
          message: `Duplicate level name "${lvl.name}". Each diaphragm level must have a distinct name.`,
        });
      }
      seenNames.add(norm);
      if (lvl.elevation_ft <= prevElev) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["levels", idx, "elevation_ft"],
          message: `Level "${lvl.name}" elevation (${lvl.elevation_ft} ft) must be strictly greater than the level below (${prevElev} ft). Supply diaphragm levels in ascending order.`,
        });
      }
      prevElev = lvl.elevation_ft;
    });
  });

export type WindVerticalInput = z.input<typeof windVerticalInputSchema>;

export interface WindVerticalParapetResult {
  readonly heightFt: number;
  readonly topElevationFt: number;
  readonly centroidElevationFt: number;
  readonly widthFt: number;
  readonly gcpn: number;
  readonly gcpnSource: string;
  readonly kz: number;
  readonly qpPsf: number;
  readonly pressurePsf: number;
  readonly directionalLineLoadPlf: number;
  readonly directionalForceKip: number;
  readonly minLineLoadPlf: number;
  readonly minForceKip: number;
  /** Base shear case parapet line load (plf). */
  readonly lineLoadPlf: number;
  /** Base shear case parapet lateral force (kip) delivered to the roof diaphragm. */
  readonly forceKip: number;
}

export interface WindVerticalLevelResult {
  /** 1-based diaphragm index ordered ascending from lowest elevated diaphragm (1) to roof (n). */
  readonly index: number;
  readonly name: string;
  readonly elevationFt: number;
  readonly widthFt: number;
  readonly widthOverridden: boolean;
  /** Lower edge of tributary wall band above base z = 0, ft. */
  readonly zLowFt: number;
  /** Upper edge of tributary wall band (excluding parapet), ft. */
  readonly zHighFt: number;
  /** Tributary wall vertical height (zHigh - zLow), ft. */
  readonly wallTributaryHeightFt: number;
  /** Total tributary height including roof parapet height when present on roof, ft. */
  readonly tributaryHeightFt: number;
  /** Projected tributary vertical area (tributaryHeightFt * widthFt), sq ft. */
  readonly tributaryAreaSqft: number;
  readonly kz: number;
  readonly qzPsf: number;
  /** Windward external wall pressure Kd·qz·G·Cp_w, psf (positive inward). */
  readonly pWindwardPsf: number;
  /** Leeward external wall pressure Kd·qh·G·Cp_l, psf (non-positive suction). */
  readonly pLeewardPsf: number;
  /** Combined net lateral wall pressure p_w - p_l, psf (positive in wind direction). */
  readonly pNetPsf: number;
  /** Directional-procedure wall line load p_net · wallTributaryHeightFt, plf. */
  readonly wallLineLoadPlf: number;
  /** Directional-procedure wall force wallLineLoadPlf · widthFt / 1000, kip. */
  readonly wallForceKip: number;
  /** Directional-procedure total diaphragm line load (wall + parapet on roof), plf. */
  readonly directionalLineLoadPlf: number;
  /** Directional-procedure total diaphragm force (wall + parapet on roof), kip. */
  readonly directionalForceKip: number;
  /** §27.1.5 minimum-load diaphragm line load, plf. */
  readonly minLineLoadPlf: number;
  /** §27.1.5 minimum-load diaphragm force, kip. */
  readonly minForceKip: number;
  /** Envelope diaphragm lateral line load w_i (plf). */
  readonly lineLoadPlf: number;
  /** Envelope diaphragm lateral force F_i (kip). */
  readonly forceKip: number;
  /** Base shear case cumulative story shear V_i = sum of simultaneous forces (shear in story directly below diaphragm i), kip. */
  readonly storyShearKip: number;
  /** Base shear case story overturning moment M_i at diaphragm i from forces above (including parapet arm), kip.ft. */
  readonly overturningMomentKipFt: number;
}

export interface WindVerticalResult {
  readonly vMph: number;
  readonly exposure: WindExposure;
  readonly exposureSource: string;
  readonly kd: number;
  readonly kzt: number;
  readonly keUsed: number;
  readonly keAssumed: boolean;
  readonly g: number;
  readonly cpWindward: number;
  readonly cpLeeward: number;
  readonly defaultWidthFt: number;
  readonly meanRoofHeightFt: number;
  readonly kh: number;
  readonly qhPsf: number;
  readonly pLeewardPsf: number;
  readonly minPressurePsf: number;
  readonly minPressureDefaulted: boolean;
  readonly parapet: WindVerticalParapetResult | null;
  readonly calculatedBaseShearKip: number;
  readonly minimumWallShearKip: number;
  /** True when the minimum wall-load case has greater base shear. */
  readonly governsMinimum: boolean;
  /** Governing base shear V_base = max(calculatedBaseShearKip, minimumWallShearKip), kip. */
  readonly baseShearKip: number;
  /** Base shear case overturning moment M_base at z = 0 (with parapet arm h_roof + h_p / 2), kip.ft. */
  readonly baseOverturningMomentKipFt: number;
  /** Base shear case resultant height h_eff = M_base / V_base, ft. */
  readonly effectiveHeightFt: number;
  /** Per-diaphragm results ordered ascending from lowest elevated level (1) to roof (n). */
  readonly levels: readonly WindVerticalLevelResult[];
}

/** Pure arithmetic for ASCE 7-22 Ch. 27 MWFRS diaphragm vertical wind distribution (US units: ft, mph, psf, plf, kip, kip.ft). */
export function windVerticalDistribution(i: z.output<typeof windVerticalInputSchema>): WindVerticalResult {
  const vMph = i.v_mph.value;
  const exposure = i.exposure.value;
  const kd = i.kd.value;
  const kzt = i.kzt.value;
  const keAssumed = i.ke === undefined;
  const keUsed = i.ke?.value ?? 1.0;
  const g = i.g.value;
  const cpWindward = i.cp_windward.value;
  const cpLeeward = i.cp_leeward.value;
  const minPressureDefaulted = i.min_pressure_psf === undefined;
  const minPressurePsf = i.min_pressure_psf ?? ASCE7_22_MIN_MWFRS_WALL_PSF;

  const n = i.levels.length;
  const roofLevel = i.levels[n - 1];
  if (!roofLevel) throw new CalcRangeError();
  const meanRoofHeightFt = roofLevel.elevation_ft;
  const roofWidthFt = roofLevel.width_ft ?? i.width_ft;

  const kh = windKz("2022", exposure, meanRoofHeightFt, "directional");
  const qhPsf = windVelocityPressurePsf(vMph, kh, kzt, keUsed);
  const pLeewardPsf = kd * qhPsf * g * cpLeeward;
  if (![kh, qhPsf, pLeewardPsf].every((x) => Number.isFinite(x)) || qhPsf <= 0) {
    throw new CalcRangeError();
  }

  let parapetDraft: Omit<WindVerticalParapetResult, "lineLoadPlf" | "forceKip"> | null = null;
  if (i.parapet) {
    const heightFt = i.parapet.height_ft;
    const topElevationFt = meanRoofHeightFt + heightFt;
    const centroidElevationFt = meanRoofHeightFt + heightFt / 2;
    const kzP = windKz("2022", exposure, topElevationFt, "directional");
    const qpPsf = windVelocityPressurePsf(vMph, kzP, kzt, keUsed);
    const pressurePsf = kd * qpPsf * i.parapet.gcpn.value;
    const directionalLineLoadPlf = pressurePsf * heightFt;
    const directionalForceKip = (directionalLineLoadPlf * roofWidthFt) / 1000;
    const minLineLoadPlf = minPressurePsf * heightFt;
    const minForceKip = (minLineLoadPlf * roofWidthFt) / 1000;
    if (![kzP, qpPsf, pressurePsf, directionalLineLoadPlf, directionalForceKip, minLineLoadPlf, minForceKip].every((x) => Number.isFinite(x) && x >= 0)) {
      throw new CalcRangeError();
    }
    parapetDraft = {
      heightFt,
      topElevationFt,
      centroidElevationFt,
      widthFt: roofWidthFt,
      gcpn: i.parapet.gcpn.value,
      gcpnSource: i.parapet.gcpn.source,
      kz: kzP,
      qpPsf,
      pressurePsf,
      directionalLineLoadPlf,
      directionalForceKip,
      minLineLoadPlf,
      minForceKip,
    };
  }

  const rawLevels = i.levels.map((lvl, idx) => {
    const isRoof = idx === n - 1;
    const prev = idx > 0 ? i.levels[idx - 1] : undefined;
    const next = idx < n - 1 ? i.levels[idx + 1] : undefined;
    const zLowFt = prev ? (prev.elevation_ft + lvl.elevation_ft) / 2 : lvl.elevation_ft / 2;
    const zHighFt = next ? (lvl.elevation_ft + next.elevation_ft) / 2 : lvl.elevation_ft;
    const wallTributaryHeightFt = zHighFt - zLowFt;
    const widthOverridden = lvl.width_ft !== undefined;
    const widthFt = lvl.width_ft ?? i.width_ft;
    const tributaryHeightFt = wallTributaryHeightFt + (isRoof && parapetDraft ? parapetDraft.heightFt : 0);
    const tributaryAreaSqft = tributaryHeightFt * widthFt;

    const kz = windKz("2022", exposure, lvl.elevation_ft, "directional");
    const qzPsf = windVelocityPressurePsf(vMph, kz, kzt, keUsed);
    const pWindwardPsf = kd * qzPsf * g * cpWindward;
    const pNetPsf = pWindwardPsf - pLeewardPsf;
    const wallLineLoadPlf = pNetPsf * wallTributaryHeightFt;
    const wallForceKip = (wallLineLoadPlf * widthFt) / 1000;
    const directionalLineLoadPlf = wallLineLoadPlf + (isRoof && parapetDraft ? parapetDraft.directionalLineLoadPlf : 0);
    const directionalForceKip = wallForceKip + (isRoof && parapetDraft ? parapetDraft.directionalForceKip : 0);

    const minWallLineLoadPlf = minPressurePsf * wallTributaryHeightFt;
    const minWallForceKip = (minWallLineLoadPlf * widthFt) / 1000;
    const minLineLoadPlf = minWallLineLoadPlf + (isRoof && parapetDraft ? parapetDraft.minLineLoadPlf : 0);
    const minForceKip = minWallForceKip + (isRoof && parapetDraft ? parapetDraft.minForceKip : 0);

    if (
      ![wallTributaryHeightFt, tributaryHeightFt, tributaryAreaSqft, kz, qzPsf, pWindwardPsf, pNetPsf, wallLineLoadPlf, wallForceKip, directionalLineLoadPlf, directionalForceKip, minLineLoadPlf, minForceKip].every(
        (x) => Number.isFinite(x) && x >= 0,
      ) ||
      wallTributaryHeightFt <= 0
    ) {
      throw new CalcRangeError();
    }

    return {
      index: idx + 1,
      name: lvl.name,
      elevationFt: lvl.elevation_ft,
      widthFt,
      widthOverridden,
      zLowFt,
      zHighFt,
      wallTributaryHeightFt,
      tributaryHeightFt,
      tributaryAreaSqft,
      kz,
      qzPsf,
      pWindwardPsf,
      pLeewardPsf,
      pNetPsf,
      wallLineLoadPlf,
      wallForceKip,
      directionalLineLoadPlf,
      directionalForceKip,
      minWallForceKip,
      minLineLoadPlf,
      minForceKip,
    };
  });

  const calculatedBaseShearKip = rawLevels.reduce((acc, row) => acc + row.directionalForceKip, 0);
  const minimumWallShearKip = rawLevels.reduce((acc, row) => acc + row.minForceKip, 0);
  const governsMinimum = minimumWallShearKip > calculatedBaseShearKip;

  const parapet: WindVerticalParapetResult | null = parapetDraft
    ? {
        ...parapetDraft,
        lineLoadPlf: governsMinimum ? parapetDraft.minLineLoadPlf : parapetDraft.directionalLineLoadPlf,
        forceKip: governsMinimum ? parapetDraft.minForceKip : parapetDraft.directionalForceKip,
      }
    : null;

  // O(n) single pass from roof down to base for cumulative story shear and overturning moment.
  // Parapet force acts at centroid h_roof + h_p / 2 above the roof diaphragm.
  const levels: WindVerticalLevelResult[] = [];
  let storyShearKip = parapet ? parapet.forceKip : 0;
  let overturningMomentKipFt = 0;
  let aboveFt: number | undefined = parapet ? parapet.centroidElevationFt : undefined;

  for (let idx = rawLevels.length - 1; idx >= 0; idx--) {
    const row = rawLevels[idx];
    if (!row) throw new CalcRangeError();
    if (aboveFt !== undefined) {
      overturningMomentKipFt += storyShearKip * (aboveFt - row.elevationFt);
    }
    aboveFt = row.elevationFt;
    const activeWallForceKip = governsMinimum ? row.minWallForceKip : row.wallForceKip;
    storyShearKip += activeWallForceKip;

    const lineLoadPlf = Math.max(row.minLineLoadPlf, row.directionalLineLoadPlf);
    const forceKip = Math.max(row.minForceKip, row.directionalForceKip);

    if (![lineLoadPlf, forceKip, storyShearKip, overturningMomentKipFt].every((x) => Number.isFinite(x) && x >= 0)) {
      throw new CalcRangeError();
    }

    levels.push({
      index: row.index,
      name: row.name,
      elevationFt: row.elevationFt,
      widthFt: row.widthFt,
      widthOverridden: row.widthOverridden,
      zLowFt: row.zLowFt,
      zHighFt: row.zHighFt,
      wallTributaryHeightFt: row.wallTributaryHeightFt,
      tributaryHeightFt: row.tributaryHeightFt,
      tributaryAreaSqft: row.tributaryAreaSqft,
      kz: row.kz,
      qzPsf: row.qzPsf,
      pWindwardPsf: row.pWindwardPsf,
      pLeewardPsf: row.pLeewardPsf,
      pNetPsf: row.pNetPsf,
      wallLineLoadPlf: row.wallLineLoadPlf,
      wallForceKip: row.wallForceKip,
      directionalLineLoadPlf: row.directionalLineLoadPlf,
      directionalForceKip: row.directionalForceKip,
      minLineLoadPlf: row.minLineLoadPlf,
      minForceKip: row.minForceKip,
      lineLoadPlf,
      forceKip,
      storyShearKip,
      overturningMomentKipFt,
    });
  }
  levels.reverse();

  const lowestLevel = levels[0];
  if (!lowestLevel) throw new CalcRangeError();
  const baseShearKip = storyShearKip;
  const baseOverturningMomentKipFt = overturningMomentKipFt + storyShearKip * lowestLevel.elevationFt;
  const effectiveHeightFt = baseShearKip > 0 ? baseOverturningMomentKipFt / baseShearKip : 0;

  if (![calculatedBaseShearKip, minimumWallShearKip, baseShearKip, baseOverturningMomentKipFt, effectiveHeightFt].every((x) => Number.isFinite(x) && x >= 0) || baseShearKip <= 0) {
    throw new CalcRangeError();
  }

  return {
    vMph,
    exposure,
    exposureSource: i.exposure.source,
    kd,
    kzt,
    keUsed,
    keAssumed,
    g,
    cpWindward,
    cpLeeward,
    defaultWidthFt: i.width_ft,
    meanRoofHeightFt,
    kh,
    qhPsf,
    pLeewardPsf,
    minPressurePsf,
    minPressureDefaulted,
    parapet,
    calculatedBaseShearKip,
    minimumWallShearKip,
    governsMinimum,
    baseShearKip,
    baseOverturningMomentKipFt,
    effectiveHeightFt,
    levels,
  };
}

/** Keep the two load cases intact. Each roof force already includes its parapet at roof level. */
export function windCaseMoments(r: WindVerticalResult) {
  const arm = (r.parapet?.heightFt ?? 0) / 2;
  let directional = (r.parapet?.directionalForceKip ?? 0) * arm;
  let minimum = (r.parapet?.minForceKip ?? 0) * arm;
  // The combined roof force can mask a larger parapet moment at the roof diaphragm.
  const p = r.parapet;
  let mixed = p !== null && p.forceKip < Math.max(p.directionalForceKip, p.minForceKip);
  for (const level of r.levels) {
    directional += level.directionalForceKip * level.elevationFt;
    minimum += level.minForceKip * level.elevationFt;
    if ((r.governsMinimum ? level.minForceKip : level.directionalForceKip) < level.forceKip) mixed = true;
  }
  if (!Number.isFinite(directional) || !Number.isFinite(minimum)) throw new CalcRangeError();
  return { directional, minimum, mixed: mixed || (r.governsMinimum ? directional > minimum : minimum > directional) };
}

function exposureCite(exposure: WindExposure, source: string): CalcCitation {
  return {
    source: "design_criteria",
    code: "Given with the inputs",
    edition: null,
    clause: source,
    detail: `Exposure ${exposure}`,
    text: `Exposure ${exposure}, as given (source: ${source})`,
  };
}

type Output = CalcOutput<WindVerticalResult>;

export function runWindVerticalDistribution(i: z.output<typeof windVerticalInputSchema>): Output {
  const r = windVerticalDistribution(i);
  const moments = windCaseMoments(r);
  const given = {
    v: givenCite("V", i.v_mph, "design_criteria"),
    exp: exposureCite(i.exposure.value, i.exposure.source),
    kd: givenCite("Kd", i.kd, "code"),
    kzt: givenCite("Kzt", i.kzt, "design_criteria"),
    ke: i.ke ? givenCite("Ke", i.ke, "code") : WIND_VERTICAL_KE_DEFAULT,
    g: givenCite("G", i.g, "code"),
    cpW: givenCite("Cp_windward", i.cp_windward, "code"),
    cpL: givenCite("Cp_leeward", i.cp_leeward, "code"),
    gcpn: i.parapet ? givenCite("GCpn", i.parapet.gcpn, "code") : null,
  };

  const khCites = [WIND_VERTICAL_KZ, given.exp];
  const qhCites = [WIND_VERTICAL_VELOCITY, ...khCites, given.kzt, given.ke, given.v];
  const leewardCites = [WIND_VERTICAL_PRESSURE, given.kd, given.g, given.cpL, ...qhCites];
  const windwardBaseCites = [WIND_VERTICAL_PRESSURE, given.kd, given.g, given.cpW, ...qhCites];
  const allBaseCites = [
    ...windwardBaseCites,
    given.cpL,
    WIND_VERTICAL_MIN_LOAD,
    ...(given.gcpn ? [WIND_VERTICAL_PARAPET, given.gcpn] : []),
  ];

  const values: CalcValueRow[] = [
    { key: "mean_roof_height", label: "Mean roof height h", value: roundTo(r.meanRoofHeightFt, 2), unit: "ft", cite: [WIND_VERTICAL_VELOCITY] },
    { key: "kh", label: `Exposure coefficient Kh at h = ${r.meanRoofHeightFt} ft (Exposure ${r.exposure})`, value: roundTo(r.kh, 4), unit: "ratio", cite: khCites },
    { key: "qh", label: `Velocity pressure at mean roof height qh (Eq. ${EQ.velocityPressure})`, value: roundTo(r.qhPsf, 2), unit: "psf", cite: qhCites },
    { key: "p_leeward", label: `Leeward wall external pressure p_l (Eq. ${EQ.designPressure})`, value: roundTo(r.pLeewardPsf, 2), unit: "psf", cite: leewardCites },
    { key: "calculated_base_shear", label: "Directional procedure base shear V_calc", value: roundTo(r.calculatedBaseShearKip, 2), unit: "kip", cite: allBaseCites },
    { key: "minimum_wall_shear", label: `Minimum wall-load base shear V_min (${r.minPressurePsf} psf, §27.1.5)`, value: roundTo(r.minimumWallShearKip, 2), unit: "kip", cite: [WIND_VERTICAL_MIN_LOAD] },
    { key: "governs_minimum", label: "Minimum wall pressure (§27.1.5) governs base shear", value: r.governsMinimum, unit: null, cite: [WIND_VERTICAL_MIN_LOAD, WIND_VERTICAL_PRESSURE] },
    { key: "base_shear", label: "Governing wind base shear V_base", value: roundTo(r.baseShearKip, 2), unit: "kip", cite: allBaseCites },
    { key: "directional_base_moment", label: "Directional base moment", value: roundTo(moments.directional, 2), unit: "kip.ft", cite: allBaseCites },
    { key: "minimum_base_moment", label: "Minimum wall-load case base moment", value: roundTo(moments.minimum, 2), unit: "kip.ft", cite: [WIND_VERTICAL_MIN_LOAD] },
    { key: "base_overturning_moment", label: "Base shear case overturning moment M_base", value: roundTo(r.baseOverturningMomentKipFt, 2), unit: "kip.ft", cite: allBaseCites },
    { key: "effective_height", label: "Base shear case resultant height h_eff = M_base / V_base", value: roundTo(r.effectiveHeightFt, 2), unit: "ft", cite: allBaseCites },
  ];

  const steps: CalcStepRow[] = [
    {
      label: "Roof velocity pressure qh",
      detail: `Exposure ${r.exposure} at h = ${r.meanRoofHeightFt} ft => Kh = ${roundTo(r.kh, 4)}; Eq. ${EQ.velocityPressure}: qh = 0.00256 × ${roundTo(r.kh, 4)} × ${r.kzt} × ${r.keUsed}${r.keAssumed ? " (conservative §26.9)" : ""} × ${r.vMph}² = ${roundTo(r.qhPsf, 2)} psf`,
      cite: qhCites,
    },
    {
      label: "Uniform leeward wall pressure p_l",
      detail: `Eq. ${EQ.designPressure}: p_l = Kd·qh·G·Cp_l = ${r.kd} × ${roundTo(r.qhPsf, 2)} × ${r.g} × (${r.cpLeeward}) = ${roundTo(r.pLeewardPsf, 2)} psf (suction; internal ±GCpi cancels across opposite walls)`,
      cite: leewardCites,
    },
  ];

  if (r.parapet && given.gcpn) {
    const pCites = [WIND_VERTICAL_PARAPET, WIND_VERTICAL_VELOCITY, WIND_VERTICAL_KZ, given.exp, given.kd, given.kzt, given.ke, given.v, given.gcpn];
    values.push(
      { key: "parapet_qp", label: `Parapet top velocity pressure qp at z = ${roundTo(r.parapet.topElevationFt, 2)} ft`, value: roundTo(r.parapet.qpPsf, 2), unit: "psf", cite: pCites },
      { key: "parapet_pressure", label: `Parapet design wind pressure p_p (Eq. ${EQ.parapetPressure})`, value: roundTo(r.parapet.pressurePsf, 2), unit: "psf", cite: pCites },
      { key: "parapet_force", label: "Base shear case parapet lateral force F_p delivered to roof", value: roundTo(r.parapet.forceKip, 2), unit: "kip", cite: [...pCites, WIND_VERTICAL_MIN_LOAD] },
    );
    steps.push({
      label: `Roof parapet (h_p = ${r.parapet.heightFt} ft, top z_p = ${roundTo(r.parapet.topElevationFt, 2)} ft)`,
      detail: `Kz(${roundTo(r.parapet.topElevationFt, 2)} ft) = ${roundTo(r.parapet.kz, 4)}, qp = ${roundTo(r.parapet.qpPsf, 2)} psf; Eq. ${EQ.parapetPressure}: p_p = ${r.kd} × ${roundTo(r.parapet.qpPsf, 2)} × ${r.parapet.gcpn} = ${roundTo(r.parapet.pressurePsf, 2)} psf => w_p = ${roundTo(r.parapet.directionalLineLoadPlf, 2)} plf, F_p(dir) = ${roundTo(r.parapet.directionalForceKip, 2)} kip (min case ${roundTo(r.parapet.minForceKip, 2)} kip), centroid at z = ${roundTo(r.parapet.centroidElevationFt, 2)} ft`,
      cite: pCites,
    });
  }

  for (const lvl of r.levels) {
    const prefix = `level_${lvl.index}`;
    const levelCites = [WIND_VERTICAL_KZ, WIND_VERTICAL_VELOCITY, WIND_VERTICAL_PRESSURE, given.exp, given.v, given.kd, given.kzt, given.ke, given.g, given.cpW, given.cpL, WIND_VERTICAL_MIN_LOAD];
    values.push(
      { key: `${prefix}_kz`, label: `Level ${lvl.index} (${lvl.name}) exposure coefficient Kz`, value: roundTo(lvl.kz, 4), unit: "ratio", cite: khCites },
      { key: `${prefix}_qz`, label: `Level ${lvl.index} (${lvl.name}) velocity pressure qz`, value: roundTo(lvl.qzPsf, 2), unit: "psf", cite: qhCites },
      { key: `${prefix}_p_windward`, label: `Level ${lvl.index} (${lvl.name}) windward pressure p_w`, value: roundTo(lvl.pWindwardPsf, 2), unit: "psf", cite: windwardBaseCites },
      { key: `${prefix}_p_net`, label: `Level ${lvl.index} (${lvl.name}) net lateral wall pressure p_net`, value: roundTo(lvl.pNetPsf, 2), unit: "psf", cite: levelCites },
      { key: `${prefix}_trib_height`, label: `Level ${lvl.index} (${lvl.name}) tributary vertical height`, value: roundTo(lvl.tributaryHeightFt, 2), unit: "ft", cite: [WIND_VERTICAL_PRESSURE] },
      { key: `${prefix}_w`, label: `Level ${lvl.index} (${lvl.name}) envelope diaphragm line load w_i`, value: roundTo(lvl.lineLoadPlf, 2), unit: "plf", cite: levelCites },
      { key: `${prefix}_f`, label: `Level ${lvl.index} (${lvl.name}) envelope diaphragm force F_i`, value: roundTo(lvl.forceKip, 2), unit: "kip", cite: levelCites },
      { key: `${prefix}_v`, label: `Level ${lvl.index} (${lvl.name}) base shear case cumulative story shear V_i`, value: roundTo(lvl.storyShearKip, 2), unit: "kip", cite: levelCites },
      { key: `${prefix}_m`, label: `Level ${lvl.index} (${lvl.name}) base shear case story overturning moment M_i`, value: roundTo(lvl.overturningMomentKipFt, 2), unit: "kip.ft", cite: levelCites },
    );

    const band = `[${roundTo(lvl.zLowFt, 2)}, ${roundTo(lvl.zHighFt, 2)}] ft (h_wall = ${roundTo(lvl.wallTributaryHeightFt, 2)} ft${lvl.index === r.levels.length && r.parapet ? ` + ${r.parapet.heightFt} ft parapet` : ""})`;
    steps.push({
      label: `Level ${lvl.index}: ${lvl.name} (z = ${lvl.elevationFt} ft, B = ${lvl.widthFt} ft)`,
      detail: `Band ${band}: Kz = ${roundTo(lvl.kz, 4)}, qz = ${roundTo(lvl.qzPsf, 2)} psf, p_w = ${roundTo(lvl.pWindwardPsf, 2)} psf, p_net = ${roundTo(lvl.pNetPsf, 2)} psf; envelope w_i = ${roundTo(lvl.lineLoadPlf, 2)} plf, F_i = ${roundTo(lvl.forceKip, 2)} kip, V_i = ${roundTo(lvl.storyShearKip, 2)} kip, M_i = ${roundTo(lvl.overturningMomentKipFt, 2)} kip.ft`,
      cite: levelCites,
    });
  }

  steps.push({
    label: "ASCE 7-22 §27.1.5 minimum wall-load check and base totals",
    detail: `V_calc = ${roundTo(r.calculatedBaseShearKip, 2)} kip vs V_min (${r.minPressurePsf} psf) = ${roundTo(r.minimumWallShearKip, 2)} kip => ${r.governsMinimum ? "§27.1.5 minimum wall pressure governs base shear" : "Ch. 27 directional pressures govern base shear"}; V_base = ${roundTo(r.baseShearKip, 2)} kip, M_base = ${roundTo(r.baseOverturningMomentKipFt, 2)} kip.ft, h_eff = ${roundTo(r.effectiveHeightFt, 2)} ft`,
    cite: allBaseCites,
  });

  const issues: CalcIssueRow[] = [];
  if (r.keAssumed) {
    issues.push(
      notChecked(
        "Ground elevation factor Ke (§26.9, Table 26.9-1) was not given; using conservative Ke = 1.0 permitted by ASCE 7-22 §26.9. Give ke with its source to apply site elevation reduction.",
      ),
    );
  }
  if (moments.mixed) {
    issues.push({
      severity: "warning",
      message: "Compare both load cases. Diaphragm forces use local maxima. Never add these maxima to obtain simultaneous reactions. Check both overturning moments.",
      cite: [WIND_VERTICAL_MIN_LOAD, WIND_VERTICAL_PRESSURE],
    });
  }
  if (r.governsMinimum) {
    issues.push({
      severity: "info",
      message: `ASCE 7-22 §27.1.5 minimum wall load (${r.minPressurePsf} psf => V_min = ${roundTo(r.minimumWallShearKip, 2)} kip) exceeds calculated directional base shear (V_calc = ${roundTo(r.calculatedBaseShearKip, 2)} kip) and sets the reported base shear case.`,
      cite: [WIND_VERTICAL_MIN_LOAD],
    });
  }
  issues.push({ severity: "info", message: WIND_VERTICAL_SCOPE_NOTE, cite: [WIND_VERTICAL_PRESSURE, WIND_VERTICAL_MIN_LOAD] });
  issues.push({ severity: "info", message: WIND_VERTICAL_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

const EX_SITE = "Synthetic site value for the example (use ASCE 7-22 hazard tool and project drawings)";
export const WIND_VERTICAL_EXAMPLE: WindVerticalInput = {
  v_mph: { value: 115, source: `${EX_SITE}: basic wind speed V` },
  exposure: { value: "C", source: `${EX_SITE}: ASCE 7-22 §26.7 Exposure C` },
  kd: { value: 0.85, source: "ASCE 7-22 Table 26.6-1, Buildings MWFRS (example value)" },
  kzt: { value: 1.0, source: "ASCE 7-22 §26.8.2, flat terrain (example value)" },
  ke: { value: 1.0, source: "ASCE 7-22 Table 26.9-1, sea level / conservative (example value)" },
  g: { value: 0.85, source: "ASCE 7-22 §26.11.1, rigid structure (example value)" },
  cp_windward: { value: 0.8, source: "ASCE 7-22 Fig. 27.3-1, windward wall (example value)" },
  cp_leeward: { value: -0.5, source: "ASCE 7-22 Fig. 27.3-1, leeward wall L/B <= 1 (example value)" },
  width_ft: 100,
  levels: [
    { name: "Level 2", elevation_ft: 14 },
    { name: "Level 3", elevation_ft: 28 },
    { name: "Roof", elevation_ft: 42 },
  ],
};

export const WIND_VERTICAL_CALC = defineCalc({
  id: WIND_VERTICAL_CALC_ID,
  version: WIND_VERTICAL_CALC_VERSION,
  domain: "struct",
  title: "Wind vertical distribution to diaphragms (ASCE 7-22 Ch. 27 MWFRS)",
  summary:
    "ASCE 7-22 Ch. 27 MWFRS directional procedure vertical distribution of wind pressures to horizontal diaphragms: Kz(z) (Table 26.10-1 Note 1), qz/qh (Eq. 26.10-1), net lateral wall pressure p_net = Kd·G·(qz·Cp_w - qh·Cp_l) (Eq. 27.3-1), optional roof parapet load p_p = Kd·qp·GCpn (Eq. 27.3-4), per-diaphragm tributary line load w_i and force F_i, cumulative story shear V_i, overturning moment M_i, base shear V_base, base overturning moment M_base, and ASCE 7-22 §27.1.5 16 psf minimum wall-load check. Every wind parameter carries its explicit source.",
  codeFamily: null,
  needsModel: false,
  input: windVerticalInputSchema,
  example: WIND_VERTICAL_EXAMPLE,
  references: WIND_VERTICAL_REFERENCES,
  run: (input) => runWindVerticalDistribution(input),
});
