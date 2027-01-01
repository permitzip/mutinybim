/**
 * @jest-environment node
 *
 * `struct.composite_steel_beam` (AISC 360-22 Chapter I, LRFD):
 * tests through the real calc registry (`CALC_POINT`) and live calculation
 * sheet template (`CALC_SHEET_POINT`).
 */
import { CalcSheetSession } from "@permitzip/bim-kernel/calc-sheets";
import { PackSet, installedFirstPartyPacks, runPackCalc } from "@permitzip/bim-pack";
import {
  COMPOSITE_STEEL_BEAM_CALC_ID,
  COMPOSITE_STEEL_BEAM_CALC_VERSION,
  COMPOSITE_STEEL_BEAM_REFERENCES,
  COMPOSITE_STEEL_BEAM_SHEET,
  compositeSteelBeamInputsFromOptions,
  compositeSteelBeamSheetSpec,
} from "../src";

const SET = PackSet.create([...installedFirstPartyPacks()]);

function run(inputs: Record<string, unknown>) {
  const res = runPackCalc(SET, { calc: COMPOSITE_STEEL_BEAM_CALC_ID, inputs });
  if (!res.ok) throw new Error(res.reason);
  return res.run;
}

function refused(inputs: Record<string, unknown>): string {
  const res = runPackCalc(SET, { calc: COMPOSITE_STEEL_BEAM_CALC_ID, inputs });
  if (res.ok) throw new Error("Expected refusal, but calc succeeded.");
  return res.reason;
}

function val(runResult: ReturnType<typeof run>, key: string) {
  return runResult.values.find((v) => v.key === key)?.value;
}

const SOLID_BASE = {
  section: "W16X26",
  span_ft: 30,
  beam_spacing_ft: 10,
  fy_ksi: 50,
  fc_ksi: 4.0,
  wc_pcf: 145,
  slab_depth_in: 4.5,
  deck_orientation: "solid_slab" as const,
  stud_diameter_in: 0.75,
  stud_fu_ksi: 65,
  studs_per_half_span: 20,
  dead_construction_plf: 600,
  construction_deflection_limit: 240,
  construction_live_plf: 200,
  superimposed_dead_plf: 150,
  live_plf: 800,
};

