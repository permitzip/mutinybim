// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * `struct.wind_vertical` (#2318) through the real registry (`runPackCalc`)
 * with the first-party set in force, plus its live calculation sheet block
 * (`CALC_SHEET_POINT`).
 *
 * Covers ASCE 7-22 Ch. 27 MWFRS vertical distribution to diaphragms across
 * Exposures B, C and D, velocity pressure Kz(z) / qz / qh, net lateral wall
 * pressures (internal +/-GCpi canceling), optional roof parapet load (§27.3.4)
 * with centroid moment arm h_roof + h_p / 2, stepped building width overrides,
 * cumulative story shear and overturning moments, §27.1.5 16 psf minimum wall
 * load comparison, conservative Ke = 1.0 warning when omitted, fail-closed
 * validation, hand-worked reference cases, and live sheet block rendering.
 */
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { PackSet, installedFirstPartyPacks, runPackCalc } from "@permitzip/bim-pack";
import {
  ASCE7_22_WIND_VERTICAL_EQ,
  WIND_VERTICAL_CALC,
  WIND_VERTICAL_INPUTS_NOTE,
  WIND_VERTICAL_REFERENCES,
  windVerticalSheetOptions,
  windVerticalSheetSpec,
} from "../src";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const SRC = "synthetic structural wind test basis";
const s = (value: number) => ({ value, source: SRC });
const exp = (value: "B" | "C" | "D") => ({ value, source: SRC });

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

