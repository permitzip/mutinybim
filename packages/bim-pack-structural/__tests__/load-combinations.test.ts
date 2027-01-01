// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * `struct.load_combinations` (#2318) through the real registry (`runPackCalc`)
 * with the first-party set in force, plus its live calculation sheet block
 * (`CALC_SHEET_POINT`).
 *
 * Covers ASCE/SEI 7-22 LRFD (§2.3.1 basic, §2.3.6 seismic, §12.4.3 overstrength)
 * and ASD (§2.4.1 basic, §2.4.5 seismic, §12.4.3 overstrength), ±W and ±Eh
 * reversals/uplift, companion live factor f1 (0.5 vs 1.0), strength-level snow
 * factors, vertical seismic Ev = 0.2·S_DS·D (with & without sds), redundancy
 * rho (explicit vs defaulted), fluid F & earth H factors, hand-worked reference
 * cases, live sheet block rendering, and fail-closed invalid input refusals.
 */
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { PackSet, installedFirstPartyPacks, runPackCalc } from "@permitzip/bim-pack";
import {
  LOAD_COMBINATIONS_CALC,
  LOAD_COMBINATIONS_INPUTS_NOTE,
  LOAD_COMBINATIONS_REFERENCES,
  LOAD_COMBINATIONS_SCOPE_NOTE,
  loadCombinationsSheetOptions,
  loadCombinationsSheetSpec,
  type LoadCombinationsResult,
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

describe("struct.load_combinations (ASCE 7-22 §2.3.1, §2.3.6, §2.4.1, §2.4.5, §12.4.3)", () => {
  it("evaluates gravity-controlled column (D, L, S) for both LRFD and ASD", () => {
    const r = run("struct.load_combinations", {
      method: "both",
      unit: "kip",
      loads: { D: s(100), L: s(80), S: s(40) },
      live_factor_in_companion: 0.5,
    });
    expect([value(r, "lrfd_governing_max"), unit(r, "lrfd_governing_max")]).toEqual([260, "kip"]);
    expect(value(r, "lrfd_governing_max_id")).toBe("LRFD-2-S");
    expect([value(r, "lrfd_governing_min"), unit(r, "lrfd_governing_min")]).toEqual([140, "kip"]);
    expect(value(r, "lrfd_governing_min_id")).toBe("LRFD-1");
    expect(value(r, "lrfd_has_reversal")).toBe(false);
    expect(value(r, "lrfd_overstrength_max")).toBeNull();

    expect([value(r, "asd_governing_max"), unit(r, "asd_governing_max")]).toEqual([181, "kip"]);
    expect(value(r, "asd_governing_max_id")).toBe("ASD-4-S");
    expect([value(r, "asd_governing_min"), unit(r, "asd_governing_min")]).toEqual([100, "kip"]);
    expect(value(r, "asd_governing_min_id")).toBe("ASD-1");
    expect(value(r, "asd_has_reversal")).toBe(false);
    expect(value(r, "asd_overstrength_max")).toBeNull();

    expect(r.issues.some((i) => i.severity === "info" && i.message === LOAD_COMBINATIONS_INPUTS_NOTE)).toBe(true);
    expect(r.issues.some((i) => i.severity === "info" && i.message === LOAD_COMBINATIONS_SCOPE_NOTE)).toBe(true);
    expect(r.issues.filter((i) => i.severity === "warning")).toEqual([]);
    expect(JSON.stringify(r).toLowerCase()).not.toContain("licensed");
  });

  it("evaluates wind uplift reversal (0.9D - 1.0W and 0.6D - 0.6W) and respects reversible_wind: false", () => {
    const rev = run("struct.load_combinations", {
      method: "both",
      unit: "kip",
      loads: { D: s(10), Lr: s(12), W: s(25) },
      reversible_wind: true,
    });
    expect(value(rev, "lrfd_governing_max")).toBeCloseTo(43.7, 2);
    expect(value(rev, "lrfd_governing_min")).toBeCloseTo(-16, 2);
    expect(value(rev, "lrfd_governing_min_id")).toBe("LRFD-5-W-");
    expect(value(rev, "lrfd_has_reversal")).toBe(true);
    expect(value(rev, "asd_governing_max")).toBeCloseTo(30.25, 2);
    expect(value(rev, "asd_governing_min")).toBeCloseTo(-9, 2);
    expect(value(rev, "asd_governing_min_id")).toBe("ASD-7-W-");
    expect(value(rev, "asd_has_reversal")).toBe(true);

    const oneWay = run("struct.load_combinations", {
      method: "LRFD",
      unit: "kip",
      loads: { D: s(10), Lr: s(12), W: s(-25) },
      reversible_wind: false,
    });
    const detail = oneWay.detail as LoadCombinationsResult;
    expect(detail.asd).toBeNull();
    expect(detail.lrfd?.combinations.some((c) => c.id.includes("W-"))).toBe(false);
    expect(value(oneWay, "lrfd_governing_min")).toBeCloseTo(-16, 2);
    expect(value(oneWay, "lrfd_governing_max")).toBeCloseTo(18.7, 2);
    expect(value(oneWay, "lrfd_has_reversal")).toBe(true);
  });

  it("evaluates seismic basic (§2.3.6 / §2.4.5) and separate overstrength (§12.4.3) envelopes", () => {
    const r = run("struct.load_combinations", {
      method: "both",
      unit: "kip",
      loads: { D: s(50), L: s(20), S: s(20), Eh: s(60) },
      live_factor_in_companion: 0.5,
      snow_factor_in_seismic: 0.15,
      sds: s(1.0),
      rho: s(1.3),
      omega0: s(3.0),
    });
    expect(value(r, "lrfd_governing_max")).toBe(161);
    expect(value(r, "lrfd_governing_max_id")).toBe("LRFD-6-Eh+");
    expect(value(r, "lrfd_governing_min")).toBe(-43);
    expect(value(r, "lrfd_governing_min_id")).toBe("LRFD-7-Eh-");
    expect(value(r, "lrfd_has_reversal")).toBe(true);
    expect(value(r, "lrfd_overstrength_max")).toBe(263);
    expect(value(r, "lrfd_overstrength_min")).toBe(-145);

    expect(value(r, "asd_governing_max")).toBe(113.2);
    expect(value(r, "asd_governing_max_id")).toBe("ASD-9-Eh+");
    expect(value(r, "asd_governing_min")).toBe(-31.6);
    expect(value(r, "asd_governing_min_id")).toBe("ASD-10-Eh-");
    expect(value(r, "asd_has_reversal")).toBe(true);
    expect(value(r, "asd_overstrength_max")).toBe(183);
    expect(value(r, "asd_overstrength_min")).toBe(-103);

    const detail = r.detail as LoadCombinationsResult;
    expect(detail.evIncluded).toBe(true);
    expect(detail.rhoDefaulted).toBe(false);
    expect(detail.lrfd?.overstrengthEnvelope?.governingMax.id).toBe("LRFD-6O-Eh+");
    expect(detail.lrfd?.overstrengthEnvelope?.governingMin.id).toBe("LRFD-7O-Eh-");
    expect(detail.asd?.overstrengthEnvelope?.governingMax.id).toBe("ASD-8O-Eh+");
    expect(detail.asd?.overstrengthEnvelope?.governingMin.id).toBe("ASD-10O-Eh-");
    expect(r.issues.filter((i) => i.severity === "warning")).toEqual([]);
  });

  it("requires a sourced seismic acceleration and distinguishes an explicit zero", () => {
    for (const method of ["LRFD", "ASD", "both"]) {
      expect(refused("struct.load_combinations", { method, unit: "kip", loads: { D: s(50), Eh: s(60) } })).toContain("Supply sds");
    }
    const r = run("struct.load_combinations", {
      method: "both",
      unit: "kip",
      loads: { D: s(50), Eh: s(60) },
      sds: s(0),
    });
    const detail = r.detail as LoadCombinationsResult;
    expect(detail.evIncluded).toBe(true);
    expect(detail.sds).toBe(0);
    expect(detail.rho).toBe(1);
    expect(detail.rhoDefaulted).toBe(true);
    expect(detail.omega0).toBeNull();
    // With explicit S_DS = 0, LRFD-6 uses 1.2D + 1.0Eh = 120; LRFD-7 uses 0.9D - 1.0Eh = -15.
    expect(value(r, "lrfd_governing_max")).toBe(120);
    expect(value(r, "lrfd_governing_min")).toBe(-15);
    expect(value(r, "lrfd_overstrength_max")).toBeNull();
    // ASD-8 uses 1.0D + 0.7Eh = 92; ASD-10 uses 0.6D - 0.7Eh = -12.
    expect(value(r, "asd_governing_max")).toBe(92);
    expect(value(r, "asd_governing_min")).toBe(-12);

    const warnings = r.issues.filter((i) => i.severity === "warning").map((i) => i.message);
    expect(warnings.some((w) => w.startsWith("Not checked: sds"))).toBe(false);
    expect(warnings.some((w) => w.startsWith("Not checked: redundancy factor rho was not given"))).toBe(true);
    expect(warnings.some((w) => w.startsWith("Not checked: omega0 was not given"))).toBe(true);
  });

  it("distinguishes live_factor_in_companion (0.5 vs 1.0) and snow_factor_in_seismic (0.15 vs 0.7)", () => {
    const f1Half = run("struct.load_combinations", {
      method: "LRFD",
      unit: "kip.ft",
      loads: { D: s(30), L: s(100), W: s(40) },
      live_factor_in_companion: 0.5,
    });
    const f1One = run("struct.load_combinations", {
      method: "LRFD",
      unit: "kip.ft",
      loads: { D: s(30), L: s(100), W: s(40) },
      live_factor_in_companion: 1,
    });
    const full = run("struct.load_combinations", { method: "LRFD", unit: "kip.ft", loads: { D: s(30), L: s(100), W: s(40) } });
    expect((full.detail as LoadCombinationsResult).liveFactorInCompanion).toBe(1);
    const dHalf = (f1Half.detail as LoadCombinationsResult).lrfd!.combinations.find((c) => c.id === "LRFD-4-W+")!;
    const dOne = (f1One.detail as LoadCombinationsResult).lrfd!.combinations.find((c) => c.id === "LRFD-4-W+")!;
    expect(dHalf.value).toBe(126); // 1.2(30) + 1.0(40) + 0.5(100) = 126
    expect(dOne.value).toBe(176); // 1.2(30) + 1.0(40) + 1.0(100) = 176

    const snow07 = run("struct.load_combinations", {
      method: "both",
      unit: "kip",
      loads: { D: s(40), S: s(100), Eh: s(20) },
      snow_factor_in_seismic: 0.7,
      sds: s(0.5),
      rho: s(1.0),
    });
    const lrfd6 = (snow07.detail as LoadCombinationsResult).lrfd!.combinations.find((c) => c.id === "LRFD-6-Eh+")!;
    // (1.2 + 0.1)*40 + 1.0*20 + 0.7*100 = 52 + 20 + 70 = 142
    expect(lrfd6.value).toBe(142);
    const asd9 = (snow07.detail as LoadCombinationsResult).asd!.combinations.find((c) => c.id === "ASD-9-Eh+")!;
    // (1.0 + 0.0525)*40 + 0.525*20 + 0.525*100 = 42.1 + 10.5 + 52.5 = 105.1
    expect(asd9.value).toBeCloseTo(105.1, 2);
  });

  it("handles Fluid F, Rain R, and Lateral Earth H with custom earth_factor including non-permanent min: 0", () => {
    const r = run("struct.load_combinations", {
      method: "both",
      unit: "kN.m",
      loads: { D: s(20), R: s(15), F: s(5), H: s(30) },
      earth_factor: { max: 1.6, min: 0 },
    });
    const detail = r.detail as LoadCombinationsResult;
    // LRFD-3-R-Hmax: 1.2(20) + 1.6(15) + 1.2(5) + 1.6(30) = 24 + 24 + 6 + 48 = 102
    expect(value(r, "lrfd_governing_max")).toBe(102);
    // LRFD-1-Hmin (min: 0 drops H): 1.4(20) + 1.4(5) = 35
    expect(value(r, "lrfd_governing_min")).toBe(35);
    expect(detail.lrfd?.combinations.some((c) => c.id === "LRFD-1-Hmin" && c.value === 35)).toBe(true);
    // ASD-3-R-Hmax: 20 + 15 + 5 + 1.6(30) = 88 (explicit override max 1.6)
    expect(value(r, "asd_governing_max")).toBe(88);
    // ASD-1-Hmin: 20 + 5 = 25
    expect(value(r, "asd_governing_min")).toBe(25);

    // Only H present still evaluates cleanly without empty envelope.
    const onlyH = run("struct.load_combinations", {
      method: "ASD",
      unit: "plf",
      loads: { H: s(50) },
    });
    expect(value(onlyH, "asd_governing_max")).toBe(50);
    expect(value(onlyH, "asd_governing_min")).toBe(30);

    // Unit aliases ("lb", "kip-ft", "kN-m") and custom unit strings work cleanly through CalcRegistry.
    const lbRun = run("struct.load_combinations", { method: "LRFD", unit: "lb", loads: { D: s(1000) } });
    expect([value(lbRun, "lrfd_governing_max"), unit(lbRun, "lrfd_governing_max")]).toEqual([1400, "lb"]);
    const kipFtRun = run("struct.load_combinations", { method: "LRFD", unit: "kip-ft", loads: { D: s(10) } });
    expect([value(kipFtRun, "lrfd_governing_max"), unit(kipFtRun, "lrfd_governing_max")]).toEqual([14, "kip.ft"]);
    const customRun = run("struct.load_combinations", { method: "LRFD", unit: "tonf", loads: { D: s(10) } });
    expect([value(customRun, "lrfd_governing_max"), unit(customRun, "lrfd_governing_max")]).toEqual([14, null]);
  });

  it("refuses invalid, empty, bare-number, or contradictory inputs fail-closed", () => {
    expect(refused("struct.load_combinations", { unit: "kip", loads: {} })).toContain("at least one named load effect");
    expect(refused("struct.load_combinations", { unit: "", loads: { D: s(10) } })).toContain("unit");
    expect(refused("struct.load_combinations", { unit: "kip", loads: { D: 10 } })).toContain("loads.D");
    expect(refused("struct.load_combinations", { unit: "kip", loads: { D: { value: 10, source: "" } } })).toContain("Say where this value came from");
    expect(refused("struct.load_combinations", { unit: "kip", loads: { D: s(10) }, sds: s(0.8) })).toContain("Supply loads.Eh");
    expect(refused("struct.load_combinations", { unit: "kip", loads: { D: s(10) }, rho: s(1.3) })).toContain("Supply loads.Eh");
    expect(refused("struct.load_combinations", { unit: "kip", loads: { D: s(10) }, omega0: s(3.0) })).toContain("Supply loads.Eh");
    expect(refused("struct.load_combinations", { unit: "kip", loads: { D: s(10), Eh: s(20) }, rho: s(1.2) })).toContain("1.0 or 1.3");
    expect(refused("struct.load_combinations", { unit: "kip", loads: { D: s(10), Eh: s(20) }, omega0: s(0.8) })).toContain("omega0");
    expect(refused("struct.load_combinations", { unit: "kip", loads: { D: s(10) }, earth_factor: { max: 1.6, min: 0.9 } })).toContain("Supply loads.H");
    expect(refused("struct.load_combinations", { unit: "kip", loads: { H: s(10) }, earth_factor: { max: 0.5, min: 0.9 } })).toContain("cannot exceed");
  });
});

describe("reference cases are pinned to the calc version and pass against the real registry", () => {
  it("runs all hand-worked ASCE 7-22 reference cases within tolerance", () => {
    expect(LOAD_COMBINATIONS_CALC.references).toEqual(LOAD_COMBINATIONS_REFERENCES);
    expect(LOAD_COMBINATIONS_REFERENCES.length).toBeGreaterThanOrEqual(3);
    for (const ref of LOAD_COMBINATIONS_REFERENCES) {
      expect(ref.version).toBe(LOAD_COMBINATIONS_CALC.info.version);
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

describe("the live calculation sheet block agrees with ctx.calc and refuses bad options", () => {
  const ctx = { tables: { table: () => null }, limits: {} };
  const SEISMIC_INPUT = {
    method: "both" as const,
    unit: "kip",
    loads: { D: s(50), L: s(20), S: s(20), Eh: s(60) },
    live_factor_in_companion: 0.5 as const,
    snow_factor_in_seismic: 0.15 as const,
    sds: s(1.0),
    rho: s(1.3),
    omega0: s(3.0),
  };

  it("evaluates governing LRFD, ASD and overstrength envelopes live matching ctx.calc", () => {
    const opts = loadCombinationsSheetOptions(SEISMIC_INPUT, "SW-1 Chord");
    const spec = loadCombinationsSheetSpec({ options: opts });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.title).toBe("ASCE 7-22 load combinations (LRFD & ASD) — SW-1 Chord");
    const ev = evaluateCalcSheet({ elements: {} }, spec, ctx);
    if ("refused" in ev) throw new Error(ev.refused);
    expect(ev.values.lrfd_governing_max).toBeCloseTo(161, 2);
    expect(ev.values.lrfd_governing_min).toBeCloseTo(-43, 2);
    expect(ev.values.lrfd_overstrength_max).toBeCloseTo(263, 2);
    expect(ev.values.lrfd_overstrength_min).toBeCloseTo(-145, 2);
    expect(ev.values.asd_governing_max).toBeCloseTo(113.2, 2);
    expect(ev.values.asd_governing_min).toBeCloseTo(-31.6, 2);
    expect(ev.values.asd_overstrength_max).toBeCloseTo(183, 2);
    expect(ev.values.asd_overstrength_min).toBeCloseTo(-103, 2);

    const rendered = renderCalcSheet(spec, ev).text;
    expect(rendered).toContain("ASCE 7-22 LOAD COMBINATIONS (LRFD & ASD) — SW-1 CHORD");
    expect(rendered).toContain("Controlling load combination envelope");
    expect(rendered).toContain("LRFD-6-Eh+");
    expect(rendered).toContain("ASD-10-Eh-");
    expect(rendered).toContain("Omega_0 = 3");
    expect(rendered).toContain(SRC);
    expect(rendered.toLowerCase()).not.toContain("licensed");
  });

  it("requires seismic data in ASD sheets and reports omitted overstrength", () => {
    const opts = loadCombinationsSheetOptions({
      method: "ASD",
      unit: "kip",
      loads: { D: s(40), Eh: s(30) },
    });
    expect(loadCombinationsSheetSpec({ options: opts })).toMatchObject({ refused: expect.stringContaining("Supply sds") });
    const spec = loadCombinationsSheetSpec({ options: { ...opts, sds: 1, sds_source: "Test design spectrum" } });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.result.key).toBe("asd_governing_max");
    expect(spec.citations.some((c) => c.note?.includes("Vertical seismic Ev ="))).toBe(true);
    expect(spec.citations.some((c) => c.note?.includes("Not checked: omega0 omitted"))).toBe(true);
    const ev = evaluateCalcSheet({ elements: {} }, spec, ctx);
    if ("refused" in ev) throw new Error(ev.refused);
    expect(ev.values.asd_governing_max).toBeCloseTo(66.6, 2); // 1.14*40 + 0.7*30
    expect(ev.values.asd_governing_min).toBeCloseTo(-2.6, 2); // 0.46*40 - 0.7*30
  });

  it("refuses unknown options, missing unit, missing loads and missing sources", () => {
    const opts = loadCombinationsSheetOptions(SEISMIC_INPUT);
    expect(loadCombinationsSheetSpec({ options: { ...opts, bogus: 1 } })).toEqual({ refused: expect.stringContaining("doesn't take bogus") });
    const { unit: _dropUnit, ...noUnit } = opts;
    expect(loadCombinationsSheetSpec({ options: noUnit })).toEqual({ refused: expect.stringContaining("unit") });
    const { D_source: _dropSrc, ...noSource } = opts;
    expect(loadCombinationsSheetSpec({ options: noSource })).toEqual({ refused: expect.stringContaining("loads.D.source") });
    expect(loadCombinationsSheetSpec({ options: { unit: "kip" } })).toEqual({ refused: expect.stringContaining("at least one named load effect") });
  });
});
