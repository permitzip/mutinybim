// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Unit, reference, regime-switch, fail-closed, and live calc-sheet tests for
 * `struct.steel_base_plate` (AISC 360-22 §J8 & AISC Design Guide 1, 3rd Ed.).
 */
import { evaluateCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  STEEL_BASE_PLATE_CALC,
  STEEL_BASE_PLATE_CALC_ID,
  STEEL_BASE_PLATE_REFERENCES,
  STEEL_BASE_PLATE_SHEET,
  STEEL_BASE_PLATE_SHEET_ID,
  runSteelBasePlate,
  steelBasePlate,
  steelBasePlateInputSchema,
  steelBasePlateInputsFromOptions,
  steelBasePlateSheetOptions,
  steelBasePlateSheetSpec,
  type SteelBasePlateInput,
} from "../src";

installFirstPartyAddOns();

const FY36 = { value: 36, source: "ASTM A36 structural steel plate" };
const FC4 = { value: 4.0, source: "Project structural notes: 4,000 psi concrete" };

function runParsed(input: SteelBasePlateInput) {
  const parsed = steelBasePlateInputSchema.parse(input);
  return runSteelBasePlate(parsed);
}

describe("struct.steel_base_plate: hand-worked AISC DG1 reference cases", () => {
  it("exports 4 hand-worked reference cases pinned to 1.0.0 including an edge case", () => {
    expect(STEEL_BASE_PLATE_REFERENCES).toHaveLength(4);
    expect(STEEL_BASE_PLATE_REFERENCES.every((r) => r.calc === STEEL_BASE_PLATE_CALC_ID && r.version === "1.0.0")).toBe(true);
    expect(STEEL_BASE_PLATE_REFERENCES.some((r) => r.edge === true)).toBe(true);
    expect(STEEL_BASE_PLATE_CALC.references).toStrictEqual(STEEL_BASE_PLATE_REFERENCES);
  });

  it("Case 1 (LRFD concentric W12x96 on 20x20x1.5 in plate): matches AISC DG1 Ex. 3.1/3.2 hand values", () => {
    const out = runParsed({
      basis: "lrfd",
      section: "W12X96",
      column_d_in: 12.7,
      column_bf_in: 12.2,
      plate_n_in: 20,
      plate_b_in: 20,
      plate_thickness_in: 1.5,
      plate_fy_ksi: FY36,
      concrete_fc_ksi: FC4,
      support_area_a2_in2: 1600,
      axial_kip: 700,
    });
    const d = out.detail;
    expect(d.regime).toBe("concentric");
    expect(d.plateAreaA1In2).toBe(400);
    expect(d.confinementFactor).toBeCloseTo(2.0, 6);
    expect(d.nominalBearingKip).toBeCloseTo(2720, 4);
    expect(d.availableBearingKip).toBeCloseTo(1768, 4);
    expect(d.maxBearingStressKsi).toBeCloseTo(4.42, 4);
    expect(d.actualBearingStressKsi).toBeCloseTo(1.75, 4);
    expect(d.bearingUtilization).toBeCloseTo(700 / 1768, 6);
    expect(d.bearingPasses).toBe(true);
    expect(d.cantileverMIn).toBeCloseTo(3.9675, 4);
    expect(d.cantileverNIn).toBeCloseTo(5.12, 4);
    expect(d.governingCantileverLIn).toBeCloseTo(5.12, 4);
    expect(d.requiredThicknessIn).toBeCloseTo(1.6828, 3);
    expect(d.plateThicknessPasses).toBe(false);
    expect(d.plateThicknessUtilization).toBeCloseTo((1.682797 / 1.5) ** 2, 3);
    expect(d.status).toBe("fail");
    expect(out.issues.some((x) => x.severity === "error" && x.message.includes("thickness"))).toBe(true);

    // Increasing plate thickness to 1.75 in passes both bearing and flexure.
    const passOut = runParsed({
      basis: "lrfd",
      section: "W12X96",
      column_d_in: 12.7,
      column_bf_in: 12.2,
      plate_n_in: 20,
      plate_b_in: 20,
      plate_thickness_in: 1.75,
      plate_fy_ksi: FY36,
      concrete_fc_ksi: FC4,
      support_area_a2_in2: 1600,
      axial_kip: 700,
    });
    expect(passOut.detail.status).toBe("pass");
    expect(passOut.detail.plateThicknessPasses).toBe(true);
  });

  it("Case 2 (ASD concentric catalog W10X33 with A2 = A1 default): uses Omega_c = 2.31, Omega_b = 1.67", () => {
    const out = runParsed({
      basis: "asd",
      section: "w10×33",
      plate_n_in: 16,
      plate_b_in: 14,
      plate_thickness_in: 1.25,
      plate_fy_ksi: FY36,
      concrete_fc_ksi: FC4,
      axial_kip: 220,
    });
    const d = out.detail;
    expect(d.columnSection).toBe("W10X33");
    expect(d.columnSource).toBe("catalog");
    expect(d.columnDIn).toBeCloseTo(9.73, 4);
    expect(d.columnBfIn).toBeCloseTo(7.96, 4);
    expect(d.supportAreaDefaulted).toBe(true);
    expect(d.supportAreaA2In2).toBe(224);
    expect(d.confinementFactor).toBe(1.0);
    expect(d.availableBearingKip).toBeCloseTo(761.6 / 2.31, 4);
    expect(d.requiredThicknessIn).toBeCloseTo(1.1519, 3);
    expect(d.plateThicknessUtilization).toBeCloseTo((1.15191 / 1.25) ** 2, 3);
    expect(d.status).toBe("pass");
    expect(out.issues.some((x) => x.message.includes("A2 = A1"))).toBe(true);
  });

  it("caps confinement factor sqrt(A2/A1) at 2.0 per AISC 360-22 Eq. J8-2", () => {
    const out = runParsed({
      basis: "lrfd",
      section: "W10X33",
      plate_n_in: 16,
      plate_b_in: 14,
      plate_thickness_in: 1.5,
      plate_fy_ksi: FY36,
      concrete_fc_ksi: FC4,
      support_area_a2_in2: 224 * 9, // sqrt(9) = 3.0 -> capped at 2.0
      axial_kip: 300,
    });
    expect(out.detail.confinementCapped).toBe(true);
    expect(out.detail.confinementFactor).toBe(2.0);
    expect(out.detail.nominalBearingKip).toBeCloseTo(0.85 * 4 * 224 * 2.0, 4);
  });

  it("clamps X cleanly and flags bearing failure when concentric Pu > Pc", () => {
    const out = runParsed({
      basis: "lrfd",
      section: "W10X33",
      plate_n_in: 12,
      plate_b_in: 12,
      plate_thickness_in: 2.0,
      plate_fy_ksi: FY36,
      concrete_fc_ksi: FC4,
      axial_kip: 800, // Pc = 0.65 * 0.85 * 4 * 144 = 318.24 kip
    });
    expect(out.detail.bearingPasses).toBe(false);
    expect(out.detail.bearingUtilization).toBeGreaterThan(2.5);
    expect(out.detail.xFactor).toBe(1);
    expect(out.detail.lambda).toBe(1);
    expect(Number.isFinite(out.detail.requiredThicknessIn)).toBe(true);
    expect(out.detail.status).toBe("fail");
    expect(out.issues.some((x) => x.severity === "error" && x.message.includes("bearing"))).toBe(true);
  });

  it("Case 3 (small moment e <= e_crit) and Case 4 (large moment e > e_crit) switch regimes accurately", () => {
    const small = runParsed({
      basis: "lrfd",
      section: "W12X96",
      column_d_in: 12.7,
      column_bf_in: 12.2,
      plate_n_in: 22,
      plate_b_in: 18,
      plate_thickness_in: 1.5,
      plate_fy_ksi: FY36,
      concrete_fc_ksi: FC4,
      support_area_a2_in2: 792,
      axial_kip: 400,
      moment_kip_ft: 100,
    });
    expect(small.detail.regime).toBe("small_moment");
    expect(small.detail.eccentricityIn).toBeCloseTo(3.0, 6);
    expect(small.detail.eccentricityIn).toBeLessThanOrEqual(small.detail.criticalEccentricityIn);
    expect(small.detail.bearingLengthYIn).toBeCloseTo(16.0, 6);
    expect(small.detail.anchorTensionKip).toBe(0);
    expect(small.detail.requiredThicknessIn).toBeCloseTo(1.4545, 3);
    expect(small.detail.status).toBe("pass");

    const anchorCase = {
      basis: "lrfd",
      section: "W12X96",
      column_d_in: 12.7,
      column_bf_in: 12.2,
      plate_n_in: 24,
      plate_b_in: 18,
      plate_thickness_in: 3.0,
      plate_fy_ksi: FY36,
      concrete_fc_ksi: FC4,
      support_area_a2_in2: 1728,
      axial_kip: 250,
      moment_kip_ft: 250,
      anchor_edge_distance_in: 1.5,
    } as const;
    const large = runParsed(anchorCase);
    const withCapacity = (value: number) => runParsed({ ...anchorCase,
      anchor_group_available_kip: { value, source: "Group steel and concrete, LRFD" },
    });
    expect(withCapacity(20).detail.status).toBe("fail");
    expect(withCapacity(20).detail.governingCheck).toBe("anchor_group");
    expect(withCapacity(21).detail.status).toBe("pass");
    expect(large.detail.regime).toBe("large_moment");
    expect(large.detail.eccentricityIn).toBeCloseTo(12.0, 6);
    expect(large.detail.eccentricityIn).toBeGreaterThan(large.detail.criticalEccentricityIn);
    expect(large.detail.bearingLengthYIn).toBeCloseTo(3.399, 3);
    expect(large.detail.bearingLengthYIn).toBeLessThan(large.detail.cantileverMIn);
    expect(large.detail.anchorTensionKip).toBeCloseTo(20.426, 2);
    expect(large.detail.requiredThicknessBearingIn).toBeCloseTo(2.814, 3);
    expect(large.detail.requiredThicknessTensionIn).toBeCloseTo(0.791, 3);
    expect(large.detail.requiredThicknessIn).toBeCloseTo(2.814, 3);
    expect(large.detail.status).toBe("incomplete");
    expect(large.issues.some((x) => x.severity === "warning" && x.message.includes("ACI 318"))).toBe(true);

    // Large moment in ASD also works and satisfies equilibrium.
    const largeAsd = steelBasePlate(
      steelBasePlateInputSchema.parse({
        basis: "asd",
        section: "W12X96",
        column_d_in: 12.7,
        column_bf_in: 12.2,
        plate_n_in: 24,
        plate_b_in: 18,
        plate_thickness_in: 3.0,
        plate_fy_ksi: FY36,
        concrete_fc_ksi: FC4,
        support_area_a2_in2: 1728,
        axial_kip: 150,
        moment_kip_ft: 160,
        anchor_edge_distance_in: 1.5,
      }),
    );
    expect(largeAsd.regime).toBe("large_moment");
    expect(largeAsd.anchorTensionKip).toBeGreaterThan(0);
    const fDist = largeAsd.anchorCenterlineDistanceFIn ?? 0;
    // Moment equilibrium check: q_max * Y * (f + N/2 - Y/2) === P * (e + f)
    const lhs =
      largeAsd.maxBearingLineForceKipIn *
      largeAsd.bearingLengthYIn *
      (fDist + largeAsd.plateNIn / 2 - largeAsd.bearingLengthYIn / 2);
    const rhs = largeAsd.axialKip * (largeAsd.eccentricityIn + fDist);
    expect(lhs).toBeCloseTo(rhs, 6);
  });
});