describe("struct.wind_vertical (ASCE 7-22 Ch. 27 MWFRS diaphragm distribution)", () => {
  const OFFICE_EXP_C = {
    v_mph: s(115),
    exposure: exp("C"),
    kd: s(0.85),
    kzt: s(1.0),
    ke: s(1.0),
    g: s(0.85),
    cp_windward: s(0.8),
    cp_leeward: s(-0.5),
    width_ft: 100,
    levels: [
      { name: "Level 2", elevation_ft: 14 },
      { name: "Level 3", elevation_ft: 28 },
      { name: "Roof", elevation_ft: 42 },
    ],
  };

  it("distinguishes the base shear case from a larger overturning moment", () => {
    const input = {
      ...OFFICE_EXP_C, v_mph: s(81),
      levels: [12, 24, 36, 48].map((z) => ({ name: String(z), elevation_ft: z })),
    };
    const r = run("struct.wind_vertical", input);
    // F_min = [19.2, 19.2, 19.2, 9.6] kip. Independent directional forces:
    // [17.773552, 18.771774, 19.713304, 10.215094] kip. Take sum(F_i * z_i) separately.
    expect([1, 2, 3, 4].map(i => value(r, `level_${i}_f`))).toEqual([19.2, 19.2, 19.71, 10.22]);
    // The maximum of the two simultaneous load cases is smaller than the sum of the maxima.
    expect(value(r, "base_shear")).toBe(67.2);
    expect(value(r, "calculated_base_shear")).toBe(66.47);
    expect(value(r, "base_overturning_moment")).toBe(1843.2);
    expect(value(r, "directional_base_moment")).toBe(1863.81);
    expect(value(r, "minimum_base_moment")).toBe(1843.2);
    expect(r.issues.some((row) => row.severity === "warning" && row.message.includes("both load cases"))).toBe(true);
    const block = windVerticalSheetSpec({ options: windVerticalSheetOptions(input) });
    if ("refused" in block) throw new Error(block.refused);
    const ev = evaluateCalcSheet({ elements: {} }, block, { tables: { table: () => null }, limits: {} });
    if ("refused" in ev) throw new Error(ev.refused);
    const printed = renderCalcSheet(block, ev).text;
    expect(printed).toContain("Directional 1,863.81 kip.ft, minimum wall load 1,843.2 kip.ft");
    expect(printed).toContain("Check both cases");
    expect(printed).not.toContain("Governing base overturning moment");
    expect(r.steps.some((row) => row.detail.includes("minimum wall pressure governs base shear"))).toBe(true);
    expect(r.steps.filter((row) => row.detail.includes("envelope w_i"))).toHaveLength(4);
    expect(value(r, "effective_height")).toBe(27.43);
  });

  it("flags a larger roof moment even when every combined diaphragm force favors the minimum", () => {
    const input = {
      ...OFFICE_EXP_C, v_mph: s(75),
      parapet: { height_ft: 1, gcpn: s(1.5) },
      levels: [12, 24, 36, 48].map((z) => ({ name: String(z), elevation_ft: z })),
    };
    const r = run("struct.wind_vertical", input);
    // Directional roof: 8.757797 kip wall + 1.989757 kip parapet < 9.6 + 1.6 kip minimum.
    // At z = 48 ft only the parapet has an arm: 1.989757 x 0.5 > 1.6 x 0.5 kip.ft.
    expect(value(r, "governs_minimum")).toBe(true);
    expect(value(r, "base_shear")).toBe(68.8);
    expect(value(r, "calculated_base_shear")).toBe(58.98);
    expect(value(r, "level_4_f")).toBe(11.2);
    expect(value(r, "parapet_force")).toBe(1.6);
    expect(value(r, "level_4_m")).toBe(0.8);
    expect(value(r, "base_overturning_moment")).toBe(1920.8);
    expect(value(r, "directional_base_moment")).toBe(1694.42);
    expect(value(r, "minimum_base_moment")).toBe(1920.8);
    expect(r.issues.some((row) => row.severity === "warning" && row.message.includes("both load cases"))).toBe(true);
    const block = windVerticalSheetSpec({ options: windVerticalSheetOptions(input) });
    if ("refused" in block) throw new Error(block.refused);
    expect(block.citations.some((row) => row.section === "Check both cases")).toBe(true);
  });

  it("3-story office, Exposure C: per-level pressures, line loads, story forces, shears and overturning moments", () => {
    const r = run("struct.wind_vertical", OFFICE_EXP_C);
    expect([value(r, "mean_roof_height"), unit(r, "mean_roof_height")]).toEqual([42, "ft"]);
    expect([value(r, "kh"), unit(r, "kh")]).toEqual([1.0502, "ratio"]);
    expect([value(r, "qh"), unit(r, "qh")]).toEqual([35.55, "psf"]);
    expect([value(r, "p_leeward"), unit(r, "p_leeward")]).toEqual([-12.84, "psf"]);
    expect(value(r, "level_1_p_net")).toBeCloseTo(29.5, 2);
    expect(value(r, "level_2_p_net")).toBeCloseTo(31.76, 2);
    expect(value(r, "level_3_p_net")).toBeCloseTo(33.4, 2);
    expect([value(r, "level_1_w"), unit(r, "level_1_w")]).toEqual([413, "plf"]);
    expect(value(r, "level_2_w")).toBeCloseTo(444.68, 2);
    expect(value(r, "level_3_w")).toBeCloseTo(233.77, 2);
    expect([value(r, "level_1_f"), value(r, "level_2_f"), value(r, "level_3_f")]).toEqual([41.3, 44.47, 23.38]);
    expect([value(r, "level_1_v"), value(r, "level_2_v"), value(r, "level_3_v")]).toEqual([109.15, 67.84, 23.38]);
    expect([value(r, "level_1_m"), value(r, "level_2_m"), value(r, "level_3_m")]).toEqual([1277.1, 327.27, 0]);
    expect([value(r, "minimum_wall_shear"), unit(r, "minimum_wall_shear")]).toEqual([56, "kip"]);
    expect(value(r, "governs_minimum")).toBe(false);
    expect([value(r, "base_shear"), unit(r, "base_shear")]).toEqual([109.15, "kip"]);
    expect([value(r, "base_overturning_moment"), unit(r, "base_overturning_moment")]).toEqual([2805.13, "kip.ft"]);
    expect([value(r, "effective_height"), unit(r, "effective_height")]).toEqual([25.7, "ft"]);
    expect(r.citations.some((c) => c.detail === "V = 115" && c.clause === SRC)).toBe(true);
    expect(r.issues.some((i) => i.severity === "info" && i.message === WIND_VERTICAL_INPUTS_NOTE)).toBe(true);
    expect(r.issues.filter((i) => i.severity === "warning")).toEqual([]);
    expect(JSON.stringify(r).toLowerCase()).not.toContain("licensed");
  });

  it("4-story Exposure B with 4 ft roof parapet: adds parapet load at qp(h + hp) and centroid arm h_roof + hp / 2", () => {
    const r = run("struct.wind_vertical", {
      ...OFFICE_EXP_C,
      v_mph: s(130),
      exposure: exp("B"),
      width_ft: 80,
      parapet: { height_ft: 4, gcpn: s(1.5) },
      levels: [
        { name: "Level 2", elevation_ft: 12 },
        { name: "Level 3", elevation_ft: 24 },
        { name: "Level 4", elevation_ft: 36 },
        { name: "Roof", elevation_ft: 48 },
      ],
    });
    expect([value(r, "parapet_qp"), unit(r, "parapet_qp")]).toEqual([34.53, "psf"]);
    expect([value(r, "parapet_pressure"), unit(r, "parapet_pressure")]).toEqual([44.02, "psf"]);
    expect([value(r, "parapet_force"), unit(r, "parapet_force")]).toEqual([14.09, "kip"]);
    expect([value(r, "level_1_f"), value(r, "level_2_f"), value(r, "level_3_f"), value(r, "level_4_f")]).toEqual([25.47, 27.31, 29.09, 29.33]);
    expect(value(r, "level_4_m")).toBeCloseTo(28.18, 2);
    expect(value(r, "base_shear")).toBeCloseTo(111.2, 2);
    expect(value(r, "base_overturning_moment")).toBeCloseTo(3444.26, 2);
  });

  it("low-wind Exposure B building: ASCE 7-22 §27.1.5 16 psf minimum governs and updates governing forces, shears and overturning", () => {
    const r = run("struct.wind_vertical", {
      ...OFFICE_EXP_C,
      v_mph: s(95),
      exposure: exp("B"),
      width_ft: 60,
      levels: [
        { name: "Level 2", elevation_ft: 12 },
        { name: "Roof", elevation_ft: 24 },
      ],
    });
    expect(value(r, "calculated_base_shear")).toBeCloseTo(14.48, 2);
    expect(value(r, "minimum_wall_shear")).toBe(17.28);
    expect(value(r, "governs_minimum")).toBe(true);
    expect([value(r, "level_1_w"), value(r, "level_2_w")]).toEqual([192, 96]);
    expect([value(r, "level_1_f"), value(r, "level_2_f")]).toEqual([11.52, 5.76]);
    expect([value(r, "level_1_v"), value(r, "level_2_v")]).toEqual([17.28, 5.76]);
    expect([value(r, "level_1_m"), value(r, "level_2_m")]).toEqual([69.12, 0]);
    expect(value(r, "base_shear")).toBe(17.28);
    expect(value(r, "base_overturning_moment")).toBe(276.48);
    expect(value(r, "effective_height")).toBe(16);
    expect(r.issues.some((i) => i.severity === "info" && i.message.includes("§27.1.5 minimum wall load"))).toBe(true);
  });

  it("supports Exposure D, stepped per-level tributary widths, single-story buildings and conservative Ke = 1.0 warning when ke is omitted", () => {
    const { ke: _dropKe, ...withoutKe } = OFFICE_EXP_C;
    const stepped = run("struct.wind_vertical", {
      ...withoutKe,
      v_mph: s(140),
      exposure: exp("D"),
      kzt: s(1.15),
      cp_leeward: s(-0.3),
      width_ft: 120,
      levels: [
        { name: "Level 2", elevation_ft: 15 },
        { name: "Level 3", elevation_ft: 30 },
        { name: "Roof", elevation_ft: 45, width_ft: 80 },
      ],
    });
    expect(stepped.issues.some((i) => i.severity === "warning" && i.message.startsWith("Not checked: Ground elevation factor Ke"))).toBe(true);
    // Same as Case 4 divided by Ke = 0.90 => base_shear = 200.814 / 0.90 = 223.13 kip
    expect(value(stepped, "base_shear")).toBeCloseTo(223.13, 2);

    const oneStory = run("struct.wind_vertical", {
      ...OFFICE_EXP_C,
      levels: [{ name: "Roof", elevation_ft: 16 }],
    });
    expect(value(oneStory, "level_1_trib_height")).toBe(8);
    expect(value(oneStory, "level_1_m")).toBe(0);
    expect(value(oneStory, "effective_height")).toBe(16);
  });

  it("cites ASCE 7-22 equation numbers from one table", () => {
    expect(ASCE7_22_WIND_VERTICAL_EQ).toEqual({
      velocityPressure: "26.10-1",
      designPressure: "27.3-1",
      parapetPressure: "27.3-4",
    });
    const r = run("struct.wind_vertical", {
      ...OFFICE_EXP_C,
      parapet: { height_ft: 3, gcpn: s(1.5) },
    });
    const clauses = r.values.flatMap((v) => v.cite.map((c) => c.clause));
    expect(clauses).toContain("§26.10.2, Eq. 26.10-1");
    expect(clauses).toContain("§27.3.1, Eq. 27.3-1");
    expect(clauses).toContain("§27.3.4, Eq. 27.3-4");
    expect(clauses).toContain("§27.1.5");
  });

  it("refuses non-increasing elevations, negative/zero heights, invalid exposure, unsourced params, duplicate names and positive leeward Cp", () => {
    expect(refused("struct.wind_vertical", { ...OFFICE_EXP_C, v_mph: 115 })).toContain("v_mph");
    expect(refused("struct.wind_vertical", { ...OFFICE_EXP_C, exposure: { value: "A", source: SRC } })).toContain("exposure");
    expect(refused("struct.wind_vertical", { ...OFFICE_EXP_C, exposure: { value: "C", source: "" } })).toContain("Say where this value came from");
    expect(refused("struct.wind_vertical", { ...OFFICE_EXP_C, cp_leeward: s(0.5) })).toContain("cp_leeward");
    expect(refused("struct.wind_vertical", { ...OFFICE_EXP_C, levels: [] })).toContain("levels");
    expect(
      refused("struct.wind_vertical", {
        ...OFFICE_EXP_C,
        levels: [
          { name: "Level 3", elevation_ft: 28 },
          { name: "Level 2", elevation_ft: 14 },
        ],
      }),
    ).toContain("strictly greater");
    expect(
      refused("struct.wind_vertical", {
        ...OFFICE_EXP_C,
        levels: [
          { name: "Level 2", elevation_ft: 14 },
          { name: "Level 3", elevation_ft: 14 },
        ],
      }),
    ).toContain("strictly greater");
    expect(
      refused("struct.wind_vertical", {
        ...OFFICE_EXP_C,
        levels: [
          { name: "Level 2", elevation_ft: 14 },
          { name: "level 2", elevation_ft: 28 },
        ],
      }),
    ).toContain("Duplicate level name");
    expect(
      refused("struct.wind_vertical", {
        ...OFFICE_EXP_C,
        levels: [{ name: "Base", elevation_ft: 0 }],
      }),
    ).toContain("elevation_ft");
    expect(
      refused("struct.wind_vertical", {
        ...OFFICE_EXP_C,
        parapet: { height_ft: -2, gcpn: s(1.5) },
      }),
    ).toContain("parapet.height_ft");
  });
});

