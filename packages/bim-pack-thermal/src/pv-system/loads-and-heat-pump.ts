// SPDX-License-Identifier: Apache-2.0

import type { ModelState } from "@permitzip/bim-kernel";
import { compareScenarios } from "../epjson/annual-and-scenarios";
import { readEsoSeries } from "../solver/eso-series";
import type {
  EnergyPlusHourlyInput,
  HeatPumpConfig,
  HeatPumpMode,
  HeatPumpSummary,
  HourlyWeatherPoint,
  HourlyWeatherSeries,
} from "./types";

/**
 * Shared hourly building electricity demand, thermal loads (heating, cooling, DHW),
 * EnergyPlus hourly output ingestion, and outdoor-temperature-dependent heat pump
 * electric coupling.
 */

const J_TO_KWH = 1 / 3_600_000;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function roundN(v: number, digits = 3): number {
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

// Normalized 24-hour commercial/mixed-use base electric load shape (hours 1..24)
const BASE_ELEC_WEEKDAY_SHAPE = [
  0.34, 0.32, 0.31, 0.31, 0.33, 0.40,
  0.58, 0.80, 0.96, 1.00, 1.00, 0.98,
  0.95, 0.98, 1.00, 0.98, 0.92, 0.78,
  0.62, 0.52, 0.46, 0.42, 0.38, 0.35,
] as const;

const BASE_ELEC_WEEKEND_SHAPE = [
  0.32, 0.31, 0.30, 0.30, 0.31, 0.33,
  0.36, 0.42, 0.48, 0.52, 0.54, 0.54,
  0.52, 0.52, 0.52, 0.50, 0.48, 0.45,
  0.42, 0.40, 0.38, 0.36, 0.34, 0.33,
] as const;

// Normalized 24-hour DHW thermal draw profile (morning + evening peaks)
const DHW_HOURLY_SHAPE = [
  0.20, 0.15, 0.15, 0.15, 0.25, 0.55,
  1.15, 1.65, 1.40, 1.05, 0.90, 0.95,
  1.00, 0.85, 0.75, 0.80, 1.05, 1.45,
  1.60, 1.35, 1.05, 0.75, 0.45, 0.30,
] as const;

export interface BuildingHourlyLoads {
  readonly source: "energyplus_eso" | "energyplus_csv" | "custom_hourly" | "model_analytical";
  readonly baseElectricKw: Float64Array;
  readonly heatingThermalKw: Float64Array;
  readonly coolingThermalKw: Float64Array;
  readonly dhwThermalKw: Float64Array;
  readonly warnings: readonly string[];
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line.charAt(i);
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQ = !inQ;
      }
    } else if (ch === "," && !inQ) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function unitScaleToKw(header: string): number {
  const u = header.toLowerCase();
  if (u.includes("[j]") || u.includes("joule")) return J_TO_KWH;
  if (u.includes("[gj]")) return 277.77777777777777;
  if (u.includes("[mj]")) return 1 / 3.6;
  if (u.includes("[w]")) return 0.001;
  return 1; // kW or kWh per 1-hour interval
}

