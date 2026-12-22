// SPDX-License-Identifier: Apache-2.0

/**
 * Mechanical-system limits for the energy code a check selects.
 *
 * IECC 2021 Commercial Provisions, Section C403. Numbers only: the wording
 * here is ours. They were read on 2026-12-22 from the 2021 IECC chapter 4
 * published without amendments at up.codes (Department of Defense adoption),
 * compared with the Wisconsin and Denver publications of the same edition,
 * and the efficiency rows for units of 65,000 Btu/h and larger compared with
 * 10 CFR 431.97 Table 1.
 *
 * A licensed reviewer confirms each value against the edition the authority
 * having jurisdiction adopted, with its local amendments. Efficiency rows are
 * the ones for equipment made on or after January 1, 2023.
 *
 * Every limit keeps the comparison the code prints (≥, >, ≤), because a unit
 * exactly at the number is on one side of it.
 */

export type MechanicalCodeBasis = "iecc_2021";
export const MECHANICAL_CODE_BASES: readonly MechanicalCodeBasis[] = ["iecc_2021"];

export const IECC_CLIMATE_ZONES = ["0A", "0B", "1A", "1B", "2A", "2B", "3A", "3B", "3C", "4A", "4B", "4C", "5A", "5B", "5C", "6A", "6B", "7", "8"] as const;
export type IeccClimateZone = (typeof IECC_CLIMATE_ZONES)[number];

/** A climate zone as the C403 tables name it, or null. Zones 7 and 8 have no moisture letter there. */
export function ieccClimateZone(zone: string): IeccClimateZone | null {
  const z = zone.trim().toUpperCase().replace(/^([78])[ABC]$/, "$1");
  return (IECC_CLIMATE_ZONES as readonly string[]).includes(z) ? (z as IeccClimateZone) : null;
}

const oneOf = (...zones: IeccClimateZone[]): ReadonlySet<IeccClimateZone> => new Set(zones);

// ---------------------------------------------------------------- C403.5 economizers

export const IECC_2021_ECONOMIZER = {
  /** C403.5 item 2: one fan system outside Group R, at or above (Btu/h). */
  fanSystemBtuh: 54_000,
  /** C403.5 item 3: one fan system in Group R, at or above (Btu/h). */
  groupRFanSystemBtuh: 270_000,
  /** The building's fan cooling left without economizers: the greater of this share of the total, or the capacity below. */
  buildingShare: 0.2,
  buildingBtuh: 300_000,
  groupRBuildingBtuh: 1_500_000,
  /** Exception 1: no economizer for fan systems without chilled water. */
  exemptZones: oneOf("0A", "0B", "1A", "1B"),
} as const;

/** Exception 5, Table C403.5(2): how far above the minimum efficiency a unit must be to leave the economizer out. Undefined where the table has no row. */
export function economizerEfficiencyException(zone: IeccClimateZone): number | undefined {
  if (zone === "2A" || zone === "2B") return 0.1;
  if (zone === "3A" || zone === "3B") return 0.15;
  if (zone === "4A" || zone === "4B") return 0.2;
  return undefined;
}

export const HIGH_LIMIT_TYPES = ["fixed_dry_bulb", "differential_dry_bulb", "fixed_enthalpy_fixed_dry_bulb", "differential_enthalpy_fixed_dry_bulb"] as const;
export type HighLimitType = (typeof HIGH_LIMIT_TYPES)[number];

const NO_DIFFERENTIAL_DRY_BULB = oneOf("0A", "1A", "2A", "3A", "4A");
export const IECC_2021_HIGH_LIMIT_ENTHALPY_BTU_LB = 28;

