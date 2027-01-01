// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * `struct.asce7_diaphragm_collector` (#76 / #2318) through the real registry
 * (`runPackCalc`) with the first-party set in force, plus its live calculation
 * sheet block (`CALC_SHEET_POINT`).
 *
 * Covers ASCE/SEI 7-22 §12.10.1 & §12.10.2 piecewise collector axial force
 * diagrams, §12.10.2.1 seismic overstrength Omega_0, exact equilibrium
 * F(L_line) = 0, full-length continuous wall edge case (F_max = 0), optional
 * simple-span chord forces and capacity utilizations, fail-closed validation,
 * and omitted-input "Not checked" disclosures.
 */
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { PackSet, installedFirstPartyPacks, runPackCalc } from "@permitzip/bim-pack";
import {
  ASCE7_22_COLLECTOR_REF,
  DIAPHRAGM_COLLECTOR_CALC,
  DIAPHRAGM_COLLECTOR_CALC_ID,
  DIAPHRAGM_COLLECTOR_INPUTS_NOTE,
  DIAPHRAGM_COLLECTOR_REFERENCES,
  diaphragmCollectorSheetOptions,
  diaphragmCollectorSheetSpec,
} from "../src";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const SRC = "synthetic structural test basis";
const s = (value: number) => ({ value, source: SRC });

type Run = Extract<ReturnType<typeof runPackCalc>, { ok: true }>["run"];
function run(calc: string, inputs: unknown): Run {
  const r = runPackCalc(SET, { calc, inputs });
  if (!r.ok) throw new Error(r.reason);
  return r.run;
}
function refused(calc: string, inputs: unknown): string {
  const r = runPackCalc(SET, { calc, inputs });
  if (r.ok) throw new Error(`${calc} ran on inputs it should refuse`);
  return r.reason;
}
const value = (r: Run, key: string) => r.values.find((v) => v.key === key)?.value;
const unit = (r: Run, key: string) => r.values.find((v) => v.key === key)?.unit;

