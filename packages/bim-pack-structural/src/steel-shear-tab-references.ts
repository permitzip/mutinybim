// SPDX-License-Identifier: Apache-2.0
import type { CalcReferenceCase } from "@permitzip/bim-pack/runtime";
import { STEEL_SHEAR_TAB_CALC_ID } from "./steel-shear-tab-id";

const SRC = "Synthetic value for a hand-worked AISC 360-22 Chapter J reference case";
const s = (value: number) => ({ value, source: SRC });

/** Classic 3-bolt 3/4 in Group A (A325-N) conventional shear tab: 3/8 in A36 plate, Lp = 9 in, s = 3 in, lev = leh = 1.5 in, 1/4 in E70XX double fillet weld. */
const THREE_BOLT_LRFD = {
  basis: "lrfd" as const,
  shear_kip: 40,
  bolt_count: 3,
  bolt_diameter_in: 0.75,
  bolt_fnv_ksi: s(54),
  bolt_spacing_in: 3.0,
  edge_vertical_in: 1.5,
  edge_horizontal_in: 1.5,
  eccentricity_in: 3.0,
  plate_thickness_in: 0.375,
  plate_length_in: 9.0,
  plate_fy_ksi: s(36),
  plate_fu_ksi: s(58),
  weld_size_in: 0.25,
  weld_fexx_ksi: s(70),
};

/**
 * `struct.steel_shear_tab`, worked by hand from AISC 360-22 Chapter J and AISC
 * Steel Construction Manual Part 10:
 * 1. 3-bolt 3/4 in A325-N conventional shear tab (LRFD, bolt shear governs)
 * 2. 4-bolt 7/8 in A325-X thin 1/4 in A36 plate (LRFD, eccentric end-bolt bearing governs)
 * 3. Same 3-bolt conventional shear tab in ASD (Omega factors verified)
 * 4. Optional weld and beam web omitted (edge case: explicit null + Not checked)
 */
