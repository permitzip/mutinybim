// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * `struct.anchor_bolt_aci318` (#76) through the real registry (`runPackCalc`)
 * with the first-party set in force, plus its live calculation sheet block
 * (`CALC_SHEET_POINT`).
 *
 * Covers ACI 318-19 Chapter 17 cast-in-place headed anchor bolts & rectangular
 * groups: steel tension (§17.6.1), concrete tension breakout (§17.6.2,
 * §17.6.2.1.2 narrow-section h'_ef, §17.6.2.2.3 deep embedment), pullout
 * (§17.6.3), side-face blowout single & group (§17.6.4), steel shear with
 * grout pad (§17.7.1), concrete shear breakout with narrow/thin c'_a1 &
 * psi_c,V options (§17.7.2), concrete pryout (§17.7.3), seismic 0.75 factor
 * (§17.10.5.4), f'c > 10,000 psi cap (§17.3.1), tension-shear interaction
 * independent/trilinear/5-3 (§17.8), fail-closed validation, all 4 pinned
 * reference cases, and live sheet block rendering + pipe sanitization.
 */
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { PackSet, installedFirstPartyPacks, runPackCalc } from "@permitzip/bim-pack";
import {
  ACI_318_19_ANCHOR_EQ,
  ACI_ANCHOR_BOLT_CALC,
  ACI_ANCHOR_BOLT_EXAMPLE,
  ACI_ANCHOR_BOLT_REFERENCES,
  ACI_ANCHOR_BOLT_SCOPE_NOTE,
  aciAnchorBoltSheetOptions,
  aciAnchorBoltSheetSpec,
  type AciAnchorBoltInput,
  type AciAnchorBoltResult,
} from "../src";

const SET = PackSet.create([...installedFirstPartyPacks()]);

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

describe("struct.anchor_bolt_aci318 (ACI 318-19 Chapter 17)", () => {
  it("4-bolt (2×2) 3/4 in F1554 Gr. 36 base-plate group in cracked 4,000 psi concrete: hand check", () => {
    const r = run("struct.anchor_bolt_aci318", ACI_ANCHOR_BOLT_EXAMPLE);
    expect([value(r, "anchor_count"), unit(r, "anchor_count")]).toEqual([4, null]);
    expect([value(r, "a_se_n_in2"), unit(r, "a_se_n_in2")]).toEqual([0.3345, "in2"]);
    expect([value(r, "a_brg_in2"), unit(r, "a_brg_in2")]).toEqual([0.9114, "in2"]);
    expect(value(r, "phi_n_sa_kip")).toBeCloseTo(58.196, 2);
    expect(value(r, "a_nco_in2")).toBe(900);
    expect(value(r, "a_nc_in2")).toBe(1444);
    expect(value(r, "n_b_kip")).toBeCloseTo(48.0, 2);
    expect(value(r, "phi_n_cbg_kip")).toBeCloseTo(53.909, 2);
    expect(value(r, "phi_n_pn_kip")).toBeCloseTo(81.659, 2);
    expect(value(r, "side_face_blowout_status")).toBe("not_applicable");
    expect(value(r, "phi_n_sbg_kip")).toBeNull();
    expect(value(r, "governing_tension_mode")).toBe("concrete_breakout_tension");
    expect(value(r, "tension_utilization")).toBeCloseTo(0.4637, 3);

    expect(value(r, "phi_v_sa_kip")).toBeCloseTo(30.262, 2);
    expect(value(r, "a_vco_in2")).toBe(1012.5);
    expect(value(r, "a_vc_in2")).toBe(819);
    expect(value(r, "v_b_kip")).toBeCloseTo(33.068, 2);
    expect(value(r, "psi_ed_v")).toBe(0.9);
    expect(value(r, "psi_h_v")).toBeCloseTo(1.118, 3);
    expect(value(r, "phi_v_cbg_kip")).toBeCloseTo(18.841, 2);
    expect(value(r, "k_cp")).toBe(2);
    expect(value(r, "phi_v_cpg_kip")).toBeCloseTo(107.819, 2);
    expect(value(r, "governing_shear_mode")).toBe("concrete_breakout_shear");
    expect(value(r, "shear_utilization")).toBeCloseTo(0.5308, 3);

    expect(value(r, "interaction_applies")).toBe(true);
    expect(value(r, "trilinear_sum")).toBeCloseTo(0.9945, 3);
    expect(value(r, "trilinear_utilization")).toBeCloseTo(0.8288, 3);
    expect(value(r, "power_5_3_value")).toBeCloseTo(0.6258, 3);
    expect(value(r, "overall_utilization")).toBeCloseTo(0.8288, 3);
    expect(value(r, "passes")).toBe(true);
    expect(r.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(r.issues.some((i) => i.message === ACI_ANCHOR_BOLT_SCOPE_NOTE)).toBe(true);
  });

  it("handles Condition A vs Condition B phi factors, edge reinforcement psi_c,V options, and independent <= 0.20 interaction", () => {
    const condB = run("struct.anchor_bolt_aci318", {
      ...ACI_ANCHOR_BOLT_EXAMPLE,
      condition: "B",
      edge_reinforcement: "none",
      n_ua_kip: 40,
      v_ua_kip: 2, // r_V = 2 / 18.841 = 0.106 <= 0.20 -> independent check!
    });
    const condA = run("struct.anchor_bolt_aci318", {
      ...ACI_ANCHOR_BOLT_EXAMPLE,
      condition: "A",
      edge_reinforcement: "bar4_plus",
      n_ua_kip: 40,
      v_ua_kip: 2,
    });
    const condAStirrups = run("struct.anchor_bolt_aci318", {
      ...ACI_ANCHOR_BOLT_EXAMPLE,
      condition: "A",
      edge_reinforcement: "bar4_stirrups_4in",
      n_ua_kip: 40,
      v_ua_kip: 2,
    });
    expect(value(condB, "interaction_applies")).toBe(false);
    expect(value(condB, "overall_utilization")).toBeCloseTo(Number(value(condB, "tension_utilization")), 4);
    expect(Number(value(condA, "phi_n_cbg_kip")) / Number(value(condB, "phi_n_cbg_kip"))).toBeCloseTo(0.75 / 0.7, 4);
    expect(value(condB, "psi_c_v")).toBe(1.0);
    expect(value(condA, "psi_c_v")).toBe(1.2);
    expect(value(condAStirrups, "psi_c_v")).toBe(1.4);
    expect(Number(value(condA, "phi_v_cbg_kip")) / Number(value(condB, "phi_v_cbg_kip"))).toBeCloseTo((0.75 * 1.2) / (0.7 * 1.0), 4);
  });

  it("handles group side-face blowout (§17.6.4.2), shallow pryout k_cp = 1.0 (§17.7.3), and narrow/thin shear c'_a1 (§17.7.2.1.2)", () => {
    // Group side-face blowout: 1x2 along edge at c_a1 = 4 in, sy = 8 in < 6*4 = 24 in, h_ef = 14 > 2.5*4 = 10 in
    const grpBlowout = run("struct.anchor_bolt_aci318", {
      steel_grade: "F1554-55",
      d_a_in: 1.0,
      a_brg_in2: 1.2,
      nx: 1,
      ny: 2,
      sy_in: 8,
      h_ef_in: 14,
      h_a_in: 24,
      c_a1_in: 4,
      c_a2_in: 18,
      fc_psi: 4000,
      n_ua_kip: 20,
      v_ua_kip: 2,
    });
    const detail = grpBlowout.detail as AciAnchorBoltResult;
    // N_sb_basic = 160 * 4 * sqrt(1.2) * sqrt(4000) / 1000 = 44.3407 kip
    // N_sbg = (1 + 8 / 24) * N_sb_basic = 1.33333 * 44.3407 = 59.1209 kip => phi = 0.70 * 59.1209 = 41.385 kip
    expect(detail.sideFaceBlowoutStatus).toBe("applicable");
    expect(detail.phiNSbgKip).toBeCloseTo(0.7 * (1 + 8 / 24) * ((160 * 4 * Math.sqrt(1.2) * Math.sqrt(4000)) / 1000), 2);

    // Shallow embedment h_ef = 2.0 in < 2.5 in => k_cp = 1.0
    const shallow = run("struct.anchor_bolt_aci318", {
      steel_grade: "A307",
      d_a_in: 0.375,
      h_ef_in: 2.0,
      h_a_in: 6.0,
      c_a1_in: 6.0,
      c_a2_in: 6.0,
      fc_psi: 4000,
      n_ua_kip: 1,
      v_ua_kip: 1,
    });
    expect(value(shallow, "k_cp")).toBe(1);

    // Narrow/thin shear member (§17.7.2.1.2): c_a1 = 10 in (1.5 c_a1 = 15), c_a2 = 6, c_a2_neg = 6, h_a = 9 (< 15) => c'_a1 = max(6/1.5, 9/1.5) = 6.0 in
    const narrowShear = run("struct.anchor_bolt_aci318", {
      steel_grade: "A193-B7",
      d_a_in: 0.75,
      h_ef_in: 6.0,
      h_a_in: 9.0,
      c_a1_in: 10.0,
      c_a2_in: 6.0,
      c_a2_neg_in: 6.0,
      fc_psi: 4000,
      n_ua_kip: 5,
      v_ua_kip: 2,
    });
    const narrowDetail = narrowShear.detail as AciAnchorBoltResult;
    expect(narrowDetail.narrowShearReduced).toBe(true);
    expect(narrowDetail.cA1ShearEffIn).toBeCloseTo(6.0, 4);
    expect(narrowShear.issues.some((i) => i.message.includes("17.7.2.1.2"))).toBe(true);
  });

  it("loads the critical anchor, the adjacent row and the opposite corner independently", () => {
    const inputs = { ...ACI_ANCHOR_BOLT_EXAMPLE, nx: 2, ny: 2, sx_in: 6, sy_in: 6, c_a1_in: 2, h_ef_in: 8, n_ua_kip: 2, v_ua_kip: 0 };
    const solve = (ex: number, ey: number) => run("struct.anchor_bolt_aci318", { ...inputs, e_nx_in: ex, e_ny_in: ey }).detail as AciAnchorBoltResult;
    const central = solve(0, 0);
    const eccentric = solve(1.5, 0.75);
    expect(eccentric.peakTensionKip).toBeCloseTo(0.875);
    expect(eccentric.phiNSaKip).toBeCloseTo(central.phiNSaKip / 1.75);
    expect(eccentric.phiNPnKip).toBeCloseTo(central.phiNPnKip / 1.75);
    expect(eccentric.phiNSbgKip).toBeCloseTo(Number(central.phiNSbgKip) / 1.5);
    expect(solve(3, 1.5).status).toBe("INCOMPLETE");
  });

  it("emits explicit seismic, f'c cap, narrow h'_ef, spacing, and failure diagnostics", () => {
    const seismicRun = run("struct.anchor_bolt_aci318", ACI_ANCHOR_BOLT_REFERENCES[2]!.inputs);
    expect(seismicRun.issues.some((i) => i.severity === "warning" && i.message.includes("17.10.5.4"))).toBe(true);
    expect(seismicRun.issues.some((i) => i.severity === "warning" && i.message.includes("17.3.1"))).toBe(true);
    expect(seismicRun.issues.some((i) => i.severity === "info" && i.message.includes("17.6.2.1.2"))).toBe(true);

    const failRun = run("struct.anchor_bolt_aci318", ACI_ANCHOR_BOLT_REFERENCES[3]!.inputs);
    expect(value(failRun, "passes")).toBe(false);
    expect(failRun.issues.some((i) => i.severity === "error" && i.message.includes("trilinear limit"))).toBe(true);

    const tightSpacing = run("struct.anchor_bolt_aci318", { ...ACI_ANCHOR_BOLT_EXAMPLE, sx_in: 2.5 });
    expect(tightSpacing.issues.some((i) => i.severity === "warning" && i.message.includes("4 d_a"))).toBe(true);
  });

  it("cites ACI 318-19 Chapter 17 clauses from one table", () => {
    expect(ACI_318_19_ANCHOR_EQ.interaction).toBe("§17.8, Eq. 17.8.3");
    const r = run("struct.anchor_bolt_aci318", ACI_ANCHOR_BOLT_EXAMPLE);
    const clauses = r.values.flatMap((v) => v.cite.map((c) => c.clause));
    expect(clauses).toContain(ACI_318_19_ANCHOR_EQ.steelTension);
    expect(clauses).toContain(ACI_318_19_ANCHOR_EQ.breakoutTension);
    expect(clauses).toContain(ACI_318_19_ANCHOR_EQ.pullout);
    expect(clauses).toContain(ACI_318_19_ANCHOR_EQ.steelShear);
    expect(clauses).toContain(ACI_318_19_ANCHOR_EQ.breakoutShear);
    expect(clauses).toContain(ACI_318_19_ANCHOR_EQ.pryout);
    expect(clauses).toContain(ACI_318_19_ANCHOR_EQ.interaction);
  });

  it("refuses invalid geometry, missing spacings, non-standard diameter without A_se, missing steel strengths, and bad n_shear", () => {
    expect(refused("struct.anchor_bolt_aci318", { ...ACI_ANCHOR_BOLT_EXAMPLE, h_ef_in: 18, h_a_in: 18 })).toContain("strictly less");
    expect(refused("struct.anchor_bolt_aci318", { ...ACI_ANCHOR_BOLT_EXAMPLE, h_ef_in: 26, h_a_in: 36 })).toContain("h_ef_in");
    expect(refused("struct.anchor_bolt_aci318", { ...ACI_ANCHOR_BOLT_EXAMPLE, nx: 2, sx_in: undefined })).toContain("sx_in is required");
    expect(refused("struct.anchor_bolt_aci318", { ...ACI_ANCHOR_BOLT_EXAMPLE, nx: 1, sx_in: 8 })).toContain("Omit sx_in");
    expect(refused("struct.anchor_bolt_aci318", { ...ACI_ANCHOR_BOLT_EXAMPLE, n_shear: 5 })).toContain("n_shear");
    expect(refused("struct.anchor_bolt_aci318", { ...ACI_ANCHOR_BOLT_EXAMPLE, d_a_in: 0.8 })).toContain("Non-standard diameter");
    expect(refused("struct.anchor_bolt_aci318", { ...ACI_ANCHOR_BOLT_EXAMPLE, steel_grade: undefined })).toContain("f_uta_ksi");
    expect(refused("struct.anchor_bolt_aci318", { ...ACI_ANCHOR_BOLT_EXAMPLE, nx: 1, sx_in: undefined, e_nx_in: 1 })).toContain("e_nx_in requires nx > 1");
  });
});

describe("reference cases are pinned to version 1.0.0 and pass against the real registry", () => {
  it("runs all 4 hand-worked reference cases within tolerance", () => {
    expect(ACI_ANCHOR_BOLT_CALC.references).toEqual(ACI_ANCHOR_BOLT_REFERENCES);
    expect(ACI_ANCHOR_BOLT_REFERENCES).toHaveLength(4);
    for (const ref of ACI_ANCHOR_BOLT_REFERENCES) {
      expect(ref.version).toBe(ACI_ANCHOR_BOLT_CALC.info.version);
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

describe("the live calculation sheet block agrees with ctx.calc, sanitizes pipes, and refuses bad options", () => {
  const ctx = { tables: { table: () => null }, limits: {} };

  it("evaluates and renders tension, shear and interaction tables matching ctx.calc", () => {
    const opts = aciAnchorBoltSheetOptions(ACI_ANCHOR_BOLT_EXAMPLE, "BP-1 | Grid A-1");
    const spec = aciAnchorBoltSheetSpec({ options: opts });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.title).toBe("Concrete Anchor Bolt Design (ACI 318-19 Ch. 17) — BP-1 / Grid A-1");
    expect(spec.title).not.toContain("|");

    const ev = evaluateCalcSheet({ elements: {} }, spec, ctx);
    if ("refused" in ev) throw new Error(ev.refused);
    expect(ev.values.tension_ratio).toBeCloseTo(0.4637, 3);
    expect(ev.values.shear_ratio).toBeCloseTo(0.5308, 3);
    expect(ev.values.governing_util).toBeCloseTo(0.8288, 3);

    const rendered = renderCalcSheet(spec, ev).text;
    expect(rendered).toContain("CONCRETE ANCHOR BOLT DESIGN");
    expect(rendered).toContain("Tension Limit States");
    expect(rendered).toContain("Shear Limit States");
    expect(rendered).toContain("Combined Tension-Shear Interaction");
    expect(rendered).toContain("PASS");
  });

  it("renders FAIL and seismic/cap citations accurately on the live sheet block", () => {
    const seismicSpec = aciAnchorBoltSheetSpec({
      options: aciAnchorBoltSheetOptions(ACI_ANCHOR_BOLT_REFERENCES[2]!.inputs as AciAnchorBoltInput, "SDC-D"),
    });
    if ("refused" in seismicSpec) throw new Error(seismicSpec.refused);
    expect(seismicSpec.citations.some((c) => c.section.includes("17.10.5.4"))).toBe(true);
    expect(seismicSpec.citations.some((c) => c.section.includes("17.3.1"))).toBe(true);

    const failSpec = aciAnchorBoltSheetSpec({
      options: aciAnchorBoltSheetOptions(ACI_ANCHOR_BOLT_REFERENCES[3]!.inputs as AciAnchorBoltInput, "FAIL-CASE"),
    });
    if ("refused" in failSpec) throw new Error(failSpec.refused);
    const ev = evaluateCalcSheet({ elements: {} }, failSpec, ctx);
    if ("refused" in ev) throw new Error(ev.refused);
    expect(ev.values.governing_util).toBeCloseTo(1.3393, 3);
    expect(renderCalcSheet(failSpec, ev).text).toContain("FAIL");
  });

  it("refuses unknown options and incomplete options", () => {
    const opts = aciAnchorBoltSheetOptions(ACI_ANCHOR_BOLT_EXAMPLE);
    expect(aciAnchorBoltSheetSpec({ options: { ...opts, bogusOpt: 1 } })).toEqual({ refused: expect.stringContaining("doesn't take bogusOpt") });
    expect(aciAnchorBoltSheetSpec({ options: { d_a_in: 0.75 } })).toEqual({ refused: expect.stringContaining("aren't complete") });
  });
});
