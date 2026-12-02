// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { defineCalc, type CalcIssue, type CalcStep, type CalcValue } from "@permitzip/bim-calc";
import {
  extractModelAnalyticalBoundaries,
  siteBarometricPressurePa,
  siteOf,
  spacesOfZone,
  zonesServedBy,
  type AnalyticalSurface,
  type ElementId,
  type ModelState,
  type SiteDesignCondition,
  type SpaceAnalyticalBoundaries,
} from "@permitzip/bim-kernel";
import { convert, to } from "@permitzip/bim-units";
import { psychrometricState } from "./psychrometrics/engine";
import { registeredVentilationReader } from "./ventilation/kernel-seam";

const DEFAULT_U_SI: Readonly<Record<AnalyticalSurface["category"], number>> = {
  exterior_wall: 0.36,
  interior_wall: 1.6,
  air_wall: 0,
  floor_ground: 0.45,
  floor_interior: 1.2,
  floor_exterior: 0.35,
  roof: 0.19,
  ceiling: 1.4,
  shading: 0,
};

const ASHRAE_SOLAR_MONTH: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 1200, 0.142, 0.058],
  [-20.0, 1230, 0.142, 0.058],
  [-10.8, 1214, 0.144, 0.06],
  [0.0, 1185, 0.156, 0.071],
  [11.6, 1135, 0.18, 0.097],
  [20.0, 1104, 0.196, 0.121],
  [23.45, 1088, 0.205, 0.134],
  [20.6, 1085, 0.207, 0.136],
  [12.3, 1107, 0.201, 0.122],
  [0.0, 1151, 0.177, 0.092],
  [-10.5, 1192, 0.16, 0.073],
  [-19.8, 1220, 0.149, 0.063],
  [-23.45, 1233, 0.142, 0.057],
];

const DAILY_RANGE_FRACTION: Readonly<Record<number, number>> = {
  8: 0.71,
  9: 0.55,
  10: 0.38,
  11: 0.23,
  12: 0.13,
  13: 0.05,
  14: 0.01,
  15: 0.0,
  16: 0.03,
  17: 0.1,
};

const DEG = Math.PI / 180;
const CP_AIR = 1006;
const H_FG = 2_501_000;
const H_EXT = 22.7;

function round2(v: number): number {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function outdoorHumidityRatio(cond: SiteDesignCondition, pPa: number): number {
  const db = cond.dryBulbC;
  if (cond.enthalpyKJPerKg !== undefined && (cond.basis === "peak_enthalpy" || (cond.wetBulbC === undefined && cond.dewPointC === undefined))) {
    return psychrometricState({ dryBulbC: db, enthalpyKJPerKg: cond.enthalpyKJPerKg, barometricPressurePa: pPa }).humidityRatioKgPerKg;
  }
  if (cond.dewPointC !== undefined && (cond.basis === "peak_dew_point" || cond.wetBulbC === undefined)) {
    return psychrometricState({ dryBulbC: db, dewPointC: cond.dewPointC, barometricPressurePa: pPa }).humidityRatioKgPerKg;
  }
  if (cond.wetBulbC !== undefined) {
    return psychrometricState({ dryBulbC: db, wetBulbC: cond.wetBulbC, barometricPressurePa: pPa }).humidityRatioKgPerKg;
  }
  const rh = cond.relativeHumidity ?? (cond.season === "winter" ? 0.8 : 0.5);
  return psychrometricState({ dryBulbC: db, relativeHumidity: rh, barometricPressurePa: pPa }).humidityRatioKgPerKg;
}

function solarOnSurfaceWPerM2(
  month: number,
  hour: number,
  latDeg: number,
  surfAzDeg: number,
  tiltDeg: number,
): number {
  const row = ASHRAE_SOLAR_MONTH[Math.max(1, Math.min(12, Math.round(month)))] ?? ASHRAE_SOLAR_MONTH[7]!;
  const [decDeg, A, B, C] = row;
  const lat = latDeg * DEG;
  const dec = decDeg * DEG;
  const hAng = (hour - 12) * 15 * DEG;
  const sinBeta = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hAng);
  if (sinBeta <= 0.02) return 0;
  const cosBeta = Math.sqrt(Math.max(0, 1 - sinBeta * sinBeta));
  const dni = A * Math.exp(-B / sinBeta);
  const cosPhi = Math.max(-1, Math.min(1, (Math.sin(dec) - sinBeta * Math.sin(lat)) / Math.max(1e-6, cosBeta * Math.cos(lat))));
  let sunAz = Math.acos(cosPhi) / DEG;
  if (hour > 12) sunAz = 360 - sunAz;
  const tilt = tiltDeg * DEG;
  const gamma = (sunAz - surfAzDeg) * DEG;
  const cosTheta = Math.max(0, cosBeta * Math.cos(gamma) * Math.sin(tilt) + sinBeta * Math.cos(tilt));
  const diffuse = C * dni * ((1 + Math.cos(tilt)) / 2);
  const ground = 0.2 * dni * (sinBeta + C) * ((1 - Math.cos(tilt)) / 2);
  return dni * cosTheta + diffuse + ground;
}

