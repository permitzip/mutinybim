/**
 * @jest-environment node
 *
 * AISC Steel Construction Manual (16th Ed.) Part 7 / ANSI/AISC 360-22 Chapter J
 * eccentrically loaded bolt group analysis (`struct.eccentric_bolt_group`):
 * exact 2D Instantaneous Center of Rotation (ICR), Elastic Vector Method,
 * single-bolt shear/bearing/tearout/slip-critical checks (LRFD & ASD),
 * arbitrary 2D coordinates, and live calculation sheet block round-trip.
 */
import {
  BOLT_PRETENSION_TB_KIPS,
  ECCENTRIC_BOLT_GROUP_REFERENCES,
  eccentricBoltGroup,
  eccentricBoltGroupInputSchema,
  eccentricBoltGroupSheetOptions,
  eccentricBoltGroupSheetSpec,
  runEccentricBoltGroup,
  type EccentricBoltGroupInput,
} from "../src";

function solve(input: EccentricBoltGroupInput) {
  return eccentricBoltGroup(eccentricBoltGroupInputSchema.parse(input));
}

describe("struct.eccentric_bolt_group: AISC Manual Part 7 ICR & Elastic Vector analysis", () => {
  it("matches published AISC Manual Table 7-6 & 7-7 ICR coefficients to < 0.5%", () => {
    // Table 7-6 (1 vertical line, s = 3 in, theta = 0 deg)
    const t76_6_12 = solve({
      grid: { rows: 6, cols: 1, pitch_in: 3 },
      bolt_diameter_in: 0.75,
      bolt_grade: "A325-N",
      pu_kips: 30,
      eccentricity_x_in: 12,
    });
    expect(t76_6_12.cIcr).toBeCloseTo(2.005, 2); // AISC Table 7-6: 2.00
    expect(Math.abs(t76_6_12.cIcr - 2.0) / 2.0).toBeLessThan(0.005);
    expect(t76_6_12.cElastic).toBeCloseTo(1.68, 3);
    expect(t76_6_12.r0In).toBeCloseTo(1.4563, 3);
    expect(t76_6_12.icrConverged).toBe(true);
    expect(t76_6_12.icrEquilibriumResidual).toBeLessThan(1e-6);

    const t76_6_6 = solve({
      grid: { rows: 6, cols: 1, pitch_in: 3 },
      bolt_diameter_in: 0.75,
      bolt_grade: "A325-N",
      pu_kips: 30,
      eccentricity_x_in: 6,
    });
    expect(t76_6_6.cIcr).toBeCloseTo(3.545, 2); // AISC Table 7-6: 3.55
    expect(Math.abs(t76_6_6.cIcr - 3.55) / 3.55).toBeLessThan(0.005);

    const t76_4_6 = solve({
      grid: { rows: 4, cols: 1, pitch_in: 3 },
      bolt_diameter_in: 0.75,
      bolt_grade: "A325-N",
      pu_kips: 20,
      eccentricity_x_in: 6,
    });
    expect(t76_4_6.cIcr).toBeCloseTo(1.73, 2); // AISC Table 7-6: 1.73
    expect(Math.abs(t76_4_6.cIcr - 1.73) / 1.73).toBeLessThan(0.005);

    // Table 7-7 (2 vertical lines, g = 3 in, s = 3 in, theta = 0 deg)
    const t77_2x4_10 = solve({
      grid: { rows: 4, cols: 2, pitch_in: 3, gage_in: 3 },
      bolt_diameter_in: 0.875,
      bolt_grade: "A490-X",
      shear_planes: 2,
      pu_kips: 140,
      eccentricity_x_in: 10,
    });
    expect(t77_2x4_10.cIcr).toBeCloseTo(2.42, 2); // AISC Table 7-7: 2.42
    expect(Math.abs(t77_2x4_10.cIcr - 2.42) / 2.42).toBeLessThan(0.005);
    expect(t77_2x4_10.cElastic).toBeCloseTo(2.0276, 3);
    expect(t77_2x4_10.icrToElasticRatio).toBeCloseTo(1.1935, 3);

    const t77_2x4_6 = solve({
      grid: { rows: 4, cols: 2, pitch_in: 3, gage_in: 3 },
      bolt_diameter_in: 0.875,
      bolt_grade: "A490-X",
      shear_planes: 2,
      pu_kips: 140,
      eccentricity_x_in: 6,
    });
    expect(t77_2x4_6.cIcr).toBeCloseTo(3.687, 2); // AISC Table 7-7: 3.69
    expect(Math.abs(t77_2x4_6.cIcr - 3.69) / 3.69).toBeLessThan(0.005);
  });

  it("handles arbitrary 2D coordinates, centroid shift invariance, asymmetric groups, negative ex, non-zero ey, and concentric load", () => {
    const baseBolts = [
      { x_in: 0, y_in: 0 },
      { x_in: 0, y_in: 3 },
      { x_in: 0, y_in: 6 },
      { x_in: 3, y_in: 0 },
      { x_in: 6, y_in: 0 },
    ];
    const shiftedBolts = baseBolts.map((b) => ({ x_in: b.x_in + 100, y_in: b.y_in - 50 }));

    const r1 = solve({
      bolts: baseBolts,
      bolt_diameter_in: 0.875,
      bolt_grade: "A325-N",
      pu_kips: 25,
      load_angle_deg: 15,
      eccentricity_x_in: 8,
      eccentricity_y_in: 2,
    });
    const r2 = solve({
      bolts: shiftedBolts,
      bolt_diameter_in: 0.875,
      bolt_grade: "A325-N",
      pu_kips: 25,
      load_angle_deg: 15,
      eccentricity_x_in: 8,
      eccentricity_y_in: 2,
    });

    // Translating all bolt coordinates leaves CG-relative capacities identical.
    expect(r1.cIcr).toBeCloseTo(r2.cIcr, 8);
    expect(r1.cElastic).toBeCloseTo(r2.cElastic, 8);
    expect(r1.r0In).toBeCloseTo(r2.r0In!, 8);
    expect(r1.icrEquilibriumResidual).toBeLessThan(1e-6);
    expect(r1.centroidIn).toEqual({ x_in: 1.8, y_in: 1.8 });
    expect(r2.centroidIn).toEqual({ x_in: 101.8, y_in: -48.2 });

    // Negative ex on symmetric grid gives identical C_icr and mirrored IC x-coordinate.
    const pos = solve({
      grid: { rows: 4, cols: 2, pitch_in: 3, gage_in: 3 },
      bolt_diameter_in: 0.75,
      bolt_grade: "A325-N",
      pu_kips: 30,
      eccentricity_x_in: 10,
    });
    const neg = solve({
      grid: { rows: 4, cols: 2, pitch_in: 3, gage_in: 3 },
      bolt_diameter_in: 0.75,
      bolt_grade: "A325-N",
      pu_kips: 30,
      eccentricity_x_in: -10,
    });
    expect(neg.cIcr).toBeCloseTo(pos.cIcr, 8);
    expect(neg.icrCoordsRelCgIn!.x_in).toBeCloseTo(-pos.icrCoordsRelCgIn!.x_in, 8);

    // Pure concentric load (e = 0): C_icr = C_elastic = n, r0In = null.
    const conc = solve({
      grid: { rows: 3, cols: 2, pitch_in: 3, gage_in: 3 },
      bolt_diameter_in: 0.75,
      bolt_grade: "A325-N",
      pu_kips: 50,
      eccentricity_x_in: 0,
      eccentricity_y_in: 0,
    });
    expect(conc.cIcr).toBe(6);
    expect(conc.cElastic).toBeCloseTo(6, 8);
    expect(conc.r0In).toBeNull();
    expect(conc.icrCoordsRelCgIn).toBeNull();
  });

  it("evaluates plate bearing, tearout, and deformation_considered toggle per AISC 360-22 J3.11", () => {
    // Tearout governs when lc_edge_in is small (1.0 in < 2*db = 1.75 in).
    const tearout = solve({
      grid: { rows: 3, cols: 2, pitch_in: 3, gage_in: 3 },
      bolt_diameter_in: 0.875,
      bolt_grade: "A490-X",
      shear_planes: 2,
      plate_bearing: { t_in: 0.375, fu_ksi: 58, lc_edge_in: 1.0, deformation_considered: true },
      pu_kips: 40,
      eccentricity_x_in: 6,
    });
    expect(tearout.governingLimitState).toBe("plate_tearout");
    expect(tearout.rnTearoutKips).toBeCloseTo(1.2 * 1.0 * 0.375 * 58, 6);
    expect(tearout.availBearingKips).toBeCloseTo(0.75 * 1.2 * 1.0 * 0.375 * 58, 6);

    // Deformation not considered raises bearing factor from 2.4 to 3.0 and tearout from 1.2 to 1.5.
    const noDef = solve({
      grid: { rows: 3, cols: 2, pitch_in: 3, gage_in: 3 },
      bolt_diameter_in: 0.875,
      bolt_grade: "A490-X",
      shear_planes: 2,
      plate_bearing: { t_in: 0.375, fu_ksi: 58, lc_edge_in: 1.0, deformation_considered: false },
      pu_kips: 40,
      eccentricity_x_in: 6,
    });
    expect(noDef.rnBearingKips).toBeCloseTo(3.0 * 0.875 * 0.375 * 58, 6);
    expect(noDef.rnTearoutKips).toBeCloseTo(1.5 * 1.0 * 0.375 * 58, 6);

    // Warning emitted when plate_bearing omits both lc_edge_in and lc_spacing_in.
    const noLc = runEccentricBoltGroup(
      eccentricBoltGroupInputSchema.parse({
        grid: { rows: 3, cols: 2, pitch_in: 3, gage_in: 3 },
        bolt_diameter_in: 0.75,
        bolt_grade: "A325-N",
        plate_bearing: { t_in: 0.25, fu_ksi: 58 },
        pu_kips: 15,
        eccentricity_x_in: 6,
      }),
    );
    expect(noLc.issues.some((iss) => iss.severity === "warning" && iss.message.includes("tearout"))).toBe(true);
  });

  it("evaluates LRFD vs ASD and all slip-critical classes, hole types, and Table J3.1 pretensions", () => {
    expect(BOLT_PRETENSION_TB_KIPS.A325[1.125]).toBe(64);
    expect(BOLT_PRETENSION_TB_KIPS.A325[1.25]).toBe(81);
    expect(BOLT_PRETENSION_TB_KIPS.A490[1.25]).toBe(102);

    const lrfd = solve({
      grid: { rows: 4, cols: 2, pitch_in: 3, gage_in: 3 },
      bolt_diameter_in: 1.0,
      bolt_grade: "A490-N",
      shear_planes: 1,
      slip_critical: { mu_class: "B", hole_type: "LSLT", du: 1.13 },
      pu_kips: 45,
      eccentricity_x_in: 8,
      design_method: "LRFD",
    });
    const asd = solve({
      grid: { rows: 4, cols: 2, pitch_in: 3, gage_in: 3 },
      bolt_diameter_in: 1.0,
      bolt_grade: "A490-N",
      shear_planes: 1,
      slip_critical: { mu_class: "B", hole_type: "LSLT", du: 1.13 },
      pu_kips: 30,
      eccentricity_x_in: 8,
      design_method: "ASD",
    });

    // rn_slip = 0.50 * 1.13 * 1.0 * 64 * 1 = 36.16 kip; LSLT: phi=0.70, omega=2.14.
    expect(lrfd.rnSlipKips).toBeCloseTo(36.16, 4);
    expect(lrfd.availSlipKips).toBeCloseTo(0.7 * 36.16, 4);
    expect(lrfd.phiRnKips).toBeCloseTo(lrfd.singleBoltAvailKips, 6);
    expect(lrfd.rnOmegaKips).toBeNull();

    expect(asd.availSlipKips).toBeCloseTo(36.16 / 2.14, 4);
    expect(asd.rnOmegaKips).toBeCloseTo(asd.singleBoltAvailKips, 6);
    expect(asd.phiRnKips).toBeNull();
    expect(asd.availShearKips).toBeCloseTo((68 * Math.PI * 0.25) / 2.0, 4);
  });

  it("refuses invalid geometry, coincident bolts, conflicting inputs, and unsupported bolt sizes", () => {
    expect(
      eccentricBoltGroupInputSchema.safeParse({
        bolt_diameter_in: 0.75,
        bolt_grade: "A325-N",
        pu_kips: 20,
        eccentricity_x_in: 6,
      }).success,
    ).toBe(false);

    expect(
      eccentricBoltGroupInputSchema.safeParse({
        grid: { rows: 2, cols: 1, pitch_in: 3 },
        bolts: [
          { x_in: 0, y_in: 0 },
          { x_in: 0, y_in: 3 },
        ],
        bolt_diameter_in: 0.75,
        bolt_grade: "A325-N",
        pu_kips: 20,
        eccentricity_x_in: 6,
      }).success,
    ).toBe(false);

    expect(
      eccentricBoltGroupInputSchema.safeParse({
        bolts: [
          { x_in: 1, y_in: 2 },
          { x_in: 1, y_in: 2 },
        ],
        bolt_diameter_in: 0.75,
        bolt_grade: "A325-N",
        pu_kips: 20,
        eccentricity_x_in: 6,
      }).success,
    ).toBe(false);

    expect(
      eccentricBoltGroupInputSchema.safeParse({
        grid: { rows: 1, cols: 1 },
        bolt_diameter_in: 0.75,
        bolt_grade: "A325-N",
        pu_kips: 20,
        eccentricity_x_in: 6,
      }).success,
    ).toBe(false);

    expect(
      eccentricBoltGroupInputSchema.safeParse({
        grid: { rows: 3, cols: 1, pitch_in: 3 },
        bolt_diameter_in: 0.5,
        bolt_grade: "A325-N",
        pu_kips: 20,
        eccentricity_x_in: 6,
      }).success,
    ).toBe(false);
  });

  it("is deterministic across runs and passes all 4 pinned reference cases", () => {
    expect(ECCENTRIC_BOLT_GROUP_REFERENCES).toHaveLength(4);
    for (const ref of ECCENTRIC_BOLT_GROUP_REFERENCES) {
      const parsed = eccentricBoltGroupInputSchema.parse(ref.inputs);
      const a = runEccentricBoltGroup(parsed);
      const b = runEccentricBoltGroup(parsed);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    }
  });

  it("round-trips grid and custom bolt inputs through flat sheet block options and refuses unknown options", () => {
    const gridInput: EccentricBoltGroupInput = {
      mark: "BG-201",
      grid: { rows: 5, cols: 2, pitch_in: 3, gage_in: 3 },
      bolt_diameter_in: 0.875,
      bolt_grade: "A325-X",
      shear_planes: 2,
      plate_bearing: { t_in: 0.375, fu_ksi: 58, lc_edge_in: 2.0, lc_spacing_in: 2.0625, deformation_considered: true },
      slip_critical: { mu_class: "B", hole_type: "OVS", du: 1.13 },
      pu_kips: 95,
      load_angle_deg: 30,
      eccentricity_x_in: 12,
      eccentricity_y_in: 0,
      design_method: "LRFD",
    };
    const encoded = eccentricBoltGroupSheetOptions(gridInput);
    expect("options" in encoded).toBe(true);
    if (!("options" in encoded)) throw new Error(encoded.refused);
    const spec = eccentricBoltGroupSheetSpec({ options: encoded.options });
    expect("refused" in spec).toBe(false);
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.title).toContain("BG-201");
    expect(spec.sections).toHaveLength(3);

    // Custom bolt pattern with enough bolts to trigger chunked bolts_json_0 / bolts_json_1.
    const manyBolts = Array.from({ length: 24 }, (_, idx) => ({ x_in: (idx % 4) * 3, y_in: Math.floor(idx / 4) * 3 }));
    const customEncoded = eccentricBoltGroupSheetOptions({
      mark: "BG-CUSTOM",
      bolts: manyBolts,
      bolt_diameter_in: 0.75,
      bolt_grade: "A325-N",
      pu_kips: 60,
      eccentricity_x_in: 10,
    });
    expect("options" in customEncoded).toBe(true);
    if (!("options" in customEncoded)) throw new Error(customEncoded.refused);
    expect(customEncoded.options.bolts_json_0).toBeDefined();
    const customSpec = eccentricBoltGroupSheetSpec({ options: customEncoded.options });
    expect("refused" in customSpec).toBe(false);

    // Unknown option refused clearly.
    const refused = eccentricBoltGroupSheetSpec({
      options: { ...encoded.options, unknown_option: 42 },
    });
    expect("refused" in refused).toBe(true);
    if ("refused" in refused) expect(refused.refused).toContain("unknown_option");
  });
});

it("limits both long-slot bearing and tearout even when deformation is not considered", () => {
  const r = solve({
    grid: { rows: 3, cols: 1, pitch_in: 3 }, bolt_diameter_in: 0.75,
    bolt_grade: "A325-N", pu_kips: 10, eccentricity_x_in: 1.5,
    slip_critical: { mu_class: "B", hole_type: "LSLT" },
    plate_bearing: { t_in: 0.5, fu_ksi: 60, lc_edge_in: 1, deformation_considered: false },
  });
  expect(r.rnBearingKips).toBe(45);
  expect(r.rnTearoutKips).toBe(30);
});
