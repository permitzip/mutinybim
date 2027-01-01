/**
 * @jest-environment node
 *
 * ACI 318-19 Chapter 22 two-way (punching) shear & unbalanced moment transfer
 * (`struct.aci_punching_shear`) unit, reference, refusal, and calc-sheet tests.
 */
import {
  ACI_PUNCHING_SHEAR_CALC,
  ACI_PUNCHING_SHEAR_CALC_ID,
  ACI_PUNCHING_SHEAR_CALC_VERSION,
  ACI_PUNCHING_SHEAR_EXAMPLE,
  ACI_PUNCHING_SHEAR_INPUTS_NOTE,
  ACI_PUNCHING_SHEAR_REFERENCES,
  ACI_PUNCHING_SHEAR_SCOPE_NOTE,
  ACI_PUNCHING_SHEAR_SHEET_ID,
  aciPunchingShear,
  aciPunchingShearInputSchema,
  aciPunchingShearInputsFromOptions,
  aciPunchingShearSheetOptions,
  aciPunchingShearSheetSpec,
  runAciPunchingShear,
} from "../src";

const FC_4000 = { value: 4000, source: "Project structural notes, normalweight concrete" };

describe("struct.aci_punching_shear calculation physics & ACI 318-19 equations", () => {
  it("distinguishes explicit zero edge moment and flags the separate minimum slab steel trigger", () => {
    const edge = { ...ACI_PUNCHING_SHEAR_EXAMPLE, column_location: "edge" as const, vu_kip: 1, mu_kip_ft: undefined };
    const result = aciPunchingShear(aciPunchingShearInputSchema.parse(edge));
    expect(result.status).toBe("NOT CHECKED");
    const options = aciPunchingShearSheetOptions({ ...edge, mu_kip_ft: 0 });
    expect(options.mu_kip_ft).toBe(0);
    const confirmed = aciPunchingShear(aciPunchingShearInputSchema.parse({ ...edge, mu_kip_ft: 0 }));
    expect(confirmed.status).toBe("PASS");
    const high = aciPunchingShear(aciPunchingShearInputSchema.parse({ ...edge, vu_kip: 300 }));
    expect(high.minimumSlabSteelTriggered).toBe(true);
    expect(high.status).toBe("FAIL");
  });

  it("runs all four hand-worked reference cases with version pinned to 1.0.0", () => {
    expect(ACI_PUNCHING_SHEAR_CALC.info.id).toBe(ACI_PUNCHING_SHEAR_CALC_ID);
    expect(ACI_PUNCHING_SHEAR_CALC.info.version).toBe(ACI_PUNCHING_SHEAR_CALC_VERSION);
    expect(ACI_PUNCHING_SHEAR_CALC.references).toEqual(ACI_PUNCHING_SHEAR_REFERENCES);
    expect(ACI_PUNCHING_SHEAR_REFERENCES).toHaveLength(4);
    for (const ref of ACI_PUNCHING_SHEAR_REFERENCES) {
      expect(ref.version).toBe("1.0.0");
      const out = runAciPunchingShear(aciPunchingShearInputSchema.parse(ref.inputs));
      for (const [key, expected] of Object.entries(ref.expect)) {
        const row = out.values.find((v) => v.key === key);
        expect(row).toBeDefined();
        if (typeof expected.value === "number") {
          expect(typeof row?.value).toBe("number");
          expect(Math.abs((row?.value as number) - expected.value)).toBeLessThanOrEqual("tol" in expected ? (expected.tol ?? 0) : 0);
          if ("unit" in expected) expect(row?.unit).toBe(expected.unit);
        } else {
          expect(row?.value).toBe(expected.value);
        }
      }
    }
  });

  it("example passes with zero errors and every output value carries basis citations", () => {
    const out = runAciPunchingShear(aciPunchingShearInputSchema.parse(ACI_PUNCHING_SHEAR_EXAMPLE));
    expect(out.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(out.issues.some((i) => i.severity === "info" && i.message === ACI_PUNCHING_SHEAR_INPUTS_NOTE)).toBe(true);
    expect(out.issues.some((i) => i.severity === "info" && i.message === ACI_PUNCHING_SHEAR_SCOPE_NOTE)).toBe(true);
    expect(out.values.length).toBeGreaterThan(20);
    for (const v of out.values) {
      expect(v.cite.length).toBeGreaterThan(0);
    }
  });

  it("triggers Eq. (c) governing for a wide corner column with thin slab (alpha_s * d / b0 < 2)", () => {
    const parsed = aciPunchingShearInputSchema.parse({
      column_location: "corner",
      c1_in: 36,
      c2_in: 36,
      d_in: 6.5,
      fc_psi: FC_4000,
      vu_kip: 80,
    });
    const r = aciPunchingShear(parsed);
    // b1 = b2 = 36 + 3.25 = 39.25, b0 = 78.5, 2 + 20*6.5/78.5 = 3.65605 < 4
    expect(r.b1In).toBeCloseTo(39.25, 6);
    expect(r.b0In).toBeCloseTo(78.5, 6);
    expect(r.alphaS).toBe(20);
    expect(r.governingVcEquation).toBe("c");
    expect(r.vcPsi).toBeCloseTo((2 + (20 * 6.5) / 78.5) * Math.sqrt(4000), 4);
    expect(r.vcEqCPsi).toBeLessThan(r.vcEqAPsi);
    expect(r.vcEqCPsi).toBeLessThan(r.vcEqBPsi);
  });

  it("computes exact 2-sided corner column polar moment Jc and eccentric moment transfer", () => {
    const parsed = aciPunchingShearInputSchema.parse({
      column_location: "corner",
      c1_in: 16,
      c2_in: 16,
      d_in: 8,
      fc_psi: FC_4000,
      vu_kip: 35,
      mu_kip_ft: 25,
    });
    const r = aciPunchingShear(parsed);
    // b1 = b2 = 20, b0 = 40, c_AB = 400 / 80 = 5, c_CD = 15
    // Jc = 8*8000/12 + 20*512/12 + 20*8*(10-5)^2 + 20*8*5^2
    //    = 5333.3333 + 853.3333 + 4000 + 4000 = 14186.6667 in^4
    expect(r.b1In).toBe(20);
    expect(r.b2In).toBe(20);
    expect(r.b0In).toBe(40);
    expect(r.cAbIn).toBeCloseTo(5, 6);
    expect(r.cCdIn).toBeCloseTo(15, 6);
    expect(r.jcIn4).toBeCloseTo(14186.6667, 3);
    expect(r.gammaV).toBeCloseTo(0.4, 6);
    const expectedMomentAb = (0.4 * 25 * 12000 * 5) / r.jcIn4;
    const expectedMomentCd = (0.4 * 25 * 12000 * 15) / r.jcIn4;
    expect(r.vuDirectPsi).toBeCloseTo(35000 / 320, 4);
    expect(r.vuMomentAbPsi).toBeCloseTo(expectedMomentAb, 4);
    expect(r.vuMaxPsi).toBeCloseTo(35000 / 320 + expectedMomentAb, 4);
    expect(r.vuMinPsi).toBeCloseTo(35000 / 320 - expectedMomentCd, 4);
  });

  it("supports edge_offset_in within d/2 for edge columns and increases b1 and b0 accordingly", () => {
    const flush = aciPunchingShear(aciPunchingShearInputSchema.parse({
      column_location: "edge",
      c1_in: 18,
      c2_in: 18,
      d_in: 8,
      edge_offset_in: 0,
      fc_psi: FC_4000,
      vu_kip: 60,
    }));
    const overhanging = aciPunchingShear(aciPunchingShearInputSchema.parse({
      column_location: "edge",
      c1_in: 18,
      c2_in: 18,
      d_in: 8,
      edge_offset_in: 3,
      fc_psi: FC_4000,
      vu_kip: 60,
    }));
    expect(flush.b1In).toBe(22);
    expect(overhanging.b1In).toBe(25);
    expect(overhanging.b2In).toBe(26);
    expect(overhanging.b0In).toBe(76);
    expect(overhanging.vuDirectPsi).toBeLessThan(flush.vuDirectPsi);
  });

  it("caps sqrt(f'c) at 100 psi with a warning when f'c > 10,000 psi", () => {
    const parsed = aciPunchingShearInputSchema.parse({
      column_location: "interior",
      c1_in: 20,
      c2_in: 20,
      d_in: 8,
      fc_psi: { value: 12000, source: "High-strength mix design submittal" },
      vu_kip: 200,
    });
    const out = runAciPunchingShear(parsed);
    expect(out.detail.sqrtFcCapped).toBe(true);
    expect(out.detail.sqrtFcEffectivePsi).toBe(100);
    expect(out.detail.vcEqAPsi).toBeCloseTo(400, 6);
    expect(out.detail.phiVcPsi).toBeCloseTo(300, 6);
    expect(out.issues.some((i) => i.severity === "warning" && i.message.includes("capped at 100 psi"))).toBe(true);
  });

  it("scales concrete shear strength linearly with lightweight factor lambda and respects is_isolated_footing", () => {
    const normal = aciPunchingShear(aciPunchingShearInputSchema.parse({
      column_location: "interior",
      c1_in: 20,
      c2_in: 20,
      d_in: 24,
      fc_psi: FC_4000,
      lambda: 1.0,
      vu_kip: 200,
    }));
    const lightweight = aciPunchingShear(aciPunchingShearInputSchema.parse({
      column_location: "interior",
      c1_in: 20,
      c2_in: 20,
      d_in: 24,
      fc_psi: FC_4000,
      lambda: 0.75,
      vu_kip: 200,
    }));
    const footing = aciPunchingShear(aciPunchingShearInputSchema.parse({
      column_location: "interior",
      c1_in: 20,
      c2_in: 20,
      d_in: 24,
      fc_psi: FC_4000,
      lambda: 1.0,
      vu_kip: 200,
      is_isolated_footing: true,
    }));
    expect(normal.lambdaS).toBeCloseTo(Math.sqrt(2 / (1 + 24 / 10)), 6);
    expect(lightweight.vcPsi).toBeCloseTo(normal.vcPsi * 0.75, 5);
    expect(footing.lambdaS).toBe(1.0);
    expect(footing.vcPsi).toBeCloseTo(normal.vcPsi / normal.lambdaS, 5);
  });

  it("flags reversed free-edge shear when |vu_min| > vu_max and uses it for governing utilization", () => {
    const out = runAciPunchingShear(aciPunchingShearInputSchema.parse({
      column_location: "edge",
      c1_in: 18,
      c2_in: 18,
      d_in: 8,
      fc_psi: FC_4000,
      vu_kip: 10,
      mu_kip_ft: 140,
    }));
    expect(out.detail.vuMinPsi).toBeLessThan(0);
    expect(Math.abs(out.detail.vuMinPsi)).toBeGreaterThan(out.detail.vuMaxPsi);
    expect(out.detail.freeEdgeReversalGoverns).toBe(true);
    expect(out.detail.vuGoverningPsi).toBeCloseTo(Math.abs(out.detail.vuMinPsi), 5);
    expect(out.issues.some((i) => i.severity === "warning" && i.message.includes("Reversed shear stress"))).toBe(true);
  });

  it("emits an error issue with honest remediation scope on FAIL", () => {
    const cornerCase = ACI_PUNCHING_SHEAR_REFERENCES[3];
    if (!cornerCase) throw new Error("Missing reference case 4");
    const out = runAciPunchingShear(aciPunchingShearInputSchema.parse(cornerCase.inputs));
    expect(out.detail.status).toBe("FAIL");
    expect(out.detail.utilization).toBeGreaterThan(1);
    const err = out.issues.find((i) => i.severity === "error");
    expect(err?.message).toContain("FAIL");
    expect(err?.message).toContain("22.6.6–22.6.8");
  });

  it("fails closed on missing fc_psi source, invalid edge_offset_in, or unknown fields", () => {
    expect(aciPunchingShearInputSchema.safeParse({ column_location: "interior", c1_in: 20, c2_in: 20, d_in: 8, fc_psi: 4000, vu_kip: 100 }).success).toBe(false);
    expect(aciPunchingShearInputSchema.safeParse({ column_location: "interior", c1_in: 20, c2_in: 20, d_in: 8, fc_psi: { value: 4000, source: "" }, vu_kip: 100 }).success).toBe(false);
    expect(aciPunchingShearInputSchema.safeParse({ column_location: "interior", c1_in: 20, c2_in: 20, d_in: 8, edge_offset_in: 1, fc_psi: FC_4000, vu_kip: 100 }).success).toBe(false);
    expect(aciPunchingShearInputSchema.safeParse({ column_location: "edge", c1_in: 18, c2_in: 18, d_in: 8, edge_offset_in: 5, fc_psi: FC_4000, vu_kip: 60 }).success).toBe(false);
    expect(aciPunchingShearInputSchema.safeParse({ column_location: "interior", c1_in: 20, c2_in: 20, d_in: 8, fc_psi: FC_4000, vu_kip: 100, bogus: 1 }).success).toBe(false);
  });
});

describe("struct.aci_punching_shear live calc sheet block", () => {
  it("round-trips options cleanly and builds compact sections with zero pipe characters in cells", () => {
    const opts = aciPunchingShearSheetOptions({
      mark: "E-3",
      column_location: "edge",
      c1_in: 18,
      c2_in: 18,
      d_in: 7.5,
      fc_psi: FC_4000,
      vu_kip: 75,
      mu_kip_ft: 90,
    });
    const back = aciPunchingShearInputsFromOptions(opts);
    expect("inputs" in back).toBe(true);

    const spec = aciPunchingShearSheetSpec({ options: opts });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.template).toBe(ACI_PUNCHING_SHEAR_SHEET_ID);
    expect(spec.title).toContain("E-3");
    expect(spec.sections?.length).toBe(3);
    for (const sec of spec.sections ?? []) {
      for (const h of sec.headers) expect(h).not.toContain("|");
      for (const row of sec.rows) {
        for (const cell of row) expect(cell).not.toContain("|");
      }
    }
    const eqSection = spec.sections?.find((s) => s.title.includes("Table 22.6.5.2"));
    expect(eqSection?.rows.some((r) => r[0] === "Eq. (a)" && r[3] === "GOVERNS")).toBe(true);
    expect(spec.citations.some((c) => c.section.includes("Remediation"))).toBe(true);
  });

  it("refuses unknown block options and missing fc_psi_source", () => {
    expect(aciPunchingShearSheetSpec({ options: { column_location: "interior", c1_in: 20, c2_in: 20, d_in: 8, fc_psi: 4000, fc_psi_source: "Notes", vu_kip: 100, typo: 1 } })).toEqual({
      refused: expect.stringContaining("doesn't take typo"),
    });
    expect(aciPunchingShearSheetSpec({ options: { column_location: "interior", c1_in: 20, c2_in: 20, d_in: 8, fc_psi: 4000, vu_kip: 100 } })).toEqual({
      refused: expect.stringContaining("fc_psi.source"),
    });
  });
});