export const STEEL_SHEAR_TAB_REFERENCES: readonly CalcReferenceCase[] = [
  {
    calc: STEEL_SHEAR_TAB_CALC_ID,
    version: "1.1.0",
    label: "3-bolt 3/4 in A325-N conventional shear tab, 3/8 in A36 plate, 1/4 in E70XX weld (LRFD)",
    inputs: THREE_BOLT_LRFD,
    expect: {
      hole_diameter: { value: 0.8125, unit: "in", tol: 0.0001 },
      bolt_shear_available: { value: 44.39, unit: "kip", tol: 0.01 },
      plate_bearing_available: { value: 53.12, unit: "kip", tol: 0.01 },
      plate_shear_yielding_available: { value: 72.9, unit: "kip", tol: 0.01 },
      plate_shear_rupture_available: { value: 62.4, unit: "kip", tol: 0.01 },
      plate_block_shear_available: { value: 62.89, unit: "kip", tol: 0.01 },
      weld_shear_available: { value: 100.22, unit: "kip", tol: 0.01 },
      governing_available: { value: 44.39, unit: "kip", tol: 0.01 },
      governing_limit_state: { value: "bolt_shear" },
      utilization: { value: 0.9010, unit: "ratio", tol: 0.0002 },
      status: { value: "PASS" },
    },
    source: {
      kind: "hand",
      steps: [
        "Standard hole (Table J3.3): dh = 0.75 + 1/16 = 0.8125 in; effective hole for net area (§B4.3b): dh + 1/16 = 0.875 in",
        "Bolt shear (Eq. J3-1): Ab = pi × 0.75^2 / 4 = 0.44179 in^2; Rn = C(e = 3/2, r0 = 3.67879) × 54 × 0.44179 = 2.481186 × 54 × 0.44179 = 59.192 kip; phi Rn = 0.75 × 59.192 = 44.39 kip",
        "Plate bearing/tearout (Eq. J3-6a): lc,edge = 1.5 - 0.8125/2 = 1.09375 in -> 1.2(1.09375)(0.375)(58) = 28.547 kip < 2.4(0.75)(0.375)(58) = 39.15 kip; lc,int = 3.0 - 0.8125 = 2.1875 in -> bearing 39.15 kip governs; eccentric group: Rn = C x least rn = 2.481186 × 28.547 = 70.830 kip; phi Rn = 53.12 kip",
        "Plate shear yielding (Eq. J4-3): Agv = 9.0 × 0.375 = 3.375 in^2; Rn = 0.60 × 36 × 3.375 = 72.90 kip; phi Rn = 1.00 × 72.90 = 72.90 kip",
        "Plate shear rupture (Eq. J4-4): Anv = [9.0 - 3(0.875)] × 0.375 = 2.390625 in^2; Rn = 0.60 × 58 × 2.390625 = 83.194 kip; phi Rn = 0.75 × 83.194 = 62.40 kip",
        "Plate block shear (Eq. J4-5, Ubs = 1.0): Agv = 7.5 × 0.375 = 2.8125 in^2, Anv = (7.5 - 2.5 × 0.875) × 0.375 = 1.99219 in^2, Ant = (1.5 - 0.5 × 0.875) × 0.375 = 0.39844 in^2; Rn = min(92.438, 83.859) = 83.859 kip; phi Rn = 62.89 kip",
        "Double-sided fillet weld (Eq. J2-4): Rn = 2 × (0.60 × 70) × (0.707 × 0.25) × 9.0 = 133.623 kip; phi Rn = 0.75 × 133.623 = 100.22 kip",
        "Governing: bolt shear at 44.39 kip; utilization = 40 / 44.394 = 0.9010 <= 1.0 (PASS)",
      ],
    },
  },
  {
    calc: STEEL_SHEAR_TAB_CALC_ID,
    version: "1.1.0",
    label: "4-bolt 7/8 in A325-X thin 1/4 in A36 plate (LRFD, eccentric end-bolt bearing governs)",
    inputs: {
      basis: "lrfd",
      shear_kip: 50,
      bolt_count: 4,
      bolt_diameter_in: 0.875,
      bolt_fnv_ksi: s(68),
      bolt_spacing_in: 3.0,
      edge_vertical_in: 1.5,
      edge_horizontal_in: 1.5,
      eccentricity_in: 3.0,
      plate_thickness_in: 0.25,
      plate_length_in: 12.0,
      plate_fy_ksi: s(36),
      plate_fu_ksi: s(58),
      weld_size_in: 0.1875,
      weld_fexx_ksi: s(70),
    },
    expect: {
      hole_diameter: { value: 0.9375, unit: "in", tol: 0.0001 },
      bolt_shear_available: { value: 109.06, unit: "kip", tol: 0.01 },
      plate_bearing_available: { value: 47.86, unit: "kip", tol: 0.01 },
      plate_shear_yielding_available: { value: 64.8, unit: "kip", tol: 0.01 },
      plate_shear_rupture_available: { value: 52.2, unit: "kip", tol: 0.01 },
      plate_block_shear_available: { value: 53.4, unit: "kip", tol: 0.01 },
      weld_shear_available: { value: 100.22, unit: "kip", tol: 0.01 },
      governing_available: { value: 47.86, unit: "kip", tol: 0.01 },
      governing_limit_state: { value: "plate_bearing" },
      utilization: { value: 1.0447, unit: "ratio", tol: 0.0002 },
      status: { value: "FAIL" },
    },
    source: {
      kind: "hand",
      steps: [
        "Standard hole (Table J3.3): dh = 0.875 + 1/16 = 0.9375 in; net-area hole width dh + 1/16 = 1.000 in",
        "Bolt shear (Eq. J3-1): Ab = pi × 0.875^2 / 4 = 0.60132 in^2; Rn = C(e = 3/2, r0 = 7.09299) × 68 × 0.60132 = 3.556378 × 68 × 0.60132 = 145.420 kip; phi Rn = 109.06 kip",
        "Plate bearing/tearout (Eq. J3-6a): lc,edge = 1.5 - 0.9375/2 = 1.03125 in -> 17.944 kip; interior bolts capped at bearing 2.4(0.875)(0.25)(58) = 30.45 kip; eccentric group: Rn = C x least rn = 3.556378 × 17.944 = 63.815 kip; phi Rn = 47.86 kip",
        "Plate shear yielding (Eq. J4-3): Agv = 12.0 × 0.25 = 3.0 in^2; phi Rn = 1.00 × 0.60 × 36 × 3.0 = 64.80 kip",
        "Plate shear rupture (Eq. J4-4): Anv = [12.0 - 4(1.0)] × 0.25 = 2.0 in^2; Rn = 0.60 × 58 × 2.0 = 69.60 kip; phi Rn = 0.75 × 69.60 = 52.20 kip",
        "Plate block shear (Eq. J4-5): Agv = 10.5 × 0.25 = 2.625 in^2, Anv = 7.0 × 0.25 = 1.75 in^2, Ant = 1.0 × 0.25 = 0.25 in^2; Rn = min(75.40, 71.20) = 71.20 kip; phi Rn = 53.40 kip",
        "Double-sided fillet weld (Eq. J2-4): Rn = 2 × 42 × (0.707 × 0.1875) × 12.0 = 133.623 kip; phi Rn = 100.22 kip",
        "Governing: plate bearing at 47.86 kip; utilization = 50 / 47.86 = 1.0447 > 1.0 (FAIL)",
      ],
    },
  },
  {
    calc: STEEL_SHEAR_TAB_CALC_ID,
    version: "1.1.0",
    label: "3-bolt 3/4 in A325-N conventional shear tab in ASD (Omega factors verified)",
    inputs: {
      ...THREE_BOLT_LRFD,
      basis: "asd",
      shear_kip: 30,
    },
    expect: {
      basis: { value: "ASD" },
      bolt_shear_available: { value: 29.60, unit: "kip", tol: 0.01 },
      plate_bearing_available: { value: 35.42, unit: "kip", tol: 0.01 },
      plate_shear_yielding_available: { value: 48.6, unit: "kip", tol: 0.01 },
      plate_shear_rupture_available: { value: 41.6, unit: "kip", tol: 0.01 },
      plate_block_shear_available: { value: 41.93, unit: "kip", tol: 0.01 },
      weld_shear_available: { value: 66.81, unit: "kip", tol: 0.01 },
      governing_available: { value: 29.60, unit: "kip", tol: 0.01 },
      governing_limit_state: { value: "bolt_shear" },
      utilization: { value: 1.0136, unit: "ratio", tol: 0.0002 },
      status: { value: "FAIL" },
    },
    source: {
      kind: "hand",
      steps: [
        "Same nominal strengths as the 3-bolt LRFD case divided by AISC 360-22 ASD safety factors Omega",
        "Bolt shear (Omega = 2.00): 59.192 / 2.00 = 29.60 kip; Plate bearing (Omega = 2.00): 70.830 / 2.00 = 35.42 kip",
        "Plate shear yielding (Omega = 1.50): 72.90 / 1.50 = 48.60 kip; Plate shear rupture (Omega = 2.00): 83.194 / 2.00 = 41.60 kip",
        "Plate block shear (Omega = 2.00): 83.859 / 2.00 = 41.93 kip; Double-sided fillet weld (Omega = 2.00): 133.623 / 2.00 = 66.81 kip",
        "Governing: bolt shear at 29.60 kip; utilization = 30 / 29.596 = 1.0136 > 1.0 (FAIL)",
      ],
    },
  },
  {
    calc: STEEL_SHEAR_TAB_CALC_ID,
    version: "1.1.0",
    edge: true,
    label: "3-bolt shear tab with optional weld and beam web omitted (explicit Not checked)",
    inputs: {
      basis: "lrfd",
      shear_kip: 40,
      bolt_count: 3,
      bolt_diameter_in: 0.75,
      bolt_fnv_ksi: s(54),
      bolt_spacing_in: 3.0,
      edge_vertical_in: 1.5,
      edge_horizontal_in: 1.5,
      eccentricity_in: 3.0,
      plate_thickness_in: 0.375,
      plate_length_in: 9.0,
      plate_fy_ksi: s(36),
      plate_fu_ksi: s(58),
    },
    expect: {
      bolt_shear_available: { value: 44.39, unit: "kip", tol: 0.01 },
      optional_checks: { value: "weld: not checked, beam_web: not checked" },
      governing_available: { value: 44.39, unit: "kip", tol: 0.01 },
      governing_limit_state: { value: "bolt_shear" },
      status: { value: "PASS" },
    },
    source: {
      kind: "hand",
      steps: [
        "Same 3-bolt 3/4 in A325-N plate geometry as Case 1, omitting weld_size_in/weld_fexx_ksi and beam_web_thickness_in/beam_fu_ksi",
        "Unchecked optional limit states report null (never zero) with explicit Not checked warnings",
        "Among checked limit states, bolt shear governs at phi Rn = 44.39 kip vs Vu = 40 kip (PASS)",
      ],
    },
  },
];