describe("struct.steel_base_plate: fail-closed validation and equilibrium refusals", () => {
  const base: SteelBasePlateInput = {
    basis: "lrfd",
    section: "W10X33",
    plate_n_in: 18,
    plate_b_in: 16,
    plate_thickness_in: 1.5,
    plate_fy_ksi: FY36,
    concrete_fc_ksi: FC4,
    support_area_a2_in2: 1152,
    axial_kip: 300,
  };

  it("refuses unknown section without explicit dimensions and refuses missing column geometry", () => {
    expect(steelBasePlateInputSchema.safeParse({ ...base, section: "W12X96" }).success).toBe(false);
    const noCol = { ...base };
    delete (noCol as Record<string, unknown>).section;
    expect(steelBasePlateInputSchema.safeParse(noCol).success).toBe(false);
    expect(steelBasePlateInputSchema.safeParse({ ...noCol, column_d_in: 12 }).success).toBe(false);
  });

  it("refuses plate smaller than column (N < d or B < bf) and A2 < A1", () => {
    expect(steelBasePlateInputSchema.safeParse({ ...base, plate_n_in: 9.0 }).success).toBe(false);
    expect(steelBasePlateInputSchema.safeParse({ ...base, plate_b_in: 7.0 }).success).toBe(false);
    expect(steelBasePlateInputSchema.safeParse({ ...base, support_area_a2_in2: 200 }).success).toBe(false);
    expect(steelBasePlateInputSchema.safeParse({ ...base, plate_thickness_in: 0 }).success).toBe(false);
    expect(steelBasePlateInputSchema.safeParse({ ...base, axial_kip: -10 }).success).toBe(false);
  });

  it("refuses missing or invalid anchor_edge_distance_in on large-moment eccentricity", () => {
    const missingEdge = steelBasePlateInputSchema.safeParse({
      ...base,
      axial_kip: 100,
      moment_kip_ft: 120,
    });
    expect(missingEdge.success).toBe(false);
    if (!missingEdge.success) {
      expect(missingEdge.error.issues[0]?.message).toMatch(/anchor_edge_distance_in/i);
    }

    // Edge distance placing rods inside flange critical section (d_edge >= m) is refused.
    const insideFlange = steelBasePlateInputSchema.safeParse({
      ...base,
      axial_kip: 100,
      moment_kip_ft: 120,
      anchor_edge_distance_in: 5.0,
    });
    expect(insideFlange.success).toBe(false);
  });

  it("refuses non-equilibrium plate dimensions when quadratic discriminant < 0", () => {
    const noEq = steelBasePlateInputSchema.safeParse({
      ...base,
      plate_n_in: 14,
      plate_b_in: 12,
      support_area_a2_in2: 168,
      axial_kip: 250,
      moment_kip_ft: 400,
      anchor_edge_distance_in: 1.5,
    });
    expect(noEq.success).toBe(false);
    if (!noEq.success) {
      expect(noEq.error.issues[0]?.message).toContain(
        "Plate dimensions N×B are insufficient for equilibrium under this moment/axial load; increase plate size",
      );
    }
  });
});