export interface DesignDaySpaceLoadRow {
  readonly spaceId: ElementId;
  readonly number: string;
  readonly name: string;
  readonly floorAreaFt2: number;
  readonly isConvex: boolean;
  readonly coolingSensibleBtuh: number;
  readonly coolingLatentBtuh: number;
  readonly coolingTotalBtuh: number;
  readonly heatingTotalBtuh: number;
  readonly supplyCfm: number;
  readonly oaCfm: number;
  readonly peakCoolingConditionId: string;
  readonly peakHeatingConditionId: string;
  readonly components: {
    readonly envelopeBtuh: number;
    readonly glazingSolarBtuh: number;
    readonly glazingConductionBtuh: number;
    readonly peopleSensibleBtuh: number;
    readonly peopleLatentBtuh: number;
    readonly lightingBtuh: number;
    readonly equipmentBtuh: number;
    readonly ventilationSensibleBtuh: number;
    readonly ventilationLatentBtuh: number;
    readonly infiltrationBtuh: number;
  };
}

export interface DesignDayLoadsDetail {
  readonly siteLabel: string;
  readonly barometricPressurePa: number;
  readonly designConditionsEvaluated: readonly string[];
  readonly spaces: readonly DesignDaySpaceLoadRow[];
  readonly totals: {
    readonly coolingSensibleBtuh: number;
    readonly coolingLatentBtuh: number;
    readonly coolingTotalBtuh: number;
    readonly coolingTons: number;
    readonly heatingTotalBtuh: number;
    readonly supplyCfm: number;
    readonly oaCfm: number;
    readonly floorAreaFt2: number;
    readonly ft2PerTon: number | null;
  };
  readonly envelope: {
    readonly watertightCount: number;
    readonly spaceCount: number;
    readonly nonConvexSpaceIds: readonly ElementId[];
    readonly exteriorWallAreaFt2: number;
    readonly wwrPct: number;
  };
}

function defaultCoolingCondition(): SiteDesignCondition {
  return { id: "default-summer-db", label: "Default Summer 0.4% DB", season: "summer", basis: "cooling_dry_bulb", dryBulbC: 35.0, wetBulbC: 24.4, dailyRangeC: 11.1, month: 7, day: 21 };
}

function defaultHeatingCondition(): SiteDesignCondition {
  return { id: "default-winter-99.6", label: "Default Winter 99.6%", season: "winter", basis: "heating_dry_bulb", dryBulbC: -10.0, dailyRangeC: 0, month: 1, day: 21 };
}