/** Table C403.5.3.3: the highest shutoff dry bulb for a high-limit type in a zone. `dryBulbF` is null for a differential dry-bulb control, which has no fixed setting. */
export function highLimitShutoff(zone: IeccClimateZone, type: HighLimitType): { readonly allowed: false } | { readonly allowed: true; readonly dryBulbF: number | null; readonly enthalpyBtuLb?: number } {
  switch (type) {
    case "fixed_dry_bulb":
      return { allowed: true, dryBulbF: NO_DIFFERENTIAL_DRY_BULB.has(zone) ? 65 : zone === "5A" || zone === "6A" ? 70 : 75 };
    case "differential_dry_bulb":
      return NO_DIFFERENTIAL_DRY_BULB.has(zone) ? { allowed: false } : { allowed: true, dryBulbF: null };
    case "fixed_enthalpy_fixed_dry_bulb":
      return { allowed: true, dryBulbF: 75, enthalpyBtuLb: IECC_2021_HIGH_LIMIT_ENTHALPY_BTU_LB };
    case "differential_enthalpy_fixed_dry_bulb":
      return { allowed: true, dryBulbF: 75 };
  }
}

// ---------------------------------------------------------------- C403.7 ventilation and exhaust

export const IECC_2021_DCV = {
  /** A served space larger than this (ft²)… */
  spaceAreaFt2: 500,
  /** …with at least this many people per 1,000 ft². */
  peoplePer1000Ft2: 15,
  /** Design outdoor airflow above this brings a dense space in without an economizer or modulating damper (cfm). */
  outdoorAirCfm: 3_000,
  /** Exception 3: a multiple-zone system below this outdoor airflow (cfm). */
  multiZoneExemptBelowCfm: 750,
} as const;

/** C403.7.4.2: the least enthalpy recovery ratio, percent. */
export const IECC_2021_ENERGY_RECOVERY_RATIO_PCT = 50;
/** Hours a year at which Table C403.7.4.2(2) takes over from (1). */
export const IECC_2021_ENERGY_RECOVERY_HOURS = 8_000;

/** A supply airflow limit as printed: `>= n` or `> n` (cfm). Null: not required in that column. */
export interface AirflowLimit { readonly cfm: number; readonly inclusive: boolean }
type RecoveryRow = readonly (AirflowLimit | null)[];
const at = (cfm: number): AirflowLimit => ({ cfm, inclusive: true });
const over = (cfm: number): AirflowLimit => ({ cfm, inclusive: false });
const NR = null;
const NEVER: RecoveryRow = [NR, NR, NR, NR, NR, NR, NR, NR];

interface RecoveryGroup { readonly zones: ReadonlySet<IeccClimateZone>; readonly row: RecoveryRow }

/** The table's columns start at these percents of outdoor air at full design airflow. Below 10% neither table applies. */
export const ENERGY_RECOVERY_COLUMNS_PCT = [10, 20, 30, 40, 50, 60, 70, 80] as const;

// Table C403.7.4.2(1): ventilation systems that run less than 8,000 hours a year.
const RECOVERY_UNDER_8000: readonly RecoveryGroup[] = [
  { zones: oneOf("3B", "3C", "4B", "4C", "5B"), row: NEVER },
  { zones: oneOf("0B", "1B", "2B", "5C"), row: [NR, NR, NR, NR, at(26_000), at(12_000), at(5_000), at(4_000)] },
  // The second cell is printed "26,5000" in both publications compared; read as 26,500.
  { zones: oneOf("6B"), row: [at(28_000), at(26_500), at(11_000), at(5_500), at(4_500), at(3_500), at(2_500), at(1_500)] },
  { zones: oneOf("0A", "1A", "2A", "3A", "4A", "5A", "6A"), row: [at(26_000), at(16_000), at(5_500), at(4_500), at(3_500), at(2_000), at(1_000), over(120)] },
  { zones: oneOf("7", "8"), row: [at(4_500), at(4_000), at(2_500), at(1_000), over(140), over(120), over(100), over(80)] },
];
// Table C403.7.4.2(2): 8,000 hours a year or more.
const RECOVERY_8000_UP: readonly RecoveryGroup[] = [
  { zones: oneOf("3C"), row: NEVER },
  { zones: oneOf("0B", "1B", "2B", "3B", "4C", "5C"), row: [NR, at(19_500), at(9_000), at(5_000), at(4_000), at(3_000), at(1_500), at(120)] },
  { zones: oneOf("0A", "1A", "2A", "3A", "4B", "5B"), row: [at(2_500), at(2_000), at(1_000), at(500), at(140), at(120), at(100), at(80)] },
  { zones: oneOf("4A", "5A", "6A", "6B", "7", "8"), row: [at(200), at(130), at(100), at(80), at(70), at(60), at(50), at(40)] },
];