describe("struct.steel_base_plate: live calculation sheet block", () => {
  it("builds a rendered CalcSheetSpec for concentric and large-moment plates and refuses unknown options", () => {
    const opts = steelBasePlateSheetOptions(
      {
        basis: "lrfd",
        section: "W12X96",
        column_d_in: 12.7,
        column_bf_in: 12.2,
        plate_n_in: 24,
        plate_b_in: 18,
        plate_thickness_in: 3.0,
        plate_fy_ksi: FY36,
        concrete_fc_ksi: FC4,
        support_area_a2_in2: 1728,
        axial_kip: 250,
        moment_kip_ft: 250,
        anchor_edge_distance_in: 1.5,
      },
      "BP-1",
    );
    const roundTrip = steelBasePlateInputsFromOptions(opts);
    expect("inputs" in roundTrip).toBe(true);

    const spec = steelBasePlateSheetSpec({ options: opts });
    expect("refused" in spec).toBe(false);
    if ("refused" in spec) return;
    expect(spec.template).toBe(STEEL_BASE_PLATE_SHEET_ID);
    expect(spec.title).toContain("BP-1");
    expect(spec.sections?.[0]?.rows.some((row) => row[0]?.includes("Anchor rod tension"))).toBe(true);

    const built = STEEL_BASE_PLATE_SHEET.build({ elements: {} } as never, { options: opts });
    expect("refused" in built).toBe(false);
    if ("refused" in built) return;
    const ev = evaluateCalcSheet({ elements: {} }, built, { tables: { table: () => null }, limits: {} });
    expect("refused" in ev).toBe(false);
    if ("refused" in ev) return;
    expect(ev.values.a1).toBeCloseTo(432, 2);
    expect(ev.values.pc).toBeCloseTo(1909.44, 2);
    expect(ev.values.t_util).toBeCloseTo((2.8136 / 3.0) ** 2, 2);

    expect(steelBasePlateSheetSpec({ options: { ...opts, unexpected_key: 1 } })).toEqual({
      refused: expect.stringContaining("doesn't take unexpected_key"),
    });
  });
});