describe("reference cases are pinned to the calc version and pass against the real registry", () => {
  it("runs all hand-worked reference cases within tolerance", () => {
    expect(WIND_VERTICAL_CALC.references).toEqual(WIND_VERTICAL_REFERENCES);
    expect(WIND_VERTICAL_REFERENCES.length).toBeGreaterThanOrEqual(3);
    for (const ref of WIND_VERTICAL_REFERENCES) {
      expect(ref.version).toBe(WIND_VERTICAL_CALC.info.version);
      expect(ref.source.kind).toBe("hand");
      const r = run(ref.calc, ref.inputs);
      for (const [k, expVal] of Object.entries(ref.expect)) {
        const actual = value(r, k);
        if (typeof expVal.value === "number") {
          expect(typeof actual).toBe("number");
          const tol = "tol" in expVal && expVal.tol !== undefined ? expVal.tol : 1e-6;
          expect(Math.abs(Number(actual) - expVal.value)).toBeLessThanOrEqual(tol);
        } else {
          expect(actual).toBe(expVal.value);
        }
        if (expVal.unit !== undefined) expect(unit(r, k)).toBe(expVal.unit);
      }
    }
  });
});

describe("the live calculation sheet block agrees with ctx.calc and refuses bad options", () => {
  const ctx = { tables: { table: () => null }, limits: {} };
  const INPUTS = {
    v_mph: s(130),
    exposure: exp("B"),
    kd: s(0.85),
    kzt: s(1.0),
    ke: s(1.0),
    g: s(0.85),
    cp_windward: s(0.8),
    cp_leeward: s(-0.5),
    width_ft: 80,
    parapet: { height_ft: 4, gcpn: s(1.5) },
    levels: [
      { name: "Level 2", elevation_ft: 12 },
      { name: "Level 3", elevation_ft: 24 },
      { name: "Level 4", elevation_ft: 36 },
      { name: "Roof", elevation_ft: 48 },
    ],
  };

  it("evaluates qh, base shear, effective height, vertical table and parapet table matching ctx.calc", () => {
    const opts = windVerticalSheetOptions(INPUTS, "4-Story Frame");
    const spec = windVerticalSheetSpec({ options: opts });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.title).toBe("Wind vertical distribution to diaphragms (ASCE 7-22 Ch. 27) — 4-Story Frame");
    const ev = evaluateCalcSheet({ elements: {} }, spec, ctx);
    if ("refused" in ev) throw new Error(ev.refused);
    expect(ev.values.qh).toBeCloseTo(33.8, 2);
    expect(ev.values.base_shear).toBeCloseTo(111.2, 2);
    expect(ev.values.effective_height).toBeCloseTo(30.97, 2);
    const rendered = renderCalcSheet(spec, ev).text;
    expect(rendered).toContain("WIND VERTICAL DISTRIBUTION TO DIAPHRAGMS (ASCE 7-22 CH. 27) — 4-STORY FRAME");
    expect(rendered).toContain("111.2");
    expect(rendered).toContain("Roof parapet load (ASCE 7-22 27.3.4, Eq. 27.3-4)");
    expect(rendered).toContain("Eq. 26.10-1");
    expect(rendered).toContain("Eq. 27.3-1");
    expect(rendered).toContain("27.1.5");
    expect(rendered).toContain(SRC);
    expect(rendered.toLowerCase()).not.toContain("licensed");
  });

  it("handles chunked levels_json_0..N for taller buildings and omits parapet table when no parapet is supplied", () => {
    const tall = {
      ...INPUTS,
      parapet: undefined,
      levels: Array.from({ length: 12 }, (_, idx) => ({
        name: idx === 11 ? "Roof Diaphragm" : `Office Floor Level ${idx + 2}`,
        elevation_ft: (idx + 1) * 12,
        ...(idx >= 8 ? { width_ft: 60 } : {}),
      })),
    };
    const opts = windVerticalSheetOptions(tall, "12-Story Tower");
    expect(opts.levels_json).toBeUndefined();
    expect(opts.levels_json_0).toBeDefined();
    expect(opts.levels_json_1).toBeDefined();
    const spec = windVerticalSheetSpec({ options: opts });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.sections).toHaveLength(1);
    const ev = evaluateCalcSheet({ elements: {} }, spec, ctx);
    if ("refused" in ev) throw new Error(ev.refused);
    const direct = run("struct.wind_vertical", tall);
    expect(ev.values.base_shear).toBeCloseTo(Number(value(direct, "base_shear")), 1);
  });

  it("refuses unknown options, missing levels_json, conflicting chunked+plain JSON, invalid JSON and missing sources", () => {
    const opts = windVerticalSheetOptions(INPUTS);
    expect(windVerticalSheetSpec({ options: { ...opts, bogus: 1 } })).toEqual({ refused: expect.stringContaining("doesn't take bogus") });
    expect(windVerticalSheetSpec({ options: { v_mph: 115, v_mph_source: SRC } })).toEqual({ refused: expect.stringContaining("requires levels_json") });
    expect(windVerticalSheetSpec({ options: { ...opts, levels_json: "[]", levels_json_0: "[]" } })).toEqual({ refused: expect.stringContaining("not both") });
    expect(windVerticalSheetSpec({ options: { ...opts, levels_json: "{bad" } })).toEqual({ refused: expect.stringContaining("valid JSON") });
    const { v_mph_source: _drop, ...noSource } = opts;
    expect(windVerticalSheetSpec({ options: noSource })).toEqual({ refused: expect.stringContaining("v_mph.source") });
  });
});
