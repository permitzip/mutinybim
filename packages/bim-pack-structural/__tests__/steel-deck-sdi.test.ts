/**
 * @jest-environment node
 *
 * ANSI/SDI C-2017, AISI S100, and ACI 318 composite steel floor deck slab
 * design (`struct.steel_deck_sdi`) and live calculation sheet block
 * (`STEEL_DECK_SDI_SHEET`).
 */
import {
  STEEL_DECK_SDI_CALC,
  STEEL_DECK_SDI_CALC_ID,
  STEEL_DECK_SDI_CATALOG,
  STEEL_DECK_SDI_EXAMPLE,
  STEEL_DECK_SDI_GAGES,
  STEEL_DECK_SDI_PROFILES,
  STEEL_DECK_SDI_REFERENCES,
  STEEL_DECK_SDI_SHEET_ID,
  runSteelDeckSdi,
  steelDeckSdi,
  steelDeckSdiInputSchema,
  steelDeckSdiInputsFromOptions,
  steelDeckSdiSheetOptions,
  steelDeckSdiSheetSpec,
  type SteelDeckSdiInput,
} from "../src";

const parseAndRun = (input: SteelDeckSdiInput) => runSteelDeckSdi(steelDeckSdiInputSchema.parse(input));

describe("struct.steel_deck_sdi reference cases & calc contract", () => {
  it("defines 4 hand-worked reference cases pinned to 1.0.0 that match runSteelDeckSdi", () => {
    expect(STEEL_DECK_SDI_CALC.info.id).toBe(STEEL_DECK_SDI_CALC_ID);
    expect(STEEL_DECK_SDI_CALC.info.version).toBe("1.0.0");
    expect(STEEL_DECK_SDI_CALC.references).toHaveLength(4);
    expect(STEEL_DECK_SDI_REFERENCES.some((r) => r.edge === true)).toBe(true);

    for (const refCase of STEEL_DECK_SDI_REFERENCES) {
      expect(refCase.version).toBe("1.0.0");
      const out = runSteelDeckSdi(steelDeckSdiInputSchema.parse(refCase.inputs));
      for (const [key, expected] of Object.entries(refCase.expect)) {
        const found = out.values.find((v) => v.key === key);
        expect(found).toBeDefined();
        if (typeof expected.value === "number") {
          expect(found?.unit).toBe(expected.unit);
          expect(Math.abs(Number(found?.value) - expected.value)).toBeLessThanOrEqual(
            "tol" in expected ? expected.tol : 0,
          );
        } else {
          expect(found?.value).toBe(expected.value);
        }
      }
    }
  });

  it("runs STEEL_DECK_SDI_EXAMPLE cleanly with zero error issues and citations on every value", () => {
    const out = parseAndRun(STEEL_DECK_SDI_EXAMPLE);
    expect(out.issues.filter((i) => i.severity === "error")).toEqual([]);
    for (const row of out.values) {
      expect(row.cite.length).toBeGreaterThan(0);
    }
    expect(out.detail.status).toBe("UNVERIFIED");
    expect(out.detail.shoringRequired).toBe(false);
  });

  it("populates illustrative bare deck section properties across all 3 profiles x 4 gages", () => {
    for (const profile of STEEL_DECK_SDI_PROFILES) {
      for (const gage of STEEL_DECK_SDI_GAGES) {
        const props = STEEL_DECK_SDI_CATALOG[profile][gage];
        expect(props.t_in).toBeGreaterThan(0);
        expect(props.as_in2_ft).toBeGreaterThan(0);
        expect(props.ip_in4_ft).toBeGreaterThan(0);
        expect(props.sp_in3_ft).toBeGreaterThan(0);
        expect(props.sn_in3_ft).toBeGreaterThan(0);
        expect(props.vn_kip_ft).toBeGreaterThan(0);
      }
    }
  });
});