export type VentilationHours = "under_8000" | "8000_or_more";

/** The supply airflow at which energy recovery is required, or null when the zone and outdoor-air share don't require it at any airflow. */
export function energyRecoveryLimit(zone: IeccClimateZone, outdoorAirPct: number, hours: VentilationHours): AirflowLimit | null {
  let column = -1;
  ENERGY_RECOVERY_COLUMNS_PCT.forEach((lo, i) => { if (outdoorAirPct >= lo) column = i; });
  if (column < 0) return null;
  const group = (hours === "under_8000" ? RECOVERY_UNDER_8000 : RECOVERY_8000_UP).find((g) => g.zones.has(zone));
  return group?.row[column] ?? null;
}
/** The one cell whose print is a misprint in the publications compared. */
export const energyRecoveryCellMisprinted = (zone: IeccClimateZone, outdoorAirPct: number, hours: VentilationHours): boolean => zone === "6B" && hours === "under_8000" && outdoorAirPct >= 20 && outdoorAirPct < 30;

/** C403.7.7 shutoff dampers: air leakage at 1.0 in. w.g. (cfm per ft² of damper). */
export const IECC_2021_DAMPERS = {
  motorizedCfmFt2: 4,
  gravityCfmFt2: 20,
  /** A gravity damper under 24 in. in either dimension. */
  smallGravityCfmFt2: 40,
  smallBelowIn: 24,
  /** Gravity dampers are allowed on exhaust and relief below this many stories, in zones 0 to 3, or up to this exhaust airflow. */
  gravityBelowStories: 3,
  gravityExhaustCfm: 300,
} as const;
export const gravityDamperZone = (zone: IeccClimateZone): boolean => /^[0123]/.test(zone);

// ---------------------------------------------------------------- C403.8 fans

export const IECC_2021_FANS = {
  /** C403.8.1 applies above this total fan system motor nameplate (hp). */
  appliesAboveHp: 5,
  constant: { nameplateHpPerCfm: 0.0011, bhpPerCfm: 0.00094 },
  variable: { nameplateHpPerCfm: 0.0015, bhpPerCfm: 0.0013 },
  /** A = pressure adjustment (in. w.c.) × airflow (cfm) / this. */
  adjustmentDivisor: 4131,
  /** Deductions of Table C403.8.1(2), in. w.c. */
  noCentralHeatInWc: 0.3,
  electricResistanceHeatInWc: 0.2,
  /** C403.8.6.1: a DX unit at or above this cooling capacity needs a fan that slows (Btu/h). */
  controlFromBtuh: 65_000,
  stagedLowSpeedPct: 66,
  stagedLowPowerPct: 40,
} as const;

// ---------------------------------------------------------------- C403.3.2 minimum efficiency

export const HVAC_EQUIPMENT_CLASSES = ["split_air_conditioner", "packaged_air_conditioner", "split_heat_pump", "packaged_heat_pump", "ptac", "pthp", "other"] as const;
export type HvacEquipmentClass = (typeof HVAC_EQUIPMENT_CLASSES)[number];
export type EfficiencyMetric = "SEER2" | "EER" | "IEER" | "HSPF2" | "COP47" | "COP17";
export interface EfficiencyMinimum { readonly metric: EfficiencyMetric; readonly min: number }