function parseEnergyPlusHourlyCsv(csv: string, expectedHours: number): BuildingHourlyLoads {
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error("EnergyPlus hourly meter CSV has no data rows.");
  }
  const headers = splitCsvLine(lines[0] ?? "");
  const findCol = (re: RegExp): number => headers.findIndex((h) => re.test(h));

  const elecCol = findCol(/^(?:electricity:facility|interiorlights:electricity|interiorequipment:electricity|base[ _-]?electric)/i);
  const heatCol = findCol(/^(?:heating:energytransfer|districtheating:facility|heating:gas|heating:naturalgas|heating:electricity|heating[ _-]?thermal)/i);
  const coolCol = findCol(/^(?:cooling:energytransfer|districtcooling:facility|cooling:electricity|cooling[ _-]?thermal)/i);
  const dhwCol = findCol(/^(?:watersystems:|dhw[ _-]?thermal)/i);

  if (elecCol < 0 && heatCol < 0 && coolCol < 0) {
    throw new Error("EnergyPlus hourly CSV must contain at least one electricity, heating, or cooling column.");
  }

  const baseElectricKw = new Float64Array(expectedHours);
  const heatingThermalKw = new Float64Array(expectedHours);
  const coolingThermalKw = new Float64Array(expectedHours);
  const dhwThermalKw = new Float64Array(expectedHours);

  const eScale = elecCol >= 0 ? unitScaleToKw(headers[elecCol] ?? "") : 1;
  const hScale = heatCol >= 0 ? unitScaleToKw(headers[heatCol] ?? "") : 1;
  const cScale = coolCol >= 0 ? unitScaleToKw(headers[coolCol] ?? "") : 1;
  const dScale = dhwCol >= 0 ? unitScaleToKw(headers[dhwCol] ?? "") : 1;

  // Use the last `expectedHours` rows (skips EnergyPlus sizing design-day rows at the top of CSV)
  const dataLines = lines.slice(1);
  const start = Math.max(0, dataLines.length - expectedHours);
  const count = Math.min(expectedHours, dataLines.length);

  for (let i = 0; i < count; i += 1) {
    const cells = splitCsvLine(dataLines[start + i] ?? "");
    const readVal = (col: number, scale: number): number => {
      if (col < 0) return 0;
      const n = Number(cells[col] ?? 0);
      return Number.isFinite(n) && n > 0 ? n * scale : 0;
    };
    baseElectricKw[i] = readVal(elecCol, eScale);
    heatingThermalKw[i] = readVal(heatCol, hScale);
    coolingThermalKw[i] = readVal(coolCol, cScale);
    dhwThermalKw[i] = readVal(dhwCol, dScale);
  }

  const warnings: string[] = [];
  if (dataLines.length < expectedHours) {
    warnings.push(`EnergyPlus CSV provided ${dataLines.length} rows for a ${expectedHours}-hour timeline; remaining hours default to 0.`);
  }
  return {
    source: "energyplus_csv",
    baseElectricKw,
    heatingThermalKw,
    coolingThermalKw,
    dhwThermalKw,
    warnings,
  };
}

function parseEnergyPlusHourlyEso(esoText: string, expectedHours: number): BuildingHourlyLoads {
  const parsed = readEsoSeries(esoText);
  if ("problem" in parsed) {
    throw new Error(`Unable to read EnergyPlus ESO series: ${parsed.problem}`);
  }
  const baseElectricKw = new Float64Array(expectedHours);
  const heatingThermalKw = new Float64Array(expectedHours);
  const coolingThermalKw = new Float64Array(expectedHours);
  const dhwThermalKw = new Float64Array(expectedHours);

  const tryRead = (keys: readonly [string, string, number][]): Float64Array | null => {
    for (const [obj, variable, scale] of keys) {
      const got = parsed.get(obj, variable);
      if ("values" in got) {
        const out = new Float64Array(expectedHours);
        const start = Math.max(0, got.values.length - expectedHours);
        const count = Math.min(expectedHours, got.values.length);
        for (let i = 0; i < count; i += 1) {
          out[i] = Math.max(0, (got.values[start + i] ?? 0) * scale);
        }
        return out;
      }
    }
    return null;
  };

  const elec = tryRead([
    ["Whole Building", "Facility Total Building Electricity Demand Rate", 0.001],
    ["Whole Building", "Facility Total Electric Demand Power", 0.001],
    ["", "Electricity:Facility", J_TO_KWH],
  ]);
  const heat = tryRead([
    ["Whole Building", "Facility Total Heating Rate", 0.001],
    ["", "Heating:EnergyTransfer", J_TO_KWH],
    ["", "DistrictHeating:Facility", J_TO_KWH],
  ]);
  const cool = tryRead([
    ["Whole Building", "Facility Total Cooling Rate", 0.001],
    ["", "Cooling:EnergyTransfer", J_TO_KWH],
    ["", "DistrictCooling:Facility", J_TO_KWH],
  ]);

  if (!elec && !heat && !cool) {
    throw new Error("EnergyPlus ESO output did not contain facility electric, heating, or cooling variables.");
  }

  if (elec) baseElectricKw.set(elec);
  if (heat) heatingThermalKw.set(heat);
  if (cool) coolingThermalKw.set(cool);

  return {
    source: "energyplus_eso",
    baseElectricKw,
    heatingThermalKw,
    coolingThermalKw,
    dhwThermalKw,
    warnings: [],
  };
}