describe("struct.steel_deck_sdi engineering physics", () => {
  it("uses construction-only factors for wet concrete, bare deck and construction load", () => {
    const bare = STEEL_DECK_SDI_CATALOG["2VL"][20];
    const project = { ...STEEL_DECK_SDI_EXAMPLE, deck_source: "Project table 4, test values", custom_deck: bare };
    const r = parseAndRun(project).detail;
    const factored = 1.2 * 2 + 1.6 * 110 * 4.25 / 12;
    expect(r.status).toBe("PASS");
    expect(r.stage1PosMomentDemandKipFt).toBeCloseTo((0.08 * factored * 81 + 1.4 * 0.2 * 150 * 9) / 1000, 8);
    expect(r.stage1NegMomentDemandKipFt).toBeCloseTo((0.1 * factored + 1.4 * 0.117 * 20) * 81 / 1000, 8);
    expect(r.stage1ShearDemandKipFt).toBeCloseTo((0.6 * factored * 9 + 1.4 * 150) / 1000, 8);
    expect(r.maxUnshoredSpanFt).toBeCloseTo(10.597895, 5);
    expect(parseAndRun({ ...project, custom_deck: { t_in: bare.t_in } }).detail.status).toBe("UNVERIFIED");
    expect(parseAndRun({ ...STEEL_DECK_SDI_EXAMPLE, custom_deck: bare }).detail.status).toBe("UNVERIFIED");
    for (const lowered of [{ construction_uniform_psf: 0 }, { construction_line_plf: 100 }]) {
      expect(parseAndRun({ ...project, ...lowered }).detail.status).toBe("UNVERIFIED");
    }
    const opts = steelDeckSdiSheetOptions(project);
    expect("options" in opts && opts.options.deck_source).toBe(project.deck_source);
  });

  it("checks the interior support under one concentrated midspan construction line", () => {
    for (const [span_condition, dead, point] of [["double", 1 / 8, 3 / 32], ["triple", 1 / 10, 1 / 10]] as const) {
      const inputs = {
        ...STEEL_DECK_SDI_EXAMPLE, span_condition, span_ft: 6, construction_line_plf: 500,
        custom_deck: { ...STEEL_DECK_SDI_CATALOG["2VL"][20], sn_in3_ft: 0.2 },
        deck_source: "Test section with weaker negative bending",
      };
      const r = parseAndRun(inputs).detail;
      const factored = 1.2 * 2 + 1.6 * 110 * 4.25 / 12;
      expect(r.stage1NegMomentDemandKipFt).toBeCloseTo((dead * factored * 36 + point * 1.4 * 500 * 6) / 1000, 8);
      expect(r.stage1PosMomentOk).toBe(true);
      expect(r.stage1NegMomentOk).toBe(false);
      expect(r.status).toBe("FAIL");
      expect(r.governingUnshoredLimit).toBe("negative_bending");
      const limit = parseAndRun({ ...inputs, span_ft: r.maxUnshoredSpanFt }).detail;
      expect(limit.stage1NegMomentUtilization).toBeCloseTo(1, 8);
      expect(limit.shoringRequired).toBe(false);
    }
  });

  it("matches analytical max_unshored_span_ft boundary to shoring_required flip", () => {
    const base: SteelDeckSdiInput = {
      deck_profile: "2VL",
      gage: 20,
      slab_total_depth_in: 5.25,
      concrete_type: "light_weight",
      fc_psi: 3500,
      span_ft: 9,
      span_condition: "triple",
      design_method: "LRFD",
    };
    const r0 = steelDeckSdi(steelDeckSdiInputSchema.parse(base));
    const below = steelDeckSdi(steelDeckSdiInputSchema.parse({ ...base, span_ft: r0.maxUnshoredSpanFt - 0.02 }));
    const above = steelDeckSdi(steelDeckSdiInputSchema.parse({ ...base, span_ft: r0.maxUnshoredSpanFt + 0.02 }));
    expect(below.shoringRequired).toBe(false);
    expect(above.shoringRequired).toBe(true);
    expect(above.status).toBe("FAIL");
  });

  it("supports custom_deck overrides and explicit unit_weight_pcf", () => {
    const out = parseAndRun({
      deck_profile: "2VL",
      gage: 20,
      slab_total_depth_in: 5.5,
      concrete_type: "light_weight",
      unit_weight_pcf: 115,
      fc_psi: 4000,
      span_ft: 10,
      span_condition: "double",
      design_method: "LRFD",
      custom_deck: {
        ip_in4_ft: 0.45,
        sp_in3_ft: 0.4,
        sn_in3_ft: 0.42,
      },
    });
    expect(out.detail.hasCustomDeck).toBe(true);
    expect(out.detail.unitWeightPcf).toBe(115);
    expect(out.detail.deckProperties.ip_in4_ft).toBe(0.45);
    expect(out.detail.deckProperties.sp_in3_ft).toBe(0.4);
    expect(out.detail.deckProperties.sn_in3_ft).toBe(0.42);
    expect(out.detail.status).toBe("UNVERIFIED");
  });

  it("flags fc_psi < 3000 psi as FAIL per SDI C-2017 §2.4", () => {
    const out = parseAndRun({
      deck_profile: "2VL",
      gage: 18,
      slab_total_depth_in: 5.5,
      concrete_type: "normal_weight",
      fc_psi: 2500,
      span_ft: 8,
      span_condition: "triple",
      design_method: "LRFD",
    });
    expect(out.detail.fcMinOk).toBe(false);
    expect(out.detail.status).toBe("FAIL");
    expect(out.detail.failedChecks.some((c) => c.includes("3,000 psi"))).toBe(true);
  });

  it("selects progressively heavier ASTM A1064 WWR as topping thickness increases", () => {
    const thin = parseAndRun({ deck_profile: "2VL", gage: 20, slab_total_depth_in: 4.5, span_ft: 8 });
    const medium = parseAndRun({ deck_profile: "2VL", gage: 20, slab_total_depth_in: 6.0, span_ft: 8 });
    const thick = parseAndRun({ deck_profile: "2VL", gage: 20, slab_total_depth_in: 8.0, span_ft: 8 });
    expect(thin.detail.recommendedWwr).toBe("6x6-W1.4xW1.4");
    expect(medium.detail.recommendedWwr).toBe("6x6-W2.1xW2.1");
    expect(thick.detail.recommendedWwr).toBe("6x6-W2.9xW2.9");
  });

  it("refuses slab_total_depth_in <= rib_depth_in and unknown inputs in schema", () => {
    expect(
      steelDeckSdiInputSchema.safeParse({
        deck_profile: "2VL",
        gage: 20,
        slab_total_depth_in: 2.0,
        span_ft: 8,
      }).success,
    ).toBe(false);
    expect(
      steelDeckSdiInputSchema.safeParse({
        deck_profile: "2VL",
        gage: 20,
        slab_total_depth_in: 5.25,
        span_ft: 8,
        unknown_field: 123,
      }).success,
    ).toBe(false);
  });
});