describe("struct.asce7_diaphragm_collector (ASCE 7-22 §12.10.1, §12.10.2)", () => {
  it("Case 1: single centered shear wall (20 ft in 60 ft line, V = 60 kip, Omega_0 = 2.5)", () => {
    const r = run(DIAPHRAGM_COLLECTOR_CALC_ID, {
      line_length_ft: 60,
      diaphragm_reaction_kip: s(60),
      segments: [{ id: "SW-1", start_ft: 20, end_ft: 40 }],
      omega0: s(2.5),
      load_case: "seismic",
    });
    expect([value(r, "v_d_klf"), unit(r, "v_d_klf")]).toEqual([1, "klf"]);
    expect([value(r, "resisting_length_ft"), unit(r, "resisting_length_ft")]).toEqual([20, "ft"]);
    expect([value(r, "v_w_klf"), unit(r, "v_w_klf")]).toEqual([3, "klf"]);
    expect(value(r, "sum_segment_reactions_kip")).toBe(60);
    expect(value(r, "station_1_force_kip")).toBe(0);
    expect(value(r, "station_2_force_kip")).toBe(20);
    expect(value(r, "station_3_force_kip")).toBe(-20);
    expect(value(r, "station_4_force_kip")).toBe(0);
    expect([value(r, "peak_collector_force_kip"), unit(r, "peak_collector_force_kip")]).toEqual([20, "kip"]);
    expect([value(r, "peak_collector_omega0_kip"), unit(r, "peak_collector_omega0_kip")]).toEqual([50, "kip"]);
    expect(value(r, "governing_collector_force_kip")).toBe(50);
    expect(Math.abs(Number(value(r, "equilibrium_residual_kip")))).toBeLessThan(1e-9);
    expect(value(r, "collector_utilization")).toBeNull();
    expect(value(r, "collector_passes")).toBeNull();
    expect(r.issues.some((i) => i.severity === "warning" && i.message.startsWith("Not checked: collector_capacity_kip"))).toBe(true);
    expect(r.issues.some((i) => i.severity === "info" && i.message === DIAPHRAGM_COLLECTOR_INPUTS_NOTE)).toBe(true);
    expect(JSON.stringify(r).toLowerCase()).not.toContain("licensed");
  });

  it("Case 2: single end shear wall ([0, 20] in 60 ft line, V = 60 kip, Omega_0 = 2.0)", () => {
    const r = run(DIAPHRAGM_COLLECTOR_CALC_ID, {
      line_length_ft: 60,
      diaphragm_reaction_kip: s(60),
      segments: [{ id: "SW-1", start_ft: 0, end_ft: 20 }],
      omega0: s(2.0),
      load_case: "seismic",
    });
    expect(value(r, "station_1_x_ft")).toBe(0);
    expect(value(r, "station_1_force_kip")).toBe(0);
    expect(value(r, "station_2_x_ft")).toBe(20);
    expect(value(r, "station_2_force_kip")).toBe(-40);
    expect(value(r, "station_3_x_ft")).toBe(60);
    expect(value(r, "station_3_force_kip")).toBe(0);
    expect(value(r, "peak_collector_force_kip")).toBe(40);
    expect(value(r, "peak_collector_station_ft")).toBe(20);
    expect(value(r, "peak_collector_omega0_kip")).toBe(80);
    expect(value(r, "equilibrium_residual_kip")).toBe(0);
  });

  it("Case 3: two unequal discontinuous shear walls ([10, 25] & [45, 65] in 80 ft line, V = 140 kip, Omega_0 = 2.5)", () => {
    // Also verify out-of-order segments are deterministically sorted by start_ft.
    const r = run(DIAPHRAGM_COLLECTOR_CALC_ID, {
      line_length_ft: 80,
      diaphragm_reaction_kip: s(140),
      segments: [
        { id: "SW-2", start_ft: 45, end_ft: 65 },
        { id: "SW-1", start_ft: 10, end_ft: 25 },
      ],
      omega0: s(2.5),
      load_case: "seismic",
    });
    expect(value(r, "v_d_klf")).toBe(1.75);
    expect(value(r, "resisting_length_ft")).toBe(35);
    expect(value(r, "v_w_klf")).toBe(4);
    expect([
      value(r, "station_1_force_kip"),
      value(r, "station_2_force_kip"),
      value(r, "station_3_force_kip"),
      value(r, "station_4_force_kip"),
      value(r, "station_5_force_kip"),
      value(r, "station_6_force_kip"),
    ]).toEqual([0, 17.5, -16.25, 18.75, -26.25, 0]);
    expect(value(r, "segment_1_reaction_kip")).toBe(60);
    expect(value(r, "segment_2_reaction_kip")).toBe(80);
    expect(value(r, "segment_1_peak_drag_kip")).toBe(17.5);
    expect(value(r, "segment_2_peak_drag_kip")).toBe(26.25);
    expect(value(r, "segment_2_peak_drag_omega0_kip")).toBe(65.625);
    expect(value(r, "peak_collector_force_kip")).toBe(26.25);
    expect(value(r, "peak_collector_station_ft")).toBe(65);
    expect(value(r, "peak_collector_omega0_kip")).toBe(65.625);
    expect(Math.abs(Number(value(r, "equilibrium_residual_kip")))).toBeLessThan(1e-9);
  });

  it("Case 4: wind / no-overstrength run with omitted capacities emits explicit 'Not checked' warnings and null outputs", () => {
    const r = run(DIAPHRAGM_COLLECTOR_CALC_ID, {
      line_length_ft: 50,
      diaphragm_reaction_kip: s(40),
      load_case: "wind",
      segments: [{ id: "SW-A", start_ft: 10, end_ft: 30 }],
      chord_span_ft: 80,
      diaphragm_depth_ft: 50,
    });
    expect(value(r, "peak_collector_force_kip")).toBe(16);
    expect(value(r, "peak_collector_omega0_kip")).toBeNull();
    expect(unit(r, "peak_collector_omega0_kip")).toBeNull();
    expect(value(r, "governing_collector_force_kip")).toBe(16);
    expect(value(r, "collector_utilization")).toBeNull();
    expect(value(r, "collector_passes")).toBeNull();
    expect([value(r, "chord_moment_kip_ft"), unit(r, "chord_moment_kip_ft")]).toEqual([800, "kip.ft"]);
    expect([value(r, "chord_force_kip"), unit(r, "chord_force_kip")]).toEqual([16, "kip"]);
    expect(value(r, "chord_utilization")).toBeNull();
    expect(value(r, "chord_passes")).toBeNull();
    const warnings = r.issues.filter((i) => i.severity === "warning").map((i) => i.message);
    expect(warnings.some((m) => m.startsWith("Not checked:") && m.includes("wind"))).toBe(true);
    expect(warnings.some((m) => m.startsWith("Not checked: collector_capacity_kip"))).toBe(true);
    expect(warnings.some((m) => m.startsWith("Not checked: chord_capacity_kip"))).toBe(true);
  });

  it("seismic run with omitted omega0 returns null peak_collector_omega0_kip and explicit 'Not checked' warning", () => {
    const r = run(DIAPHRAGM_COLLECTOR_CALC_ID, {
      line_length_ft: 60,
      diaphragm_reaction_kip: s(60),
      segments: [{ id: "SW-1", start_ft: 20, end_ft: 40 }],
      load_case: "seismic",
    });
    expect(value(r, "peak_collector_omega0_kip")).toBeNull();
    expect(value(r, "governing_collector_force_kip")).toBe(20);
    expect(r.issues.some((i) => i.severity === "warning" && i.message.startsWith("Not checked: omega0"))).toBe(true);
  });

  it("full-length continuous shear wall yields zero collector force (F_max = 0) and exact equilibrium", () => {
    const r = run(DIAPHRAGM_COLLECTOR_CALC_ID, {
      line_length_ft: 60,
      diaphragm_reaction_kip: s(90),
      segments: [{ id: "SW-FULL", start_ft: 0, end_ft: 60 }],
      omega0: s(2.5),
      load_case: "seismic",
      sdc: "C", fpx_collector_kip: s(0), load_basis: "LRFD",
      collector_capacity_kip: s(50),
    });
    expect(value(r, "v_d_klf")).toBe(1.5);
    expect(value(r, "v_w_klf")).toBe(1.5);
    expect(value(r, "peak_collector_force_kip")).toBe(0);
    expect(value(r, "peak_collector_omega0_kip")).toBe(0);
    expect(value(r, "collector_utilization")).toBe(0);
    expect(value(r, "collector_passes")).toBe(true);
    expect(value(r, "equilibrium_residual_kip")).toBe(0);
    expect(r.issues.filter((i) => i.severity === "warning" || i.severity === "error")).toEqual([]);
  });

  it("evaluates collector & chord capacity utilizations (both PASS and FAIL) and defaults diaphragm_depth_ft to line_length_ft", () => {
    const pass = run(DIAPHRAGM_COLLECTOR_CALC_ID, {
      line_length_ft: 60,
      diaphragm_reaction_kip: s(60),
      segments: [{ id: "SW-1", start_ft: 20, end_ft: 40 }],
      omega0: s(2.5),
      sdc: "C", fpx_collector_kip: s(42),
      collector_capacity_kip: s(62.5),
      chord_span_ft: 80,
      chord_capacity_kip: s(25),
      load_basis: "LRFD",
    });
    // F_c,Omega0 = 50 kip; D/C = 50 / 62.5 = 0.80 -> PASS
    expect([value(pass, "collector_utilization"), unit(pass, "collector_utilization")]).toEqual([0.8, "ratio"]);
    expect(value(pass, "collector_passes")).toBe(true);
    // Chord: M_u = 60 * 80 / 4 = 1200 kip.ft; d defaults to line_length_ft = 60 ft => T_c = 20 kip; D/C = 20/25 = 0.80
    expect(value(pass, "chord_moment_kip_ft")).toBe(1200);
    expect(value(pass, "chord_force_kip")).toBe(20);
    expect(value(pass, "chord_utilization")).toBe(0.8);
    expect(value(pass, "chord_passes")).toBe(true);
    expect(pass.issues.some((i) => i.severity === "info" && i.message.includes("defaulted to line_length_ft"))).toBe(true);
    expect(pass.issues.filter((i) => i.severity === "error" || i.severity === "warning")).toEqual([]);

    const fail = run(DIAPHRAGM_COLLECTOR_CALC_ID, {
      line_length_ft: 60,
      diaphragm_reaction_kip: s(60),
      segments: [{ id: "SW-1", start_ft: 20, end_ft: 40 }],
      omega0: s(2.5),
      sdc: "D", fpx_collector_kip: s(45), load_basis: "LRFD",
      collector_capacity_kip: s(40),
      chord_span_ft: 80,
      diaphragm_depth_ft: 40,
      chord_capacity_kip: s(20),
    });
    // F_c,Omega0 = 50 / 40 = 1.25 -> FAIL; chord T_c = 1200 / 40 = 30 / 20 = 1.5 -> FAIL
    expect(value(fail, "collector_utilization")).toBe(1.25);
    expect(value(fail, "collector_passes")).toBe(false);
    expect(value(fail, "chord_utilization")).toBe(1.5);
    expect(value(fail, "chord_passes")).toBe(false);
    expect(fail.issues.filter((i) => i.severity === "error")).toHaveLength(2);
  });

  it("cites ASCE 7-22 sections from one reference table", () => {
    expect(ASCE7_22_COLLECTOR_REF).toEqual({
      chords: "§12.10.1",
      collectors: "§12.10.2",
      overstrength: "§12.10.2.1",
      omega0Table: "Table 12.2-1",
    });
    const r = run(DIAPHRAGM_COLLECTOR_CALC_ID, {
      line_length_ft: 60,
      diaphragm_reaction_kip: s(60),
      segments: [{ id: "SW-1", start_ft: 20, end_ft: 40 }],
      omega0: s(2.5),
      chord_span_ft: 80,
    });
    const clauses = r.values.flatMap((v) => v.cite.map((c) => c.clause));
    expect(clauses).toContain("§12.10.2");
    expect(clauses).toContain("§12.10.2.1");
    expect(clauses).toContain("§12.10.1");
  });

  it("refuses overlapping segments, out-of-bounds segments, invalid ranges, unsourced inputs, omega0 on wind, and orphan chord options fail-closed", () => {
    const base = {
      line_length_ft: 60,
      diaphragm_reaction_kip: s(60),
      segments: [{ id: "SW-1", start_ft: 20, end_ft: 40 }],
    };
    expect(refused(DIAPHRAGM_COLLECTOR_CALC_ID, { ...base, segments: [{ id: "SW-1", start_ft: 10, end_ft: 30 }, { id: "SW-2", start_ft: 25, end_ft: 45 }] })).toContain("overlaps");
    expect(refused(DIAPHRAGM_COLLECTOR_CALC_ID, { ...base, segments: [{ id: "SW-1", start_ft: 20, end_ft: 65 }] })).toContain("exceeds line_length_ft");
    expect(refused(DIAPHRAGM_COLLECTOR_CALC_ID, { ...base, segments: [{ id: "SW-1", start_ft: 30, end_ft: 30 }] })).toContain("start_ft");
    expect(refused(DIAPHRAGM_COLLECTOR_CALC_ID, { ...base, segments: [{ id: "SW-1", start_ft: -5, end_ft: 20 }] })).toContain("segments");
    expect(refused(DIAPHRAGM_COLLECTOR_CALC_ID, { ...base, segments: [{ id: "SW-1", start_ft: 0, end_ft: 10 }, { id: "sw-1", start_ft: 20, end_ft: 30 }] })).toContain("Duplicate segment id");
    expect(refused(DIAPHRAGM_COLLECTOR_CALC_ID, { ...base, segments: [] })).toContain("segments");
    expect(refused(DIAPHRAGM_COLLECTOR_CALC_ID, { ...base, diaphragm_reaction_kip: 60 })).toContain("diaphragm_reaction_kip");
    expect(refused(DIAPHRAGM_COLLECTOR_CALC_ID, { ...base, omega0: { value: 0.8, source: SRC } })).toContain("omega0");
    expect(refused(DIAPHRAGM_COLLECTOR_CALC_ID, { ...base, load_case: "wind", omega0: s(2.5) })).toContain("not wind");
    expect(refused(DIAPHRAGM_COLLECTOR_CALC_ID, { ...base, diaphragm_depth_ft: 60 })).toContain("requires chord_span_ft");
    expect(refused(DIAPHRAGM_COLLECTOR_CALC_ID, { ...base, chord_capacity_kip: s(30) })).toContain("requires chord_span_ft");
  });
});