function toFixedLength(src: readonly number[] | undefined, len: number): Float64Array {
  const out = new Float64Array(len);
  if (!src) return out;
  const n = Math.min(len, src.length);
  for (let i = 0; i < n; i += 1) {
    const v = src[i] ?? 0;
    out[i] = Number.isFinite(v) && v > 0 ? v : 0;
  }
  return out;
}

/**
 * Resolves hourly building electricity and thermal demand timelines from EnergyPlus
 * outputs, explicit benchmark arrays, or the BIM model's analytical thermal/electrical basis.
 */
export function resolveBuildingHourlyLoads(
  model: ModelState | null,
  weather: HourlyWeatherSeries,
  energyPlus?: EnergyPlusHourlyInput,
): BuildingHourlyLoads {
  const n = weather.points.length;

  if (energyPlus) {
    if (
      energyPlus.electricLoadKw ||
      energyPlus.heatingThermalKw ||
      energyPlus.coolingThermalKw ||
      energyPlus.dhwThermalKw
    ) {
      return {
        source: "custom_hourly",
        baseElectricKw: toFixedLength(energyPlus.electricLoadKw, n),
        heatingThermalKw: toFixedLength(energyPlus.heatingThermalKw, n),
        coolingThermalKw: toFixedLength(energyPlus.coolingThermalKw, n),
        dhwThermalKw: toFixedLength(energyPlus.dhwThermalKw, n),
        warnings: [],
      };
    }
    if (energyPlus.meterCsv) {
      return parseEnergyPlusHourlyCsv(energyPlus.meterCsv, n);
    }
    if (energyPlus.esoText) {
      return parseEnergyPlusHourlyEso(energyPlus.esoText, n);
    }
  }

  if (!model) {
    throw new Error("Provide a BIM model or explicit hourly electricLoadKw/thermal arrays.");
  }

  // Reuse `compareScenarios` baseline so annual end-uses match `thermal.energyPerformance`!
  const comparison = compareScenarios(model, []);
  const baseline = comparison.baseline;
  const warnings: string[] = [...comparison.warnings];

  const baseElectricKw = new Float64Array(n);
  const heatingThermalKw = new Float64Array(n);
  const coolingThermalKw = new Float64Array(n);
  const dhwThermalKw = new Float64Array(n);

  if (baseline.conditionedAreaM2 <= 0) {
    warnings.push("No conditioned spaces found in the model; building hourly loads default to 0 kW.");
    return {
      source: "model_analytical",
      baseElectricKw,
      heatingThermalKw,
      coolingThermalKw,
      dhwThermalKw,
      warnings,
    };
  }

  const endUses = baseline.annualEnergy.endUses;
  // Non-heating/non-cooling baseline electricity (lighting + equipment + fans + pumps)
  const annualBaseElecKwh = Math.max(
    0,
    endUses.lightingKwh + endUses.equipmentKwh + endUses.fansKwh + endUses.pumpsKwh + endUses.otherKwh,
  );
  // Convert baseline fuel/electric HVAC end-uses back to thermal loads so heat pump COP applies cleanly
  const annualHeatingThermalKwh = Math.max(0, endUses.heatingKwh * 0.85);
  const annualCoolingThermalKwh = Math.max(0, endUses.coolingKwh * 3.4);
  const annualDhwThermalKwh = Math.max(0, endUses.waterSystemsKwh * 0.82);

  // Build hourly shape weights from weather + calendar weekday/weekend
  const baseWeights = new Float64Array(n);
  const heatWeights = new Float64Array(n);
  const coolWeights = new Float64Array(n);
  const dhwWeights = new Float64Array(n);

  let baseSum = 0;
  let heatSum = 0;
  let coolSum = 0;
  let dhwSum = 0;

  for (let t = 0; t < n; t += 1) {
    const pt = weather.points[t] as HourlyWeatherPoint;
    const hIdx = (pt.hour - 1) % 24;
    // Jan 1 = Sunday (dayOfYear 1 => 0=Sun, 6=Sat) matching EPW starter DATA PERIODS
    const dow = (pt.dayOfYear - 1) % 7;
    const isWeekend = dow === 0 || dow === 6;

    const bw = isWeekend ? (BASE_ELEC_WEEKEND_SHAPE[hIdx] ?? 0.4) : (BASE_ELEC_WEEKDAY_SHAPE[hIdx] ?? 0.6);
    baseWeights[t] = bw;
    baseSum += bw;

    // Heating demand tracks indoor-outdoor delta below 16.5 °C balance point
    const hddHour = Math.max(0, 16.5 - pt.dryBulbC);
    const occHeatMod = isWeekend ? 0.8 : (hIdx >= 6 && hIdx <= 19 ? 1.05 : 0.85);
    const hw = hddHour * occHeatMod;
    heatWeights[t] = hw;
    heatSum += hw;

    // Cooling demand tracks outdoor temp above 19.5 °C + solar gain contribution
    const cddHour = Math.max(0, pt.dryBulbC - 19.5) + Math.max(0, pt.ghiWPerM2 - 150) * 0.004;
    const occCoolMod = isWeekend ? 0.55 : (hIdx >= 7 && hIdx <= 18 ? 1.15 : 0.55);
    const cw = cddHour * occCoolMod;
    coolWeights[t] = cw;
    coolSum += cw;

    const dw = DHW_HOURLY_SHAPE[hIdx] ?? 1;
    dhwWeights[t] = dw;
    dhwSum += dw;
  }

  const timeScale = n / 8760;
  for (let t = 0; t < n; t += 1) {
    if (baseSum > 0) baseElectricKw[t] = (annualBaseElecKwh * timeScale * (baseWeights[t] ?? 0)) / baseSum;
    if (heatSum > 0) heatingThermalKw[t] = (annualHeatingThermalKwh * timeScale * (heatWeights[t] ?? 0)) / heatSum;
    if (coolSum > 0) coolingThermalKw[t] = (annualCoolingThermalKwh * timeScale * (coolWeights[t] ?? 0)) / coolSum;
    if (dhwSum > 0) dhwThermalKw[t] = (annualDhwThermalKwh * timeScale * (dhwWeights[t] ?? 0)) / dhwSum;
  }

  return {
    source: "model_analytical",
    baseElectricKw,
    heatingThermalKw,
    coolingThermalKw,
    dhwThermalKw,
    warnings,
  };
}