/** Upper capacity (Btu/h, exclusive), then [electric or no heat, any other heat] minimums. */
interface AirCooledRow { readonly below: number; readonly eer: readonly [number, number]; readonly ieer: readonly [number, number] }
// Table C403.3.2(1), air cooled.
const AIR_CONDITIONERS: readonly AirCooledRow[] = [
  { below: 135_000, eer: [11.2, 11.0], ieer: [14.8, 14.6] },
  { below: 240_000, eer: [11.0, 10.8], ieer: [14.2, 14.0] },
  { below: 760_000, eer: [10.0, 9.8], ieer: [13.2, 13.0] },
  { below: Number.POSITIVE_INFINITY, eer: [9.7, 9.5], ieer: [12.5, 12.3] },
];
// Table C403.3.2(2), air cooled, cooling mode.
const HEAT_PUMPS: readonly AirCooledRow[] = [
  { below: 135_000, eer: [11.0, 10.8], ieer: [14.1, 13.9] },
  { below: 240_000, eer: [10.6, 10.4], ieer: [13.5, 13.3] },
  { below: Number.POSITIVE_INFINITY, eer: [9.5, 9.3], ieer: [12.5, 12.3] },
];
/**
 * Units below this are rated in SEER2 and HSPF2 (Btu/h). The rows are for
 * three-phase units: single-phase ones sold in the US follow 10 CFR 430. The
 * publications compared print the first heat pump row as "< 66,000"; the next
 * row starts at 65,000, so 65,000 is used.
 */
export const SMALL_UNIT_BELOW_BTUH = 65_000;
const TABLE_AC = "C403.3.2, Table C403.3.2(1)";
const TABLE_HP = "C403.3.2, Table C403.3.2(2)";
const TABLE_PT = "C403.3.2, Table C403.3.2(4)";

/** A packaged terminal unit's minimum: a fixed value below 7,000 and above 15,000 Btu/h, and a line between them. */
function terminalUnit(btuh: number, small: number, line: (kbtuh: number) => number, large: number): number {
  return btuh < 7_000 ? small : btuh > 15_000 ? large : line(btuh / 1000);
}

export interface EfficiencyRequirement { readonly section: string; readonly minimums: readonly EfficiencyMinimum[] }

/** What a cooling unit must reach at its rated capacity, or null when its class isn't in the rows held here. `electricOrNoHeat` picks the table's heating column. */
export function minimumCoolingEfficiency(cls: HvacEquipmentClass, coolingBtuh: number, electricOrNoHeat: boolean): EfficiencyRequirement | null {
  if (cls === "other") return null;
  if (cls === "ptac" || cls === "pthp") {
    // Standard size, both types.
    return { section: TABLE_PT, minimums: [{ metric: "EER", min: terminalUnit(coolingBtuh, 11.9, (k) => 14 - 0.3 * k, 9.5) }] };
  }
  const heatPump = cls === "split_heat_pump" || cls === "packaged_heat_pump";
  const section = heatPump ? TABLE_HP : TABLE_AC;
  if (coolingBtuh < SMALL_UNIT_BELOW_BTUH) return { section, minimums: [{ metric: "SEER2", min: cls === "split_heat_pump" ? 14.3 : 13.4 }] };
  const row = (heatPump ? HEAT_PUMPS : AIR_CONDITIONERS).find((r) => coolingBtuh < r.below);
  if (!row) return null;
  const column = electricOrNoHeat ? 0 : 1;
  return { section, minimums: [{ metric: "EER", min: row.eer[column] }, { metric: "IEER", min: row.ieer[column] }] };
}

/** A heat pump's heating minimum by its rated cooling capacity, or null when the class has none here. */
export function minimumHeatingEfficiency(cls: HvacEquipmentClass, coolingBtuh: number): EfficiencyRequirement | null {
  if (cls === "pthp") {
    return { section: TABLE_PT, minimums: [{ metric: "COP47", min: terminalUnit(coolingBtuh, 3.3, (k) => 3.7 - 0.052 * k, 2.9) }] };
  }
  if (cls !== "split_heat_pump" && cls !== "packaged_heat_pump") return null;
  if (coolingBtuh < SMALL_UNIT_BELOW_BTUH) return { section: TABLE_HP, minimums: [{ metric: "HSPF2", min: cls === "split_heat_pump" ? 7.5 : 6.7 }] };
  if (coolingBtuh < 135_000) return { section: TABLE_HP, minimums: [{ metric: "COP47", min: 3.4 }, { metric: "COP17", min: 2.25 }] };
  if (coolingBtuh < 240_000) return { section: TABLE_HP, minimums: [{ metric: "COP47", min: 3.3 }, { metric: "COP17", min: 2.05 }] };
  return { section: TABLE_HP, minimums: [{ metric: "COP47", min: 3.2 }, { metric: "COP17", min: 2.05 }] };
}