function computeSpaceDesignLoads(
  model: ModelState,
  sp: SpaceAnalyticalBoundaries,
  coolingConds: readonly SiteDesignCondition[],
  heatingConds: readonly SiteDesignCondition[],
  latDeg: number,
  trueNorthDeg: number,
  pPa: number,
  indoorCoolC: number,
  indoorHeatC: number,
  indoorRh: number,
  supplyDeltaTC: number,
  infiltrationAch: number,
  oaM3PerS: number,
  occupants: number,
  lightingWPerM2: number,
  equipmentWPerM2: number,
): DesignDaySpaceLoadRow {
  const spaceEl = model.elements[sp.spaceId];
  const number = spaceEl?.kind === "space" ? spaceEl.number : "";
  const name = spaceEl?.kind === "space" ? spaceEl.name : sp.spaceId;
  const indoorState = psychrometricState({ dryBulbC: indoorCoolC, relativeHumidity: indoorRh, barometricPressurePa: pPa });
  const wIn = indoorState.humidityRatioKgPerKg;
  const rhoIn = indoorState.moistAirDensityKgPerM3;
  const volM3 = sp.volumeM3 ?? sp.floorAreaM2 * 3.0;
  const infM3PerS = (infiltrationAch * volM3) / 3600;

  let bestCool = {
    condId: coolingConds[0]?.id ?? "summer",
    sensibleW: 0,
    latentW: 0,
    totalW: -1,
    envW: 0,
    solarW: 0,
    glazCondW: 0,
    pplSensW: 0,
    pplLatW: 0,
    lgtW: 0,
    eqW: 0,
    ventSensW: 0,
    ventLatW: 0,
    infW: 0,
  };

  for (const cond of coolingConds) {
    const wOut = outdoorHumidityRatio(cond, pPa);
    const dr = cond.dailyRangeC ?? 10.0;
    const month = cond.month ?? 7;
    for (let hr = 10; hr <= 17; hr++) {
      const tOut = cond.dryBulbC - (DAILY_RANGE_FRACTION[hr] ?? 0) * dr;
      let envW = 0;
      let solarW = 0;
      let glazCondW = 0;
      for (const s of sp.surfaces) {
        if (s.adjacency.kind !== "outside" && s.adjacency.kind !== "ground") continue;
        const u = s.assemblyThermal?.uValueWPerM2K ?? s.uValue?.parsedNumericSi ?? DEFAULT_U_SI[s.category];
        const az = (s.azimuthDeg + trueNorthDeg + 360) % 360;
        const irr = s.adjacency.kind === "outside" ? solarOnSurfaceWPerM2(month, hr, latDeg, az, s.tiltDeg) : 0;
        const tSolAir = s.adjacency.kind === "outside" ? tOut + (0.7 * irr) / H_EXT : indoorCoolC - 2;
        const opaqueArea = Math.max(0, s.netAreaM2);
        envW += u * opaqueArea * (tSolAir - indoorCoolC);
        for (const sub of s.subSurfaces) {
          const isWin = sub.openingType === "window";
          const uSub = sub.uValue.parsedNumericSi ?? (isWin ? 2.27 : 2.2);
          glazCondW += uSub * sub.grossAreaM2 * (tOut - indoorCoolC);
          if (isWin) {
            const shgc = sub.shgc.parsedNumericSi ?? 0.38;
            solarW += irr * sub.grossAreaM2 * shgc;
          }
        }
      }
      const pplSensW = occupants * 73;
      const pplLatW = occupants * 59;
      const lgtW = sp.floorAreaM2 * lightingWPerM2;
      const eqW = sp.floorAreaM2 * equipmentWPerM2;
      const ventSensW = rhoIn * oaM3PerS * CP_AIR * (tOut - indoorCoolC);
      const ventLatW = Math.max(0, rhoIn * oaM3PerS * H_FG * (wOut - wIn));
      const infSensW = rhoIn * infM3PerS * CP_AIR * (tOut - indoorCoolC);
      const infLatW = Math.max(0, rhoIn * infM3PerS * H_FG * (wOut - wIn));
      const sensibleW = Math.max(0, envW + solarW + glazCondW + pplSensW + lgtW + eqW + ventSensW + infSensW);
      const latentW = Math.max(0, pplLatW + ventLatW + infLatW);
      const totalW = sensibleW + latentW;
      if (totalW > bestCool.totalW) {
        bestCool = { condId: cond.id, sensibleW, latentW, totalW, envW, solarW, glazCondW, pplSensW, pplLatW, lgtW, eqW, ventSensW, ventLatW, infW: infSensW + infLatW };
      }
    }
  }

  let bestHeat = { condId: heatingConds[0]?.id ?? "winter", heatingW: 0 };
  for (const cond of heatingConds) {
    const tOut = cond.dryBulbC;
    let lossW = 0;
    for (const s of sp.surfaces) {
      if (s.adjacency.kind !== "outside" && s.adjacency.kind !== "ground") continue;
      const u = s.assemblyThermal?.uValueWPerM2K ?? s.uValue?.parsedNumericSi ?? DEFAULT_U_SI[s.category];
      const tExt = s.adjacency.kind === "ground" ? Math.min(indoorHeatC - 5, 10) : tOut;
      lossW += u * Math.max(0, s.netAreaM2) * Math.max(0, indoorHeatC - tExt);
      for (const sub of s.subSurfaces) {
        const isWin = sub.openingType === "window";
        const uSub = sub.uValue.parsedNumericSi ?? (isWin ? 2.27 : 2.2);
        lossW += uSub * sub.grossAreaM2 * Math.max(0, indoorHeatC - tOut);
      }
    }
    lossW += rhoIn * (oaM3PerS + infM3PerS) * CP_AIR * Math.max(0, indoorHeatC - tOut);
    if (lossW > bestHeat.heatingW) bestHeat = { condId: cond.id, heatingW: lossW };
  }

  const supplyCoolM3s = bestCool.sensibleW / (rhoIn * CP_AIR * Math.max(3, supplyDeltaTC));
  const supplyHeatM3s = bestHeat.heatingW / (rhoIn * CP_AIR * 18.9);
  const supplyM3s = Math.max(oaM3PerS, supplyCoolM3s, supplyHeatM3s);
  const toBtuh = (w: number) => round2(convert(w, "W", "Btu/h"));

  return {
    spaceId: sp.spaceId,
    number,
    name,
    floorAreaFt2: round2(convert(sp.floorAreaM2, "m2", "ft2")),
    isConvex: sp.isConvex,
    coolingSensibleBtuh: toBtuh(bestCool.sensibleW),
    coolingLatentBtuh: toBtuh(bestCool.latentW),
    coolingTotalBtuh: toBtuh(bestCool.totalW),
    heatingTotalBtuh: toBtuh(bestHeat.heatingW),
    supplyCfm: round2(convert(supplyM3s, "m3/s", "cfm")),
    oaCfm: round2(convert(oaM3PerS, "m3/s", "cfm")),
    peakCoolingConditionId: bestCool.condId,
    peakHeatingConditionId: bestHeat.condId,
    components: {
      envelopeBtuh: toBtuh(bestCool.envW),
      glazingSolarBtuh: toBtuh(bestCool.solarW),
      glazingConductionBtuh: toBtuh(bestCool.glazCondW),
      peopleSensibleBtuh: toBtuh(bestCool.pplSensW),
      peopleLatentBtuh: toBtuh(bestCool.pplLatW),
      lightingBtuh: toBtuh(bestCool.lgtW),
      equipmentBtuh: toBtuh(bestCool.eqW),
      ventilationSensibleBtuh: toBtuh(bestCool.ventSensW),
      ventilationLatentBtuh: toBtuh(bestCool.ventLatW),
      infiltrationBtuh: toBtuh(bestCool.infW),
    },
  };
}