export interface HeatPumpCouplingResult {
  readonly summary: HeatPumpSummary;
  readonly heatPumpElecKw: Float64Array;
  readonly backupElecKw: Float64Array;
  readonly coolingElecKw: Float64Array;
  readonly totalHvacElecKw: Float64Array;
  readonly fuelInputKw: Float64Array;
}

/**
 * Couples hourly thermal loads (heating, cooling, optional DHW) to hourly electric
 * and/or fuel demand via an outdoor-temperature-dependent heat pump COP & capacity curve.
 */
export function coupleHeatPumpLoads(
  weather: HourlyWeatherSeries,
  loads: BuildingHourlyLoads,
  config: HeatPumpConfig = {},
): HeatPumpCouplingResult {
  const n = weather.points.length;
  const enabled = config.enabled !== false;
  const mode: HeatPumpMode = config.mode ?? "heating_and_cooling";

  const ratedHeatingCop = clamp(config.ratedHeatingCop ?? 3.5, 1.2, 7.0);
  const ratedHeatingTempC = config.ratedHeatingTempC ?? 7;
  const ratedCoolingCop = clamp(config.ratedCoolingCop ?? 3.8, 1.5, 8.0);
  const ratedCoolingTempC = config.ratedCoolingTempC ?? 35;
  const dhwCop = clamp(config.dhwCop ?? 2.8, 1.2, 6.0);
  const minOperatingTempC = config.minOperatingTempC ?? -15;
  const heatingCopSlope = config.heatingCopSlopePerC ?? 0.025;
  const coolingCopSlope = config.coolingCopSlopePerC ?? -0.02;
  const heatingCapSlope = config.heatingCapacitySlopePerC ?? 0.02;
  const minCop = clamp(config.minCop ?? 1.2, 1.0, ratedHeatingCop);
  const maxCop = clamp(config.maxCop ?? 6.0, Math.max(ratedHeatingCop, ratedCoolingCop), 10.0);
  const backupType = config.backupType ?? "electric_resistance";
  const backupEfficiency = clamp(
    config.backupEfficiency ?? (backupType === "electric_resistance" ? 1.0 : 0.85),
    0.5,
    1.0,
  );
  const baselineHeatEff = clamp(config.baselineHeatingEfficiency ?? 0.85, 0.5, 1.0);
  const baselineCoolCop = clamp(config.baselineCoolingCop ?? 3.2, 1.2, 8.0);
  const baselineDhwEff = clamp(config.baselineDhwEfficiency ?? 0.82, 0.5, 1.0);

  let peakHeatLoad = 0;
  let peakCoolLoad = 0;
  for (let t = 0; t < n; t += 1) {
    const h = loads.heatingThermalKw[t] ?? 0;
    const c = loads.coolingThermalKw[t] ?? 0;
    if (h > peakHeatLoad) peakHeatLoad = h;
    if (c > peakCoolLoad) peakCoolLoad = c;
  }

  const ratedHeatingCapacityKw =
    config.ratedHeatingCapacityKw !== undefined
      ? Math.max(0, config.ratedHeatingCapacityKw)
      : roundN(peakHeatLoad * 1.1, 3);
  const ratedCoolingCapacityKw =
    config.ratedCoolingCapacityKw !== undefined
      ? Math.max(0, config.ratedCoolingCapacityKw)
      : roundN(peakCoolLoad * 1.1, 3);

  const heatPumpElecKw = new Float64Array(n);
  const backupElecKw = new Float64Array(n);
  const coolingElecKw = new Float64Array(n);
  const totalHvacElecKw = new Float64Array(n);
  const fuelInputKw = new Float64Array(n);

  let heatingThermalServedKwh = 0;
  let backupHeatingThermalKwh = 0;
  let coolingThermalServedKwh = 0;
  let dhwThermalServedKwh = 0;
  let heatPumpHeatingElecKwh = 0;
  let backupHeatingElecKwh = 0;
  let heatPumpCoolingElecKwh = 0;
  let heatPumpDhwElecKwh = 0;
  let fuelInputKwh = 0;
  let hoursBelowCutoff = 0;

  for (let t = 0; t < n; t += 1) {
    const pt = weather.points[t] as HourlyWeatherPoint;
    const tOut = pt.dryBulbC;
    const qHeat = loads.heatingThermalKw[t] ?? 0;
    const qCool = loads.coolingThermalKw[t] ?? 0;
    const qDhw = loads.dhwThermalKw[t] ?? 0;

    let hpElec = 0;
    let bkpElec = 0;
    let coolElec = 0;
    let fuel = 0;

    if (!enabled) {
      // Baseline: fuel heating & DHW + conventional electric cooling
      if (qHeat > 0) {
        fuel += qHeat / baselineHeatEff;
      }
      if (qCool > 0) {
        coolElec += qCool / baselineCoolCop;
        coolingThermalServedKwh += qCool;
        heatPumpCoolingElecKwh += coolElec;
      }
      if (qDhw > 0) {
        fuel += qDhw / baselineDhwEff;
      }
    } else {
      // Heat pump space heating
      if (qHeat > 0) {
        if (tOut < minOperatingTempC || ratedHeatingCapacityKw <= 0) {
          hoursBelowCutoff += 1;
          backupHeatingThermalKwh += qHeat;
          if (backupType === "electric_resistance") {
            bkpElec += qHeat / backupEfficiency;
            backupHeatingElecKwh += bkpElec;
          } else {
            fuel += qHeat / backupEfficiency;
          }
        } else {
          const copHeat = clamp(
            ratedHeatingCop * (1 + heatingCopSlope * (tOut - ratedHeatingTempC)),
            minCop,
            maxCop,
          );
          const capFactor = clamp(1 + heatingCapSlope * (tOut - ratedHeatingTempC), 0.35, 1.15);
          const availCap = ratedHeatingCapacityKw * capFactor;
          const qHp = Math.min(qHeat, availCap);
          const qBackup = Math.max(0, qHeat - qHp);

          const eHp = qHp / copHeat;
          hpElec += eHp;
          heatingThermalServedKwh += qHp;
          heatPumpHeatingElecKwh += eHp;

          if (qBackup > 0) {
            backupHeatingThermalKwh += qBackup;
            if (backupType === "electric_resistance") {
              const eBkp = qBackup / backupEfficiency;
              bkpElec += eBkp;
              backupHeatingElecKwh += eBkp;
            } else {
              fuel += qBackup / backupEfficiency;
            }
          }
        }
      }

      // Space cooling
      if (qCool > 0) {
        if (mode === "heating_and_cooling" || mode === "heating_cooling_dhw") {
          const copCool = clamp(
            ratedCoolingCop * (1 + coolingCopSlope * (tOut - ratedCoolingTempC)),
            minCop,
            maxCop,
          );
          const eCool = qCool / copCool;
          coolElec += eCool;
          coolingThermalServedKwh += qCool;
          heatPumpCoolingElecKwh += eCool;
        } else {
          const eCool = qCool / baselineCoolCop;
          coolElec += eCool;
          coolingThermalServedKwh += qCool;
          heatPumpCoolingElecKwh += eCool;
        }
      }

      // Domestic hot water
      if (qDhw > 0) {
        if (mode === "heating_cooling_dhw") {
          const copDhw = clamp(dhwCop * (1 + 0.015 * (tOut - ratedHeatingTempC)), minCop, maxCop);
          const eDhw = qDhw / copDhw;
          hpElec += eDhw;
          dhwThermalServedKwh += qDhw;
          heatPumpDhwElecKwh += eDhw;
        } else {
          fuel += qDhw / baselineDhwEff;
        }
      }
    }

    heatPumpElecKw[t] = hpElec;
    backupElecKw[t] = bkpElec;
    coolingElecKw[t] = coolElec;
    totalHvacElecKw[t] = hpElec + bkpElec + coolElec;
    fuelInputKw[t] = fuel;
    fuelInputKwh += fuel;
  }

  const totalHeatingThermal = heatingThermalServedKwh + backupHeatingThermalKwh;
  const totalHeatingElec = heatPumpHeatingElecKwh + backupHeatingElecKwh;
  const totalHeatPumpElecKwh =
    heatPumpHeatingElecKwh + backupHeatingElecKwh + heatPumpCoolingElecKwh + heatPumpDhwElecKwh;

  return {
    summary: {
      enabled,
      mode,
      ratedHeatingCapacityKw: enabled ? roundN(ratedHeatingCapacityKw, 3) : 0,
      ratedCoolingCapacityKw: enabled ? roundN(ratedCoolingCapacityKw, 3) : 0,
      heatingThermalServedKwh: roundN(heatingThermalServedKwh, 3),
      backupHeatingThermalKwh: roundN(backupHeatingThermalKwh, 3),
      coolingThermalServedKwh: roundN(coolingThermalServedKwh, 3),
      dhwThermalServedKwh: roundN(dhwThermalServedKwh, 3),
      heatPumpHeatingElecKwh: roundN(heatPumpHeatingElecKwh, 3),
      backupHeatingElecKwh: roundN(backupHeatingElecKwh, 3),
      heatPumpCoolingElecKwh: roundN(heatPumpCoolingElecKwh, 3),
      heatPumpDhwElecKwh: roundN(heatPumpDhwElecKwh, 3),
      totalHeatPumpElecKwh: roundN(totalHeatPumpElecKwh, 3),
      fuelInputKwh: roundN(fuelInputKwh, 3),
      seasonalHeatingCop:
        enabled && totalHeatingElec > 0 ? roundN(totalHeatingThermal / totalHeatingElec, 3) : null,
      seasonalCoolingCop:
        heatPumpCoolingElecKwh > 0 ? roundN(coolingThermalServedKwh / heatPumpCoolingElecKwh, 3) : null,
      hoursBelowCutoff,
    },
    heatPumpElecKw,
    backupElecKw,
    coolingElecKw,
    totalHvacElecKw,
    fuelInputKw,
  };
}
