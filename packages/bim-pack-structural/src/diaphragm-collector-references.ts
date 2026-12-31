// SPDX-License-Identifier: Apache-2.0
import type { CalcReferenceCase } from "@permitzip/bim-pack/runtime";
import { DIAPHRAGM_COLLECTOR_CALC_ID } from "./diaphragm-collector-id";

const SRC = "Synthetic value for a hand-worked reference case";
const s = (value: number) => ({ value, source: SRC });

/**
 * `struct.asce7_diaphragm_collector`, worked by hand from ASCE/SEI 7-22
 * §12.10.1, §12.10.2 and §12.10.2.1 (SEAOC Seismic Design Manual collector
 * axial force diagram method). Covers:
 *   1. Single centered shear wall with Omega_0 = 2.5
 *   2. Single end shear wall starting at x = 0 with Omega_0 = 2.0 (edge case)
 *   3. Two unequal discontinuous shear walls (6 stations + equilibrium F(80) = 0)
 *   4. Wind / no-overstrength run with chord check and omitted optional capacities (edge case)
 */
export const DIAPHRAGM_COLLECTOR_REFERENCES: readonly CalcReferenceCase[] = [
  {
    calc: DIAPHRAGM_COLLECTOR_CALC_ID,
    // Pin independently so any calc version bump requires re-verifying the reference cases.
    version: "1.0.0",
    label: "Single centered shear wall (20 ft wall centered in 60 ft line, V = 60 kip, Omega_0 = 2.5)",
    inputs: {
      line_length_ft: 60,
      diaphragm_reaction_kip: s(60),
      segments: [{ id: "SW-1", start_ft: 20, end_ft: 40 }],
      omega0: s(2.5),
      load_case: "seismic",
    },
    expect: {
      v_d_klf: { value: 1.0, unit: "klf", tol: 1e-6 },
      resisting_length_ft: { value: 20, unit: "ft", tol: 1e-6 },
      v_w_klf: { value: 3.0, unit: "klf", tol: 1e-6 },
      sum_segment_reactions_kip: { value: 60, unit: "kip", tol: 1e-6 },
      station_1_force_kip: { value: 0, unit: "kip", tol: 1e-6 },
      station_2_force_kip: { value: 20, unit: "kip", tol: 1e-6 },
      station_3_force_kip: { value: -20, unit: "kip", tol: 1e-6 },
      station_4_force_kip: { value: 0, unit: "kip", tol: 1e-6 },
      peak_collector_force_kip: { value: 20, unit: "kip", tol: 1e-6 },
      peak_collector_omega0_kip: { value: 50, unit: "kip", tol: 1e-6 },
      governing_collector_force_kip: { value: 50, unit: "kip", tol: 1e-6 },
      equilibrium_residual_kip: { value: 0, unit: "kip", tol: 1e-6 },
    },
    source: {
      kind: "hand",
      steps: [
        "Uniform diaphragm unit shear along collector line: v_d = V_line / L_line = 60 / 60 = 1.000 klf",
        "Resisting shear wall length L_w = 40 - 20 = 20 ft => wall unit shear v_w = 60 / 20 = 3.000 klf; net wall slope v_d - v_w = -2.000 klf",
        "Piecewise collector axial force F(x): F(0) = 0; F(20) = 0 + 1.0×20 = +20.0 kip; F(40) = +20.0 + (-2.0)×20 = -20.0 kip; F(60) = -20.0 + 1.0×20 = 0.0 kip",
        "Peak base collector force |F_c|_max = 20.0 kip (at both x = 20 ft and x = 40 ft); ASCE 7-22 §12.10.2.1 overstrength force F_c,Omega0 = 2.5 × 20.0 = 50.0 kip",
      ],
    },
  },
  {
    calc: DIAPHRAGM_COLLECTOR_CALC_ID,
    version: "1.0.0",
    edge: true,
    label: "Single end shear wall ([0, 20] in 60 ft line, V = 60 kip, Omega_0 = 2.0)",
    inputs: {
      line_length_ft: 60,
      diaphragm_reaction_kip: s(60),
      segments: [{ id: "SW-1", start_ft: 0, end_ft: 20 }],
      omega0: s(2.0),
      load_case: "seismic",
    },
    expect: {
      v_d_klf: { value: 1.0, unit: "klf", tol: 1e-6 },
      resisting_length_ft: { value: 20, unit: "ft", tol: 1e-6 },
      v_w_klf: { value: 3.0, unit: "klf", tol: 1e-6 },
      station_1_force_kip: { value: 0, unit: "kip", tol: 1e-6 },
      station_2_force_kip: { value: -40, unit: "kip", tol: 1e-6 },
      station_3_force_kip: { value: 0, unit: "kip", tol: 1e-6 },
      peak_collector_force_kip: { value: 40, unit: "kip", tol: 1e-6 },
      peak_collector_station_ft: { value: 20, unit: "ft", tol: 1e-6 },
      peak_collector_omega0_kip: { value: 80, unit: "kip", tol: 1e-6 },
      governing_collector_force_kip: { value: 80, unit: "kip", tol: 1e-6 },
      equilibrium_residual_kip: { value: 0, unit: "kip", tol: 1e-6 },
    },
    source: {
      kind: "hand",
      steps: [
        "v_d = 60 / 60 = 1.000 klf; L_w = 20 ft; v_w = 60 / 20 = 3.000 klf; net wall slope v_d - v_w = -2.000 klf",
        "Wall begins at x = 0: F(0) = 0; F(20) = 0 + (-2.0)×20 = -40.0 kip; F(60) = -40.0 + 1.0×40 = 0.0 kip",
        "Peak base collector force |F_c|_max = 40.0 kip at x = 20 ft; §12.10.2.1 overstrength force F_c,Omega0 = 2.0 × 40.0 = 80.0 kip",
      ],
    },
  },
  {
    calc: DIAPHRAGM_COLLECTOR_CALC_ID,
    version: "1.0.0",
    label: "Two unequal discontinuous shear walls ([10, 25] & [45, 65] in 80 ft line, V = 140 kip, Omega_0 = 2.5)",
    inputs: {
      line_length_ft: 80,
      diaphragm_reaction_kip: s(140),
      segments: [
        { id: "SW-1", start_ft: 10, end_ft: 25 },
        { id: "SW-2", start_ft: 45, end_ft: 65 },
      ],
      omega0: s(2.5),
      load_case: "seismic",
    },
    expect: {
      v_d_klf: { value: 1.75, unit: "klf", tol: 1e-6 },
      resisting_length_ft: { value: 35, unit: "ft", tol: 1e-6 },
      v_w_klf: { value: 4.0, unit: "klf", tol: 1e-6 },
      sum_segment_reactions_kip: { value: 140, unit: "kip", tol: 1e-6 },
      station_1_x_ft: { value: 0, unit: "ft", tol: 1e-6 },
      station_1_force_kip: { value: 0, unit: "kip", tol: 1e-6 },
      station_2_x_ft: { value: 10, unit: "ft", tol: 1e-6 },
      station_2_force_kip: { value: 17.5, unit: "kip", tol: 1e-6 },
      station_3_x_ft: { value: 25, unit: "ft", tol: 1e-6 },
      station_3_force_kip: { value: -16.25, unit: "kip", tol: 1e-6 },
      station_4_x_ft: { value: 45, unit: "ft", tol: 1e-6 },
      station_4_force_kip: { value: 18.75, unit: "kip", tol: 1e-6 },
      station_5_x_ft: { value: 65, unit: "ft", tol: 1e-6 },
      station_5_force_kip: { value: -26.25, unit: "kip", tol: 1e-6 },
      station_6_x_ft: { value: 80, unit: "ft", tol: 1e-6 },
      station_6_force_kip: { value: 0, unit: "kip", tol: 1e-6 },
      segment_1_reaction_kip: { value: 60, unit: "kip", tol: 1e-6 },
      segment_2_reaction_kip: { value: 80, unit: "kip", tol: 1e-6 },
      peak_collector_force_kip: { value: 26.25, unit: "kip", tol: 1e-6 },
      peak_collector_station_ft: { value: 65, unit: "ft", tol: 1e-6 },
      peak_collector_omega0_kip: { value: 65.625, unit: "kip", tol: 1e-6 },
      governing_collector_force_kip: { value: 65.625, unit: "kip", tol: 1e-6 },
      equilibrium_residual_kip: { value: 0, unit: "kip", tol: 1e-6 },
    },
    source: {
      kind: "hand",
      steps: [
        "v_d = 140 / 80 = 1.750 klf; L_w = (25 - 10) + (65 - 45) = 15 + 20 = 35 ft; v_w = 140 / 35 = 4.000 klf; v_d - v_w = -2.250 klf",
        "Station forces: F(0) = 0; F(10) = 1.75×10 = +17.50 kip; F(25) = 17.50 - 2.25×15 = -16.25 kip",
        "Station forces (cont.): F(45) = -16.25 + 1.75×20 = +18.75 kip; F(65) = 18.75 - 2.25×20 = -26.25 kip; F(80) = -26.25 + 1.75×15 = 0.00 kip (exact equilibrium)",
        "Segment reactions: R_1 = 4.0×15 = 60.0 kip, R_2 = 4.0×20 = 80.0 kip (sum = 140.0 kip)",
        "Peak base collector force |F_c|_max = 26.25 kip at x = 65 ft; §12.10.2.1 overstrength force F_c,Omega0 = 2.5 × 26.25 = 65.625 kip",
      ],
    },
  },
  {
    calc: DIAPHRAGM_COLLECTOR_CALC_ID,
    version: "1.0.0",
    edge: true,
    label: "Wind load case with omega0 and capacities omitted plus simple-span chord check",
    inputs: {
      line_length_ft: 50,
      diaphragm_reaction_kip: s(40),
      load_case: "wind",
      segments: [{ id: "SW-A", start_ft: 10, end_ft: 30 }],
      chord_span_ft: 80,
      diaphragm_depth_ft: 50,
    },
    expect: {
      v_d_klf: { value: 0.8, unit: "klf", tol: 1e-6 },
      resisting_length_ft: { value: 20, unit: "ft", tol: 1e-6 },
      v_w_klf: { value: 2.0, unit: "klf", tol: 1e-6 },
      station_2_force_kip: { value: 8, unit: "kip", tol: 1e-6 },
      station_3_force_kip: { value: -16, unit: "kip", tol: 1e-6 },
      peak_collector_force_kip: { value: 16, unit: "kip", tol: 1e-6 },
      governing_collector_force_kip: { value: 16, unit: "kip", tol: 1e-6 },
      equilibrium_residual_kip: { value: 0, unit: "kip", tol: 1e-6 },
      chord_moment_kip_ft: { value: 800, unit: "kip.ft", tol: 1e-6 },
      chord_force_kip: { value: 16, unit: "kip", tol: 1e-6 },
    },
    source: {
      kind: "hand",
      steps: [
        "v_d = 40 / 50 = 0.800 klf; L_w = 20 ft; v_w = 40 / 20 = 2.000 klf; v_d - v_w = -1.200 klf",
        "Station forces: F(0) = 0; F(10) = +8.0 kip; F(30) = 8.0 - 1.2×20 = -16.0 kip; F(50) = -16.0 + 0.8×20 = 0.0 kip => |F_c|_max = 16.0 kip",
        "Simple-span diaphragm chord: w = 2×40 / 80 = 1.0 klf; M_u = 1.0×80^2 / 8 = 800.0 kip.ft; T_c = C_c = 800.0 / 50 = 16.0 kip",
        "load_case is wind and omega0/collector_capacity_kip/chord_capacity_kip are omitted => peak_collector_omega0_kip, collector_utilization and chord_utilization are null with explicit 'Not checked' warnings",
      ],
    },
  },
];