describe("struct.composite_steel_beam (AISC 360-22 Chapter I)", () => {
  it("runs all 4 pinned hand-worked reference cases with zero mismatches", () => {
    expect(COMPOSITE_STEEL_BEAM_REFERENCES).toHaveLength(4);
    for (const ref of COMPOSITE_STEEL_BEAM_REFERENCES) {
      expect(ref.version).toBe(COMPOSITE_STEEL_BEAM_CALC_VERSION);
      const r = run(ref.inputs as Record<string, unknown>);
      for (const [key, expected] of Object.entries(ref.expect)) {
        const actual = val(r, key);
        if ("tol" in expected) {
          expect(Number(actual)).toBeGreaterThanOrEqual(expected.value - expected.tol);
          expect(Number(actual)).toBeLessThanOrEqual(expected.value + expected.tol);
        } else {
          expect(actual).toBe(expected.value);
        }
      }
    }
  });

  it("solves full composite W16X26 with PNA in concrete slab and checks strength + deflections", () => {
    const r = run(SOLID_BASE);
    expect(val(r, "b_eff")).toBeCloseTo(90, 2);
    expect(val(r, "e_c")).toBeCloseTo(3492.1, 1);
    expect(val(r, "q_n")).toBeCloseTo(21.54, 2);
    expect(val(r, "sum_q_n")).toBeCloseTo(430.74, 2);
    expect(val(r, "composite_action_pct")).toBe(100);
    expect(val(r, "pna_location")).toBe("concrete_slab");
    expect(val(r, "y_pna_from_top_steel")).toBe(0);
    expect(val(r, "phi_m_n")).toBeCloseTo(337.61, 2);
    expect(val(r, "m_u")).toBeCloseTo(245.25, 2);
    expect(val(r, "flexure_utilization")).toBeCloseTo(0.7264, 3);
    expect(val(r, "phi_m_p_bare")).toBeCloseTo(163.93, 1);
    expect(val(r, "m_u_const")).toBeCloseTo(117.0, 2);
    expect(val(r, "phi_v_n")).toBeCloseTo(105.98, 2);
    expect(val(r, "i_tr")).toBeCloseTo(1060.1, 0);
    expect(val(r, "i_eff")).toBeCloseTo(1060.1, 0);
    expect(val(r, "i_lb")).toBeCloseTo(828.6, 0);
    expect(val(r, "delta_live")).toBeCloseTo(0.607, 2);
    expect(val(r, "delta_live_limit")).toBeCloseTo(1.0, 3);
    expect(val(r, "passes")).toBe(true);
    expect(r.issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("solves partial composite PNA in steel top flange and PNA in steel web monotonically", () => {
    const full = run({ ...SOLID_BASE, studs_per_half_span: 20 });
    const flange = run({ ...SOLID_BASE, studs_per_half_span: 12 });
    const web = run({ ...SOLID_BASE, studs_per_half_span: 6 });

    expect(val(full, "pna_location")).toBe("concrete_slab");
    expect(val(flange, "pna_location")).toBe("steel_top_flange");
    expect(val(web, "pna_location")).toBe("steel_web");

    expect(Number(val(full, "phi_m_n"))).toBeGreaterThan(Number(val(flange, "phi_m_n")));
    expect(Number(val(flange, "phi_m_n"))).toBeGreaterThan(Number(val(web, "phi_m_n")));
    expect(Number(val(web, "phi_m_n"))).toBeGreaterThan(Number(val(web, "phi_m_p_bare")));

    expect(Number(val(full, "i_lb"))).toBeGreaterThan(Number(val(flange, "i_lb")));
    expect(Number(val(flange, "i_lb"))).toBeGreaterThan(Number(val(web, "i_lb")));
  });

  it("warns when composite action falls below 25% per AISC Commentary I3.2d", () => {
    const r = run({
      section: "W18X35",
      span_ft: 36,
      beam_spacing_ft: 10,
      fc_ksi: 4.0,
      slab_depth_in: 5.0,
      studs_per_half_span: 5,
      mu_kip_ft: 420,
      vu_kip: 60,
    });
    expect(val(r, "pna_location")).toBe("steel_web");
    expect(Number(val(r, "composite_action_pct"))).toBeLessThan(25);
    expect(val(r, "passes")).toBe(false);
    expect(r.issues.some((i) => i.severity === "warning" && i.message.includes("25%"))).toBe(true);
    expect(r.issues.some((i) => i.severity === "error" && i.message.includes("Composite flexure fails"))).toBe(true);
    // Omitted service loads produce null deflection + "Not checked" warning, never silent zero.
    expect(val(r, "delta_live")).toBeNull();
    expect(r.issues.some((i) => i.severity === "warning" && i.message.startsWith("Not checked:"))).toBe(true);
  });

  it("handles perpendicular & parallel metal decks, R_g/R_p factors, and sourced overrides", () => {
    // Perpendicular deck, strong position (e_mid_ht >= 2.0 in) vs weak position (< 2.0 in)
    const strong = run({
      section: "W16X26",
      span_ft: 30,
      beam_spacing_ft: 10,
      fc_ksi: 4.0,
      slab_depth_in: 6.5,
      deck_orientation: "perpendicular",
      deck_depth_in: 3.0,
      deck_rib_width_in: 6.0,
      studs_per_half_span: 24,
      studs_per_rib: 1,
      e_mid_ht_in: 2.25,
      mu_kip_ft: 220,
    });
    expect(val(strong, "r_g")).toBe(1.0);
    expect(val(strong, "r_p")).toBe(0.75);
    expect(val(strong, "t_c")).toBe(3.5);

    // Parallel deck with w_r/h_r < 1.5 gives R_g = 0.85, R_p = 0.75
    const parallelNarrow = run({
      section: "W16X26",
      span_ft: 30,
      beam_spacing_ft: 10,
      fc_ksi: 4.0,
      slab_depth_in: 5.5,
      deck_orientation: "parallel",
      deck_depth_in: 2.0,
      deck_rib_width_in: 2.5,
      studs_per_half_span: 20,
      mu_kip_ft: 200,
    });
    expect(val(parallelNarrow, "r_g")).toBe(0.85);
    expect(val(parallelNarrow, "r_p")).toBe(0.75);

    // Explicit sourced overrides win over derived R_g / R_p
    const overridden = run({
      section: "W16X26",
      span_ft: 30,
      beam_spacing_ft: 10,
      fc_ksi: 4.0,
      slab_depth_in: 5.5,
      deck_orientation: "perpendicular",
      deck_depth_in: 2.0,
      deck_rib_width_in: 6.0,
      studs_per_half_span: 20,
      rg_override: { value: 0.9, source: "Project test report TR-1" },
      rp_override: { value: 0.7, source: "Project test report TR-1" },
      mu_kip_ft: 200,
    });
    expect(val(overridden, "r_g")).toBe(0.9);
    expect(val(overridden, "r_p")).toBe(0.7);
  });

  it("checks deck limits and actual rib count independently from strength", () => {
    const deck = { ...SOLID_BASE, deck_orientation: "perpendicular", deck_depth_in: 2, deck_rib_width_in: 3, ribs_per_half_span: 20 };
    for (const invalid of [{ stud_diameter_in: 0.8 }, { deck_rib_width_in: 1.9 }, { slab_depth_in: 3.9 }, { studs_per_half_span: 21 }]) {
      const result = run({ ...deck, ...invalid });
      expect(val(result, "status")).toBe("FAIL");
      expect(result.issues.some(issue => issue.severity === "error")).toBe(true);
    }
    expect(val(run({ ...deck, ribs_per_half_span: undefined }), "status")).toBe("INCOMPLETE");
  });

  it("uses a project construction limit and specified camber without changing live deflection", () => {
    const bare = run({ ...SOLID_BASE, construction_deflection_limit: 1000 });
    expect(val(bare, "status")).toBe("FAIL");
    const camber = run({ ...SOLID_BASE, construction_deflection_limit: 1000, camber_in: val(bare, "delta_const") });
    expect(val(camber, "passes")).toBe(true);
    expect(val(camber, "delta_live")).toBe(val(bare, "delta_live"));
    expect(val(run({ ...SOLID_BASE, construction_deflection_limit: undefined }), "status")).toBe("INCOMPLETE");
  });

  it("supports custom section_props and flags slender webs over 3.76*sqrt(E/Fy)", () => {
    const custom = run({
      section_props: {
        name: "W18X40-CUSTOM",
        d_in: 17.9,
        bf_in: 6.02,
        tf_in: 0.525,
        tw_in: 0.315,
        area_in2: 11.8,
        ix_in4: 612,
        zx_in3: 78.4,
        h_tw: 50.9,
        source: "AISC 16th Ed. Table 1-1",
      },
      span_ft: 32,
      beam_spacing_ft: 10,
      fc_ksi: 4.0,
      slab_depth_in: 5.0,
      studs_per_half_span: 24,
      dead_construction_plf: 550,
      construction_deflection_limit: 240,
      live_plf: 700,
      deflection_inertia_basis: "reduced_effective",
    });
    expect(val(custom, "section")).toBe("W18X40-CUSTOM");
    expect(val(custom, "phi_v")).toBe(1.0);
    expect(val(custom, "passes")).toBe(true);
    expect(Number(val(custom, "i_deflection"))).toBeCloseTo(0.75 * Number(val(custom, "i_eff")), 0);

    // Slender web h/tw > 3.76*sqrt(29000/50) = 90.55 fails plastic distribution check
    const slender = run({
      section_props: {
        name: "PG36X50",
        d_in: 36,
        bf_in: 8,
        tf_in: 0.5,
        tw_in: 0.25,
        area_in2: 16.75,
        ix_in4: 3200,
        h_tw: 140,
        source: "Synthetic slender plate girder",
      },
      span_ft: 40,
      beam_spacing_ft: 10,
      fc_ksi: 4.0,
      slab_depth_in: 5.0,
      studs_per_half_span: 30,
      mu_kip_ft: 400,
    });
    expect(val(slender, "passes")).toBe(false);
    expect(slender.issues.some((i) => i.severity === "error" && i.message.includes("3.76"))).toBe(true);
  });

  it("refuses invalid geometry, slab shallower than deck, unknown W-shape, and conflicting inputs (fail-closed)", () => {
    expect(refused({ ...SOLID_BASE, section: "W99X999" })).toContain("not in the Structural W-shape catalogue");
    expect(refused({ ...SOLID_BASE, span_ft: 0 })).toContain("span_ft");
    expect(refused({ ...SOLID_BASE, span_ft: -10 })).toContain("span_ft");
    expect(refused({ ...SOLID_BASE, deck_orientation: "perpendicular", deck_depth_in: 4.5, deck_rib_width_in: 6.0, slab_depth_in: 4.5 })).toContain("t_c > 0");
    expect(refused({ ...SOLID_BASE, deck_orientation: "perpendicular", deck_depth_in: 5.0, deck_rib_width_in: 6.0, slab_depth_in: 4.5 })).toContain("t_c > 0");
    expect(refused({ ...SOLID_BASE, deck_orientation: "perpendicular", deck_depth_in: 0, deck_rib_width_in: 6.0 })).toContain("deck_depth_in");
    expect(refused({ ...SOLID_BASE, deck_orientation: "perpendicular", deck_depth_in: 2.0 })).toContain("deck_rib_width_in");
    expect(refused({ ...SOLID_BASE, deck_orientation: "solid_slab", deck_depth_in: 2.0 })).toContain("solid_slab");
    expect(refused({ ...SOLID_BASE, studs_per_half_span: 0 })).toContain("studs_per_half_span");
    expect(refused({ ...SOLID_BASE, stud_spacing_in: 12 })).toContain("not both or neither");
    expect(refused({ ...SOLID_BASE, stud_diameter_in: -0.75 })).toContain("stud_diameter_in");
    expect(refused({ ...SOLID_BASE, live_plf: -100 })).toContain("live_plf");
    const { beam_spacing_ft: _s, ...noSpacing } = SOLID_BASE;
    expect(refused(noSpacing)).toContain("beam_spacing_ft");
  });

  it("builds and evaluates a live calc sheet block with zero pipe-splitting issues and matches script outputs", () => {
    const model = { elements: {} };
    const spec = compositeSteelBeamSheetSpec({
      options: { ...SOLID_BASE, mark: "B-101" },
    });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.template).toBe(COMPOSITE_STEEL_BEAM_SHEET.id);

    const session = new CalcSheetSession({ tables: { table: () => null }, limits: {} });
    const ev = session.put(model, "sheet-1", spec);
    expect(ev.missing).toEqual([]);
    expect(ev.values.phi_mn).toBeCloseTo(337.61, 1);
    expect(ev.values.sum_qn).toBeCloseTo(430.74, 1);
    expect(ev.values.phi_vn).toBeCloseTo(105.98, 1);

    const entry = session.get("sheet-1");
    if (!entry) throw new Error("Sheet entry missing after put");
    const rendered = entry.rendered;
    expect(rendered.text).toContain("COMPOSITE STEEL BEAM (AISC 360-22 CH. I)");
    expect(rendered.text).toContain("Section: Composite action & PNA");
    expect(rendered.text).toContain("Section: Strength checks (LRFD)");
    expect(rendered.text).toContain("Section: Serviceability & deflection");
    expect(rendered.text).toContain("PASS");

    // Verify no cell content accidentally contained "|" (column counts stay exact).
    for (const line of rendered.text.split("\n")) {
      if (line.startsWith("Quantity | ")) expect(line.split(" | ")).toHaveLength(3);
      if (line.startsWith("Limit state | ")) expect(line.split(" | ")).toHaveLength(5);
      if (line.startsWith("Load case | ")) expect(line.split(" | ")).toHaveLength(5);
    }

    // Unknown options are refused cleanly.
    const bad = compositeSteelBeamInputsFromOptions({ ...SOLID_BASE, bogus_option: 123 });
    expect("refused" in bad && bad.refused).toContain("bogus_option");
  });
});