describe("reference cases are pinned to the calc version and pass against the real registry", () => {
  it("runs all 4 hand-worked reference cases within tolerance", () => {
    expect(DIAPHRAGM_COLLECTOR_CALC.references).toEqual(DIAPHRAGM_COLLECTOR_REFERENCES);
    expect(DIAPHRAGM_COLLECTOR_REFERENCES).toHaveLength(4);
    for (const ref of DIAPHRAGM_COLLECTOR_REFERENCES) {
      expect(ref.version).toBe(DIAPHRAGM_COLLECTOR_CALC.info.version);
      expect(ref.source.kind).toBe("hand");
      const r = run(ref.calc, ref.inputs);
      for (const [k, exp] of Object.entries(ref.expect)) {
        const actual = value(r, k);
        if (typeof exp.value === "number") {
          expect(typeof actual).toBe("number");
          const tol = "tol" in exp && exp.tol !== undefined ? exp.tol : 1e-6;
          expect(Math.abs(Number(actual) - exp.value)).toBeLessThanOrEqual(tol);
        } else {
          expect(actual).toBe(exp.value);
        }
        if (exp.unit !== undefined) expect(unit(r, k)).toBe(exp.unit);
      }
    }
  });
});

describe("live calculation sheet block agrees with ctx.calc and refuses bad options", () => {
  const ctx = { tables: { table: () => null }, limits: {} };
  const INPUTS = {
    line_length_ft: 80,
    diaphragm_reaction_kip: s(140),
    segments: [
      { id: "SW-1", start_ft: 10, end_ft: 25 },
      { id: "SW-2", start_ft: 45, end_ft: 65 },
    ],
    omega0: s(2.5),
    load_case: "seismic" as const, sdc: "D" as const, fpx_collector_kip: s(45),
    collector_capacity_kip: s(75),
    chord_span_ft: 100,
    diaphragm_depth_ft: 80,
    chord_capacity_kip: s(50),
    load_basis: "LRFD" as const,
  };

  it("evaluates and renders axial force diagram, segment table, overstrength and chord utilization matching ctx.calc", () => {
    const opts = diaphragmCollectorSheetOptions(INPUTS, "Grid Line A");
    const spec = diaphragmCollectorSheetSpec({ options: opts });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.title).toBe("Diaphragm collector and chord forces (ASCE 7-22 12.10.2) — Grid Line A");
    const ev = evaluateCalcSheet({ elements: {} }, spec, ctx);
    if ("refused" in ev) throw new Error(ev.refused);
    expect(ev.values.v_d).toBeCloseTo(1.75, 4);
    expect(ev.values.v_w).toBeCloseTo(4.0, 4);
    expect(ev.values.f_gov).toBeCloseTo(65.625, 3);
    expect(ev.values.collector_dc).toBeCloseTo(65.625 / 75, 4);
    expect(ev.values.chord_moment).toBeCloseTo(3500, 3);
    expect(ev.values.chord_force).toBeCloseTo(43.75, 3);
    expect(ev.values.chord_dc).toBeCloseTo(43.75 / 50, 4);

    const rendered = renderCalcSheet(spec, ev).text;
    expect(rendered).toContain("DIAPHRAGM COLLECTOR AND CHORD FORCES (ASCE 7-22 12.10.2) — GRID LINE A");
    expect(rendered).toContain("Collector axial force diagram F(x) (ASCE 7-22 12.10.2)");
    expect(rendered).toContain("Vertical resisting segments and drag transfer");
    expect(rendered).toContain("SW-1");
    expect(rendered).toContain("SW-2");
    expect(rendered).toContain("65.63");
    expect(rendered).toContain("PASS");
    expect(rendered.toLowerCase()).not.toContain("licensed");
    // Calc-sheet renderer uses `|` as column separator: ensure no input label, step label, or table header contains `|`.
    for (const input of spec.inputs) expect(input.label).not.toContain("|");
    for (const step of spec.steps) expect(step.label).not.toContain("|");
    for (const section of spec.sections ?? []) {
      for (const h of section.headers) expect(h).not.toContain("|");
    }
  });

  it("handles chunked segments_json_0..N and prints 'not checked' when omega0 and capacities are omitted", () => {
    const many = {
      line_length_ft: 240,
      diaphragm_reaction_kip: s(240),
      load_case: "wind" as const,
      segments: Array.from({ length: 12 }, (_, idx) => ({
        id: `SHEAR-WALL-SEG-${idx + 1}`,
        start_ft: idx * 20 + 2,
        end_ft: idx * 20 + 12,
      })),
    };
    const opts = diaphragmCollectorSheetOptions(many, "Long Wall Line");
    expect(opts.segments_json).toBeUndefined();
    expect(opts.segments_json_0).toBeDefined();
    expect(opts.segments_json_1).toBeDefined();
    const spec = diaphragmCollectorSheetSpec({ options: opts });
    if ("refused" in spec) throw new Error(spec.refused);
    const ev = evaluateCalcSheet({ elements: {} }, spec, ctx);
    if ("refused" in ev) throw new Error(ev.refused);
    const direct = run(DIAPHRAGM_COLLECTOR_CALC_ID, many);
    expect(ev.values.f_gov).toBeCloseTo(Number(value(direct, "governing_collector_force_kip")), 3);
    const rendered = renderCalcSheet(spec, ev).text;
    expect(rendered).toContain("not checked");
  });

  it("refuses unknown options, missing segments_json, conflicting chunked+plain JSON, invalid JSON, and overlapping segments", () => {
    const opts = diaphragmCollectorSheetOptions(INPUTS);
    expect(diaphragmCollectorSheetSpec({ options: { ...opts, bogus: 1 } })).toEqual({ refused: expect.stringContaining("doesn't take bogus") });
    expect(diaphragmCollectorSheetSpec({ options: { line_length_ft: 60, diaphragm_reaction_kip: 60, diaphragm_reaction_kip_source: SRC } })).toEqual({
      refused: expect.stringContaining("requires segments_json"),
    });
    expect(diaphragmCollectorSheetSpec({ options: { ...opts, segments_json: "[]", segments_json_0: "[]" } })).toEqual({
      refused: expect.stringContaining("not both"),
    });
    expect(diaphragmCollectorSheetSpec({ options: { ...opts, segments_json: "{bad" } })).toEqual({
      refused: expect.stringContaining("valid JSON"),
    });
    expect(
      diaphragmCollectorSheetSpec({
        options: {
          line_length_ft: 60,
          diaphragm_reaction_kip: 60,
          diaphragm_reaction_kip_source: SRC,
          segments_json: JSON.stringify([{ id: "A", start_ft: 10, end_ft: 30 }, { id: "B", start_ft: 20, end_ft: 40 }]),
        },
      }),
    ).toEqual({ refused: expect.stringContaining("overlaps") });
  });
});

it("uses the governing collector envelope and withholds incomplete seismic and basis comparisons", () => {
  const spec = {
    line_length_ft: 60, diaphragm_reaction_kip: s(60), load_basis: "LRFD",
    segments: [{ id: "SW", start_ft: 20, end_ft: 40 }], collector_capacity_kip: s(80),
    chord_span_ft: 80, chord_support: "cantilever", chord_capacity_kip: s(35),
  };
  const check = (input: Record<string, unknown>) => run(DIAPHRAGM_COLLECTOR_CALC_ID, { ...spec, ...input });
  const high = { sdc: "C", omega0: s(2.5), fpx_collector_kip: s(100) };
  const r = check(high);
  expect(value(r, "governing_collector_force_kip")).toBe(100);
  expect(value(r, "collector_passes")).toBe(false);
  expect(value(r, "chord_force_kip")).toBe(40);
  expect(value(r, "chord_passes")).toBe(false);
  for (const missing of ["sdc", "omega0", "fpx_collector_kip", "load_basis"]) {
    expect(value(check({ ...high, [missing]: undefined }), "collector_passes")).toBeNull();
  }
  expect(value(check({ sdc: "B" }), "collector_passes")).toBe(true);
});