describe("struct.steel_deck_sdi live sheet block", () => {
  it("round-trips options cleanly and produces a valid CalcSheetSpec without pipe characters", () => {
    const built = steelDeckSdiSheetOptions({
      ...STEEL_DECK_SDI_EXAMPLE,
      custom_deck: { ip_in4_ft: 0.42 },
    });
    expect("refused" in built).toBe(false);
    if ("refused" in built) return;

    const roundTripped = steelDeckSdiInputsFromOptions(built.options);
    expect("refused" in roundTripped).toBe(false);

    const spec = steelDeckSdiSheetSpec({
      options: built.options,
    });
    expect("refused" in spec).toBe(false);
    if ("refused" in spec) return;

    expect(spec.template).toBe(STEEL_DECK_SDI_SHEET_ID);
    expect(spec.sections?.length).toBe(3);
    for (const section of spec.sections ?? []) {
      for (const row of section.rows) {
        for (const cell of row) {
          expect(cell).not.toContain("|");
        }
      }
    }
  });

  it("refuses unknown sheet block options", () => {
    const refused = steelDeckSdiSheetSpec({
      options: { deck_profile: "2VL", gage: 20, slab_total_depth_in: 5.25, span_ft: 9, bogus_opt: 1 },
    });
    expect("refused" in refused && refused.refused).toMatch(/bogus_opt/);
  });
});

it("never recommends less than the minimum shrinkage area on thick toppings", () => {
  const r = parseAndRun({ ...STEEL_DECK_SDI_EXAMPLE, deck_profile: "1.5VL", slab_total_depth_in: 24 }).detail;
  expect(r.shrinkageSteelMinIn2Ft).toBeCloseTo(0.2025, 5);
  expect(r.recommendedWwrAreaIn2Ft).toBeGreaterThanOrEqual(r.shrinkageSteelMinIn2Ft);
});
