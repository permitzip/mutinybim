/**
 * @jest-environment node
 *
 * Tests for `struct.eccentric_weld_group` (AISC Steel Construction Manual 16th Ed.
 * Part 8 / AISC 360-22 §J2.4 Instantaneous Center of Rotation + Elastic Vector Method
 * + optional Table J2.4 / §J2.2b / §J4.2 base metal checks + live calc sheet block).
 */
import {
  ECCENTRIC_WELD_GROUP_CALC,
  ECCENTRIC_WELD_GROUP_CALC_ID,
  ECCENTRIC_WELD_GROUP_CALC_VERSION,
  ECCENTRIC_WELD_GROUP_EXAMPLE,
  ECCENTRIC_WELD_GROUP_REFERENCES,
  ECCENTRIC_WELD_GROUP_SHEET_ID,
  eccentricWeldGroup,
  eccentricWeldGroupInputSchema,
  eccentricWeldGroupInputsFromOptions,
  eccentricWeldGroupSheetOptions,
  eccentricWeldGroupSheetSpec,
  maxEdgeFilletWeldSizeIn,
  runEccentricWeldGroup,
  tableJ24MinWeldSizeSixteenths,
  type EccentricWeldGroupInput,
} from "../src";

const BASE_C_SHAPE: EccentricWeldGroupInput = {
  mark: "BRK-1",
  shape: "c_shape",
  l_in: 12,
  kl_in: 6,
  weld_size_sixteenths: 5,
  electrode: "E70XX",
  base_metal: {
    t_min_in: 0.5,
    fu_ksi: 65,
    fy_ksi: 50,
    double_sided: false,
  },
  pu_kips: 75,
  load_angle_deg: 0,
  eccentricity_x_in: 10,
  eccentricity_y_in: 0,
  design_method: "LRFD",
};