const input = z.object({
  space_ids: z.array(z.string()).optional().describe("Optional list of space IDs to evaluate (defaults to all conditioned spaces in the model)."),
  unit_id: z.string().optional().describe("Optional HVAC unit ID to scope loads to spaces in zones served by that unit."),
  indoor_cooling_f: z.number().optional().describe("Indoor cooling setpoint (°F). Defaults to 75 °F."),
  indoor_heating_f: z.number().optional().describe("Indoor heating setpoint (°F). Defaults to 70 °F."),
  indoor_rh_pct: z.number().min(10).max(90).optional().describe("Indoor design relative humidity (%). Defaults to 50%."),
  supply_delta_t_f: z.number().min(5).max(35).optional().describe("Cooling supply air ΔT (°F). Defaults to 20 °F."),
  infiltration_ach: z.number().min(0).max(5).optional().describe("Design infiltration rate (ACH). Defaults to 0.3 ACH."),
  include_unconditioned: z.boolean().optional().describe("Include spaces outside any thermal/ventilation zone (default false when zones exist)."),
});

export const thermalDesignDayLoadsCalc = defineCalc({
  id: "mech.thermal_design_day_loads",
  version: "1.0.0",
  domain: "mechanical",
  title: "Design-day HVAC heating & cooling loads (ASHRAE heat-balance reference)",
  summary:
    "Computes per-space and building peak cooling (sensible, latent, total Btu/h & tons), peak heating (Btu/h), and supply airflow (CFM) across all site design days (RTU DB, DOAS peak enthalpy, winter 99.6%) from #304 3D analytical space boundaries, site ISA barometric pressure, ASHRAE clear-sky solar, and 62.1 outdoor air.",
  codeFamily: null,
  needsModel: true,
  input,
  example: { indoor_cooling_f: 75, indoor_heating_f: 70 },
  run: (args, ctx) => {
    const model = ctx.model;
    if (!model) {
      return { values: [], steps: [], issues: [{ severity: "error", message: "Design-day loads calculation requires a model.", cite: [] }], detail: null };
    }
    const site = siteOf(model);
    const pPa = siteBarometricPressurePa(site);
    const latDeg = site.location?.latitudeDeg ?? 39.7392;
    const indoorCoolC = args.indoor_cooling_f !== undefined ? ((args.indoor_cooling_f - 32) * 5) / 9 : 23.9;
    const indoorHeatC = args.indoor_heating_f !== undefined ? ((args.indoor_heating_f - 32) * 5) / 9 : 21.1;
    const indoorRh = (args.indoor_rh_pct ?? 50) / 100;
    const supplyDeltaTC = ((args.supply_delta_t_f ?? 20) * 5) / 9;
    const infAch = args.infiltration_ach ?? 0.3;

    const allConds = site.designConditions ?? [];
    const coolingConds = allConds.filter((c) => c.season !== "winter");
    const heatingConds = allConds.filter((c) => c.season === "winter");
    const activeCool = coolingConds.length > 0 ? coolingConds : [defaultCoolingCondition()];
    const activeHeat = heatingConds.length > 0 ? heatingConds : [defaultHeatingCondition()];

    const boundaries = extractModelAnalyticalBoundaries(model);
    const ventReader = registeredVentilationReader();

    let allowedIds: Set<string> | null = null;
    if (args.space_ids && args.space_ids.length > 0) {
      allowedIds = new Set(args.space_ids);
    } else if (args.unit_id) {
      const served = zonesServedBy(model.elements, args.unit_id as ElementId);
      allowedIds = new Set(served.flatMap((z) => spacesOfZone(model.elements, z.id).map((s) => s.id)));
    } else if (!args.include_unconditioned) {
      const zonedSpaces = new Set<string>();
      for (const el of Object.values(model.elements)) {
        if (el.kind === "zone" && (el.purpose === "thermal" || el.purpose === "ventilation")) {
          for (const sp of spacesOfZone(model.elements, el.id)) zonedSpaces.add(sp.id);
        }
      }
      if (zonedSpaces.size > 0) allowedIds = zonedSpaces;
    }

    const rows: DesignDaySpaceLoadRow[] = [];
    for (const sp of boundaries.spaces) {
      if (allowedIds && !allowedIds.has(sp.spaceId)) continue;
      const spaceEl = model.elements[sp.spaceId];
      if (spaceEl?.kind !== "space") continue;
      const sv = ventReader?.space(model.elements, sp.spaceId);
      const gov = sv ? sv.standards[sv.governing.standard] : null;
      const oaCfm = gov?.voz !== null && gov?.voz !== undefined ? to(gov.voz, "cfm") : sp.floorAreaM2 * 0.65;
      const oaM3s = convert(Math.max(0, oaCfm), "cfm", "m3/s");
      const occ = Math.max(0, spaceEl.occupants ?? Math.round((sp.floorAreaM2 * 10.7639) / 200));
      rows.push(
        computeSpaceDesignLoads(
          model,
          sp,
          activeCool,
          activeHeat,
          latDeg,
          site.trueNorthDeg,
          pPa,
          indoorCoolC,
          indoorHeatC,
          indoorRh,
          supplyDeltaTC,
          infAch,
          oaM3s,
          occ,
          9.7,
          8.1,
        ),
      );
    }

    const totals = rows.reduce(
      (acc, r) => ({
        coolingSensibleBtuh: round2(acc.coolingSensibleBtuh + r.coolingSensibleBtuh),
        coolingLatentBtuh: round2(acc.coolingLatentBtuh + r.coolingLatentBtuh),
        coolingTotalBtuh: round2(acc.coolingTotalBtuh + r.coolingTotalBtuh),
        heatingTotalBtuh: round2(acc.heatingTotalBtuh + r.heatingTotalBtuh),
        supplyCfm: round2(acc.supplyCfm + r.supplyCfm),
        oaCfm: round2(acc.oaCfm + r.oaCfm),
        floorAreaFt2: round2(acc.floorAreaFt2 + r.floorAreaFt2),
      }),
      { coolingSensibleBtuh: 0, coolingLatentBtuh: 0, coolingTotalBtuh: 0, heatingTotalBtuh: 0, supplyCfm: 0, oaCfm: 0, floorAreaFt2: 0 },
    );
    const coolingTons = round2(totals.coolingTotalBtuh / 12000);
    const ft2PerTon = coolingTons > 0 ? round2(totals.floorAreaFt2 / coolingTons) : null;
    const nonConvexSpaceIds = boundaries.spaces.filter((s) => !s.isConvex).map((s) => s.spaceId);
    const watertightCount = boundaries.spaces.filter((s) => s.watertight).length;

    const detail: DesignDayLoadsDetail = {
      siteLabel: site.location?.label ?? "Default site",
      barometricPressurePa: Math.round(pPa),
      designConditionsEvaluated: [...activeCool, ...activeHeat].map((c) => c.id),
      spaces: rows,
      totals: { ...totals, coolingTons, ft2PerTon },
      envelope: {
        watertightCount,
        spaceCount: boundaries.spaces.length,
        nonConvexSpaceIds,
        exteriorWallAreaFt2: round2(convert(boundaries.totals.exteriorWallGrossAreaM2, "m2", "ft2")),
        wwrPct: round2((boundaries.totals.wwr ?? 0) * 100),
      },
    };

    const values: CalcValue[] = [
      { key: "cooling_total_btuh", label: "Peak cooling total", value: totals.coolingTotalBtuh, unit: "Btu/h", cite: [] },
      { key: "cooling_tons", label: "Peak cooling tonnage", value: coolingTons, unit: "ton_r", cite: [] },
      { key: "cooling_sensible_btuh", label: "Peak cooling sensible", value: totals.coolingSensibleBtuh, unit: "Btu/h", cite: [] },
      { key: "cooling_latent_btuh", label: "Peak cooling latent", value: totals.coolingLatentBtuh, unit: "Btu/h", cite: [] },
      { key: "heating_total_btuh", label: "Peak heating total", value: totals.heatingTotalBtuh, unit: "Btu/h", cite: [] },
      { key: "supply_cfm", label: "Total design supply airflow", value: totals.supplyCfm, unit: "cfm", cite: [] },
      { key: "ft2_per_ton", label: "Cooling intensity", value: ft2PerTon, unit: null, cite: [] },
      { key: "space_count", label: "Spaces evaluated", value: rows.length, unit: null, cite: [] },
    ];

    const steps: CalcStep[] = rows.map((r) => ({
      label: `${r.number ? `${r.number} ` : ""}${r.name}`,
      detail: `Cool ${Math.round(r.coolingTotalBtuh)} Btu/h (${Math.round(r.coolingSensibleBtuh)} S + ${Math.round(r.coolingLatentBtuh)} L), Heat ${Math.round(r.heatingTotalBtuh)} Btu/h, Supply ${Math.round(r.supplyCfm)} cfm [${r.peakCoolingConditionId}]`,
      cite: [],
    }));

    const issues: CalcIssue[] = [];
    if (allConds.length === 0) {
      issues.push({ severity: "warning", message: "No site design conditions authored; evaluated with default ASHRAE summer/winter design day.", cite: [] });
    }
    if (nonConvexSpaceIds.length > 0) {
      issues.push({ severity: "warning", message: `${nonConvexSpaceIds.length} non-convex space(s) (${nonConvexSpaceIds.join(", ")}) — check solar interior distribution before full EnergyPlus run.`, cite: [] });
    }
    if (rows.length === 0) {
      issues.push({ severity: "error", message: "No spaces matched the design-day load scope.", cite: [] });
    }

    return { values, steps, issues, detail };
  },
});

export const THERMAL_DESIGN_DAY_CALCS = [thermalDesignDayLoadsCalc] as const;
