// SPDX-License-Identifier: Apache-2.0
import type { CalcReferenceCase } from "@permitzip/bim-pack/runtime";
import { LOAD_COMBINATIONS_CALC_ID } from "./load-combinations-id";

const SRC = "Synthetic value for a hand-worked reference case";
const s = (value: number) => ({ value, source: SRC });

/**
 * `struct.load_combinations`, worked by hand from ASCE/SEI 7-22 §2.3.1, §2.3.6,
 * §2.4.1, §2.4.5 and §12.4.3 (strength-level snow S per Ch. 7). Covers:
 *   1. Gravity-controlled column (D, L, S) — LRFD & ASD, no reversal.
 *   2. Wind-uplift roof beam (D, Lr, W) — LRFD 0.9D - 1.0W & ASD 0.6D - 0.6W reversal.
 *   3. Seismic shear wall chord (D, L, S, Eh, S_DS, rho, Omega_0) — LRFD & ASD seismic + overstrength.
 *   4. Public assembly / high live load (f1 = 1.0) with Fluid F and Lateral Earth H.
 */
export const LOAD_COMBINATIONS_REFERENCES: readonly CalcReferenceCase[] = [
  {
    calc: LOAD_COMBINATIONS_CALC_ID,
    version: "1.0.0",
    label: "Gravity-controlled interior column (D = 100, L = 80, S = 40 kip; LRFD & ASD)",
    inputs: {
      method: "both",
      unit: "kip",
      loads: { D: s(100), L: s(80), S: s(40) },
      live_factor_in_companion: 0.5,
    },
    expect: {
      lrfd_governing_max: { value: 260, unit: "kip", tol: 0.01 },
      lrfd_governing_max_id: { value: "LRFD-2-S" },
      lrfd_governing_min: { value: 140, unit: "kip", tol: 0.01 },
      lrfd_governing_min_id: { value: "LRFD-1" },
      lrfd_has_reversal: { value: false },
      asd_governing_max: { value: 181, unit: "kip", tol: 0.01 },
      asd_governing_max_id: { value: "ASD-4-S" },
      asd_governing_min: { value: 100, unit: "kip", tol: 0.01 },
      asd_governing_min_id: { value: "ASD-1" },
      asd_has_reversal: { value: false },
    },
    source: {
      kind: "hand",
      steps: [
        "LRFD §2.3.1: Comb 1 = 1.4(100) = 140 kip; Comb 2 = 1.2(100) + 1.6(80) + 0.3(40) = 260 kip (max); Comb 3 = 1.2(100) + 1.0(40) + 0.5(80) = 200 kip",
        "ASD §2.4.1: Comb 1 = 100 kip (min); Comb 2 = 180 kip; Comb 3 = 100 + 0.7(40) = 128 kip; Comb 4 = 100 + 0.75(80) + 0.525(40) = 181 kip (max)",
      ],
    },
  },
  {
    calc: LOAD_COMBINATIONS_CALC_ID,
    version: "1.0.0",
    label: "Wind-uplift roof beam (D = 10, Lr = 12, W = 25 kip; reversible ±W uplift)",
    inputs: {
      method: "both",
      unit: "kip",
      loads: { D: s(10), Lr: s(12), W: s(25) },
      reversible_wind: true,
    },
    expect: {
      lrfd_governing_max: { value: 43.7, unit: "kip", tol: 0.01 },
      lrfd_governing_max_id: { value: "LRFD-3-Lr-W+" },
      lrfd_governing_min: { value: -16, unit: "kip", tol: 0.01 },
      lrfd_governing_min_id: { value: "LRFD-5-W-" },
      lrfd_has_reversal: { value: true },
      asd_governing_max: { value: 30.25, unit: "kip", tol: 0.01 },
      asd_governing_max_id: { value: "ASD-6a-W+-Lr" },
      asd_governing_min: { value: -9, unit: "kip", tol: 0.01 },
      asd_governing_min_id: { value: "ASD-7-W-" },
      asd_has_reversal: { value: true },
    },
    source: {
      kind: "hand",
      steps: [
        "LRFD §2.3.1: Comb 3 (+W) = 1.2(10) + 1.6(12) + 0.5(25) = 43.70 kip (max); Comb 4 (+W) = 1.2(10) + 1.0(25) + 0.5(12) = 43.00 kip; Comb 5 (-W) = 0.9(10) - 1.0(25) = -16.00 kip (min, uplift reversal)",
        "ASD §2.4.1: Comb 6a (+W) = 10 + 0.45(25) + 0.75(12) = 30.25 kip (max); Comb 7 (-W) = 0.6(10) - 0.6(25) = -9.00 kip (min, uplift reversal)",
      ],
    },
  },
  {
    calc: LOAD_COMBINATIONS_CALC_ID,
    version: "1.0.0",
    label: "Seismic shear wall chord (D = 50, L = 20, S = 20, Eh = 60 kip; S_DS = 1.0, rho = 1.3, Omega_0 = 3.0)",
    inputs: {
      method: "both",
      unit: "kip",
      loads: { D: s(50), L: s(20), S: s(20), Eh: s(60) },
      live_factor_in_companion: 0.5,
      snow_factor_in_seismic: 0.15,
      sds: s(1.0),
      rho: s(1.3),
      omega0: s(3.0),
    },
    expect: {
      lrfd_governing_max: { value: 161, unit: "kip", tol: 0.01 },
      lrfd_governing_max_id: { value: "LRFD-6-Eh+" },
      lrfd_governing_min: { value: -43, unit: "kip", tol: 0.01 },
      lrfd_governing_min_id: { value: "LRFD-7-Eh-" },
      lrfd_has_reversal: { value: true },
      lrfd_overstrength_max: { value: 263, unit: "kip", tol: 0.01 },
      lrfd_overstrength_min: { value: -145, unit: "kip", tol: 0.01 },
      asd_governing_max: { value: 113.2, unit: "kip", tol: 0.01 },
      asd_governing_max_id: { value: "ASD-9-Eh+" },
      asd_governing_min: { value: -31.6, unit: "kip", tol: 0.01 },
      asd_governing_min_id: { value: "ASD-10-Eh-" },
      asd_has_reversal: { value: true },
      asd_overstrength_max: { value: 183, unit: "kip", tol: 0.01 },
      asd_overstrength_min: { value: -103, unit: "kip", tol: 0.01 },
    },
    source: {
      kind: "hand",
      steps: [
        "LRFD §2.3.6 (0.2·S_DS = 0.2, rho = 1.3, f1 = 0.5, f2 = 0.15): Comb 6 (+Eh) = 1.4(50) + 1.3(60) + 0.5(20) + 0.15(20) = 161.0 kip (max); Comb 7 (-Eh) = 0.7(50) - 1.3(60) = -43.0 kip (min)",
        "LRFD Overstrength (§12.4.3, Omega_0 = 3.0): Comb 6O (+Eh) = 70 + 180 + 10 + 3 = 263.0 kip (max); Comb 7O (-Eh) = 35 - 180 = -145.0 kip (min)",
        "ASD §2.4.5 (0.14·S_DS = 0.14, 0.105·S_DS = 0.105): Comb 8 (+Eh) = 1.14(50) + 0.91(60) = 111.6 kip; Comb 9 (+Eh) = 1.105(50) + 0.75(20) + 0.6825(60) + 0.1(20) = 113.2 kip (max); Comb 10 (-Eh) = 0.46(50) - 0.91(60) = -31.6 kip (min)",
        "ASD Overstrength (§12.4.3, Omega_0 = 3.0): Comb 8O (+Eh) = 57 + 2.1(60) = 183.0 kip (max); Comb 10O (-Eh) = 23 - 126 = -103.0 kip (min)",
      ],
    },
  },
  {
    calc: LOAD_COMBINATIONS_CALC_ID,
    version: "1.0.0",
    label: "Public assembly moment with fluid F and earth H (f1 = 1.0; LRFD)",
    inputs: {
      method: "LRFD",
      unit: "kip.ft",
      loads: { D: s(40), L: s(120), W: s(30), F: s(10), H: s(25) },
      live_factor_in_companion: 1,
    },
    expect: {
      lrfd_governing_max: { value: 292, unit: "kip.ft", tol: 0.01 },
      lrfd_governing_max_id: { value: "LRFD-2-Hmax" },
      lrfd_governing_min: { value: 37.5, unit: "kip.ft", tol: 0.01 },
      lrfd_governing_min_id: { value: "LRFD-5-W--Hmin" },
      lrfd_has_reversal: { value: false },
    },
    source: {
      kind: "hand",
      steps: [
        "LRFD §2.3.1 (f1 = 1.0, F takes D factor, Hmax = 1.6, Hmin = 0.9): Comb 2 (Hmax) = 1.2(40) + 1.6(120) + 1.2(10) + 1.6(25) = 292.0 kip.ft (max)",
        "Comb 4 (+W, Hmax) = 1.2(40 + 10) + 1.0(30) + 1.0(120) + 1.6(25) = 250.0 kip.ft",
        "Comb 5 (-W, Hmin) = 0.9(40 + 10) - 1.0(30) + 0.9(25) = 45 - 30 + 22.5 = 37.5 kip.ft (min, no reversal)",
      ],
    },
  },
];