describe("struct.eccentric_weld_group metadata and pinned reference cases", () => {
  it("registers calc metadata and 4 pinned v1.0.0 reference cases", () => {
    expect(ECCENTRIC_WELD_GROUP_CALC.info.id).toBe(ECCENTRIC_WELD_GROUP_CALC_ID);
    expect(ECCENTRIC_WELD_GROUP_CALC.info.version).toBe(ECCENTRIC_WELD_GROUP_CALC_VERSION);
    expect(ECCENTRIC_WELD_GROUP_REFERENCES).toHaveLength(4);
    expect(ECCENTRIC_WELD_GROUP_REFERENCES.some((r) => r.edge === true)).toBe(true);
    for (const ref of ECCENTRIC_WELD_GROUP_REFERENCES) {
      expect(ref.calc).toBe(ECCENTRIC_WELD_GROUP_CALC_ID);
      expect(ref.version).toBe(ECCENTRIC_WELD_GROUP_CALC_VERSION);
    }
  });

  it.each(ECCENTRIC_WELD_GROUP_REFERENCES.map((r) => [r.label, r] as const))(
    "matches pinned benchmark: %s",
    (_label, refCase) => {
      const parsed = eccentricWeldGroupInputSchema.parse(refCase.inputs);
      const out = runEccentricWeldGroup(parsed);
      expect(out.detail.solverResidual).toBeLessThan(1e-6);
      const byKey = new Map(out.values.map((v) => [v.key, v]));
      for (const [key, expected] of Object.entries(refCase.expect)) {
        const actual = byKey.get(key);
        expect(actual).toBeDefined();
        if ("tol" in expected) {
          expect(typeof actual!.value).toBe("number");
          expect(Math.abs((actual!.value as number) - expected.value)).toBeLessThanOrEqual(expected.tol);
          expect(actual!.unit).toBe(expected.unit);
        } else {
          expect(actual!.value).toBe(expected.value);
        }
      }
      for (const row of out.values) {
        expect(row.cite.length).toBeGreaterThan(0);
      }
    },
  );

  it("runs the default example cleanly with zero error issues", () => {
    const out = runEccentricWeldGroup(eccentricWeldGroupInputSchema.parse(ECCENTRIC_WELD_GROUP_EXAMPLE));
    expect(out.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(out.detail.status).toBe("pass");
  });
});

describe("struct.eccentric_weld_group AISC Manual Part 8 ICR & Elastic physics", () => {
  it("matches published AISC Manual Table 8-4, 8-5, and 8-8 coefficients C within 1%", () => {
    // Table 8-4 single vertical weld: a = 0 -> C = 1.86; a = 0.50 -> C = 1.15
    const t84a0 = eccentricWeldGroup(
      eccentricWeldGroupInputSchema.parse({
        shape: "single_vertical",
        l_in: 12,
        weld_size_sixteenths: 4,
        electrode: "E70XX",
        pu_kips: 20,
        eccentricity_x_in: 0,
      }),
    );
    expect(t84a0.isConcentric).toBe(true);
    expect(t84a0.cIcr).toBeCloseTo(1.856, 2);

    const t84a05 = eccentricWeldGroup(
      eccentricWeldGroupInputSchema.parse({
        shape: "single_vertical",
        l_in: 12,
        weld_size_sixteenths: 4,
        electrode: "E70XX",
        pu_kips: 20,
        eccentricity_x_in: 6,
      }),
    );
    expect(Math.abs(t84a05.cIcr - 1.15) / 1.15).toBeLessThan(0.01);
    expect(t84a05.solverResidual).toBeLessThan(1e-6);

    // Table 8-5 two vertical welds: a = 0 -> C = 3.71; k = 0.5, a = 0.5 -> C = 2.45
    const t85a0 = eccentricWeldGroup(
      eccentricWeldGroupInputSchema.parse({
        shape: "two_vertical",
        l_in: 12,
        kl_in: 6,
        weld_size_sixteenths: 4,
        electrode: "E70XX",
        pu_kips: 40,
        eccentricity_x_in: 0,
      }),
    );
    expect(Math.abs(t85a0.cIcr - 3.71) / 3.71).toBeLessThan(0.01);

    const t85a05 = eccentricWeldGroup(
      eccentricWeldGroupInputSchema.parse({
        shape: "two_vertical",
        l_in: 12,
        kl_in: 6,
        weld_size_sixteenths: 4,
        electrode: "E70XX",
        pu_kips: 40,
        eccentricity_x_in: 6,
      }),
    );
    expect(Math.abs(t85a05.cIcr - 2.45) / 2.45).toBeLessThan(0.01);

    // Table 8-8 C-shape: k = 0.5, a = 1.0 -> C = 1.67
    const t88a1 = eccentricWeldGroup(
      eccentricWeldGroupInputSchema.parse({
        shape: "c_shape",
        l_in: 12,
        kl_in: 6,
        weld_size_sixteenths: 5,
        electrode: "E70XX",
        pu_kips: 60,
        eccentricity_x_in: 12,
      }),
    );
    expect(Math.abs(t88a1.cIcr - 1.67) / 1.67).toBeLessThan(0.01);
  });

  it("matches preset shapes identically when entered as arbitrary custom segments", () => {
    const preset = eccentricWeldGroup(eccentricWeldGroupInputSchema.parse(BASE_C_SHAPE));
    const custom = eccentricWeldGroup(
      eccentricWeldGroupInputSchema.parse({
        mark: "CUSTOM-C",
        segments: [
          { x1_in: 0, y1_in: 0, x2_in: 0, y2_in: 12 },
          { x1_in: 0, y1_in: 0, x2_in: 6, y2_in: 0 },
          { x1_in: 0, y1_in: 12, x2_in: 6, y2_in: 12 },
        ],
        weld_size_sixteenths: 5,
        electrode: "E70XX",
        base_metal: BASE_C_SHAPE.base_metal,
        pu_kips: 75,
        load_angle_deg: 0,
        eccentricity_x_in: 10,
        eccentricity_y_in: 0,
        design_method: "LRFD",
      }),
    );

    expect(custom.shape).toBe("custom");
    expect(custom.cgXIn).toBeCloseTo(preset.cgXIn, 6);
    expect(custom.cgYIn).toBeCloseTo(preset.cgYIn, 6);
    expect(custom.ipIn3).toBeCloseTo(preset.ipIn3, 6);
    expect(custom.rnIcrKips).toBeCloseTo(preset.rnIcrKips, 6);
    expect(custom.phiRnIcrKips).toBeCloseTo(preset.phiRnIcrKips, 6);
    expect(custom.phiRnElasticKips).toBeCloseTo(preset.phiRnElasticKips, 6);
    expect(custom.utilization).toBeCloseTo(preset.utilization, 6);
  });

  it("solves closed rectangular box weld and inclined loads with non-zero ey cleanly", () => {
    const box = eccentricWeldGroup(
      eccentricWeldGroupInputSchema.parse({
        shape: "box",
        l_in: 10,
        kl_in: 8,
        weld_size_sixteenths: 6,
        electrode: "E90XX",
        pu_kips: 120,
        load_angle_deg: 45,
        eccentricity_x_in: 9,
        eccentricity_y_in: 3,
        design_method: "LRFD",
      }),
    );
    expect(box.lTotalIn).toBeCloseTo(36, 6);
    expect(box.cgXIn).toBeCloseTo(4, 6);
    expect(box.cgYIn).toBeCloseTo(5, 6);
    expect(box.solverResidual).toBeLessThan(1e-6);
    expect(box.icrToElasticRatio).toBeGreaterThan(1.0);
    expect(box.c1Electrode).toBeCloseTo(90 / 70, 6);
    expect(box.status).toBe("pass");
  });

  it("scales LRFD vs ASD by exact factor ratio (phi * Omega = 0.75 * 2.00 = 1.50)", () => {
    const lrfd = eccentricWeldGroup(eccentricWeldGroupInputSchema.parse({ ...BASE_C_SHAPE, base_metal: undefined, design_method: "LRFD" }));
    const asd = eccentricWeldGroup(eccentricWeldGroupInputSchema.parse({ ...BASE_C_SHAPE, base_metal: undefined, design_method: "ASD" }));
    expect(lrfd.rnIcrKips).toBeCloseTo(asd.rnIcrKips, 6);
    expect(lrfd.phiRnIcrKips / asd.phiRnIcrKips).toBeCloseTo(1.5, 6);
    expect(lrfd.phiRnElasticKips / asd.phiRnElasticKips).toBeCloseTo(1.5, 6);
    expect(asd.factorSymbol).toBe("Omega");
    expect(asd.resistanceFactor).toBe(2.0);
  });

  it("verifies AISC Table J2.4 min weld size, §J2.2b max edge weld size, and §J4.2 double-sided base metal rupture", () => {
    expect(tableJ24MinWeldSizeSixteenths(0.25)).toBe(2);
    expect(tableJ24MinWeldSizeSixteenths(0.5)).toBe(3);
    expect(tableJ24MinWeldSizeSixteenths(0.75)).toBe(4);
    expect(tableJ24MinWeldSizeSixteenths(1.0)).toBe(5);
    expect(maxEdgeFilletWeldSizeIn(0.1875)).toBeCloseTo(0.1875, 6);
    expect(maxEdgeFilletWeldSizeIn(0.5)).toBeCloseTo(0.4375, 6);

    // Thin plate with double-sided large weld fails both max edge weld size and base metal shear
    const thinDouble = eccentricWeldGroup(
      eccentricWeldGroupInputSchema.parse({
        shape: "single_vertical",
        l_in: 12,
        weld_size_sixteenths: 6, // 3/8 in
        electrode: "E70XX",
        base_metal: {
          t_min_in: 0.25,
          fu_ksi: 58,
          fy_ksi: 36,
          double_sided: true,
        },
        pu_kips: 50,
        eccentricity_x_in: 6,
        design_method: "LRFD",
      }),
    );
    expect(thinDouble.baseMetal).not.toBeNull();
    expect(thinDouble.baseMetal!.tEffIn).toBeCloseTo(0.125, 6);
    expect(thinDouble.baseMetal!.maxWeldSizeOk).toBe(false);
    expect(thinDouble.baseMetal!.shearOk).toBe(false);
    expect(thinDouble.failedChecks).toContain("max_weld_size_j2_2b");
    expect(thinDouble.failedChecks).toContain("base_metal_shear_j4_2");
    expect(thinDouble.status).toBe("fail");
  });
});

describe("struct.eccentric_weld_group fail-closed validation & live sheet block", () => {
  it("refuses malformed, incomplete, or mutually conflicting inputs", () => {
    expect(eccentricWeldGroupInputSchema.safeParse({ ...BASE_C_SHAPE, weld_size_sixteenths: 2 }).success).toBe(false);
    expect(eccentricWeldGroupInputSchema.safeParse({ ...BASE_C_SHAPE, weld_size_sixteenths: 17 }).success).toBe(false);
    expect(eccentricWeldGroupInputSchema.safeParse({ ...BASE_C_SHAPE, kl_in: undefined }).success).toBe(false);
    expect(
      eccentricWeldGroupInputSchema.safeParse({
        shape: "single_vertical",
        l_in: 12,
        kl_in: 6,
        weld_size_sixteenths: 4,
        electrode: "E70XX",
        pu_kips: 20,
        eccentricity_x_in: 4,
      }).success,
    ).toBe(false);
    expect(
      eccentricWeldGroupInputSchema.safeParse({
        ...BASE_C_SHAPE,
        segments: [{ x1_in: 0, y1_in: 0, x2_in: 0, y2_in: 10 }],
      }).success,
    ).toBe(false);
    expect(
      eccentricWeldGroupInputSchema.safeParse({
        segments: [{ x1_in: 0, y1_in: 0, x2_in: 0, y2_in: 0 }],
        weld_size_sixteenths: 4,
        electrode: "E70XX",
        pu_kips: 10,
        eccentricity_x_in: 2,
      }).success,
    ).toBe(false);
    expect(
      eccentricWeldGroupInputSchema.safeParse({
        ...BASE_C_SHAPE,
        base_metal: { t_min_in: 0.5, fu_ksi: 50, fy_ksi: 60 },
      }).success,
    ).toBe(false);
    expect(eccentricWeldGroupInputSchema.safeParse({ ...BASE_C_SHAPE, unknown_key: 1 }).success).toBe(false);
  });

  it("round-trips preset and custom segments through flat sheet options and builds a clean sheet spec", () => {
    const flat = eccentricWeldGroupSheetOptions(BASE_C_SHAPE);
    expect("options" in flat).toBe(true);
    if (!("options" in flat)) throw new Error("expected options");

    const spec = eccentricWeldGroupSheetSpec({ options: flat.options });
    expect("template" in spec).toBe(true);
    if (!("template" in spec)) throw new Error("expected spec");
    expect(spec.template).toBe(ECCENTRIC_WELD_GROUP_SHEET_ID);
    expect(spec.title).toContain("BRK-1");
    expect(spec.sections).toHaveLength(3);
    for (const sec of spec.sections ?? []) {
      for (const row of sec.rows) {
        for (const cell of row) {
          expect(cell).not.toContain("|");
        }
      }
    }

    // Custom segments round-trip (including > 400 chars chunking)
    const manySegments = Array.from({ length: 10 }, (_, idx) => ({
      x1_in: idx * 2,
      y1_in: 0,
      x2_in: idx * 2,
      y2_in: 8,
    }));
    const flatCustom = eccentricWeldGroupSheetOptions({
      mark: "MULTI-10",
      segments: manySegments,
      weld_size_sixteenths: 4,
      electrode: "E70XX",
      pu_kips: 80,
      eccentricity_x_in: 10,
    });
    expect("options" in flatCustom).toBe(true);
    if (!("options" in flatCustom)) throw new Error("expected custom options");
    expect(flatCustom.options.segments_json_chunks).toBeGreaterThan(1);
    const customSpec = eccentricWeldGroupSheetSpec({ options: flatCustom.options });
    expect("template" in customSpec).toBe(true);

    // Unknown option refusal
    const bad = eccentricWeldGroupInputsFromOptions({ ...flat.options, bad_opt: 99 });
    expect("refused" in bad).toBe(true);
  });
});

it("checks even the shortest return against four weld leg sizes", () => {
  const solve = (length: number) => eccentricWeldGroup(eccentricWeldGroupInputSchema.parse({
    ...BASE_C_SHAPE, pu_kips: 1, kl_in: length, weld_size_sixteenths: 5,
  }));
  expect(solve(1.249).failedChecks).toContain("min_length_j2_2b");
  expect(solve(1.25).failedChecks).not.toContain("min_length_j2_2b");
});
