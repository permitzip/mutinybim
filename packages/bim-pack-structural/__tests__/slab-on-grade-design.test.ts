/**
 * @jest-environment node
 *
 * Unit tests for `struct.slab_on_grade_design` (ACI 360R-10 / PCA / Westergaard
 * / ACI 318-19 §22.6.5) and its live calculation sheet block.
 */
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import {
  SLAB_ON_GRADE_DESIGN_CALC,
  SLAB_ON_GRADE_DESIGN_CALC_ID,
  SLAB_ON_GRADE_DESIGN_CALC_VERSION,
  SLAB_ON_GRADE_DESIGN_REFERENCES,
  SLAB_ON_GRADE_DESIGN_SHEET,
  runSlabOnGradeDesign,
  slabOnGradeDesignInputSchema,
  slabOnGradeDesignSheetOptions,
  slabOnGradeDesignSheetSpec,
} from "../src";

function runRaw(inputs: Record<string, unknown>) {
  return runSlabOnGradeDesign(slabOnGradeDesignInputSchema.parse(inputs));
}

describe("struct.slab_on_grade_design (ACI 360R-10 / PCA / Westergaard)", () => {
  it("passes all 4 hand-worked v1.0.0 reference cases including the edge case", () => {
    expect(SLAB_ON_GRADE_DESIGN_CALC.info.id).toBe(SLAB_ON_GRADE_DESIGN_CALC_ID);
    expect(SLAB_ON_GRADE_DESIGN_CALC.info.version).toBe(SLAB_ON_GRADE_DESIGN_CALC_VERSION);
    expect(SLAB_ON_GRADE_DESIGN_REFERENCES).toHaveLength(4);
    expect(SLAB_ON_GRADE_DESIGN_REFERENCES.filter((r) => r.edge === true)).toHaveLength(1);

    for (const refCase of SLAB_ON_GRADE_DESIGN_REFERENCES) {
      expect(refCase.calc).toBe(SLAB_ON_GRADE_DESIGN_CALC_ID);
      expect(refCase.version).toBe(SLAB_ON_GRADE_DESIGN_CALC_VERSION);
      const out = runRaw(refCase.inputs as Record<string, unknown>);
      const byKey = new Map(out.values.map((v) => [v.key, v]));
      for (const [key, expected] of Object.entries(refCase.expect)) {
        const actual = byKey.get(key);
        expect(actual).toBeDefined();
        if (typeof expected.value === "number") {
          expect(typeof actual?.value).toBe("number");
          const tol = "tol" in expected && typeof expected.tol === "number" ? expected.tol : 1e-6;
          expect(Math.abs((actual?.value as number) - expected.value)).toBeLessThanOrEqual(tol);
        } else {
          expect(actual?.value).toBe(expected.value);
        }
        if (expected.unit !== undefined) {
          expect(actual?.unit).toBe(expected.unit);
        }
      }
    }
  });

  it("keeps all CalcValue, CalcSheetInput, and CalcSheetStep keys strictly alphabetical snake_case with zero digits", () => {
    const out = runRaw(SLAB_ON_GRADE_DESIGN_REFERENCES[0]!.inputs as Record<string, unknown>);
    const alphaSnake = /^[a-z]+(?:_[a-z]+)*$/;
    for (const row of out.values) {
      expect(row.key).toMatch(alphaSnake);
    }

    const built = slabOnGradeDesignSheetOptions(SLAB_ON_GRADE_DESIGN_REFERENCES[0]!.inputs as never);
    if ("refused" in built) throw new Error(built.refused);
    const spec = slabOnGradeDesignSheetSpec({ options: built.options });
    if ("refused" in spec) throw new Error(spec.refused);
    for (const inp of spec.inputs) {
      expect(inp.key).toMatch(alphaSnake);
    }
    for (const step of spec.steps) {
      expect(step.key).toMatch(alphaSnake);
    }
  });

  it("handles dual-wheel interaction boost below 3l and no boost at or above 3l", () => {
    const base = {
      thickness_in: 8.0,
      fc_psi: 4000,
      subgrade_modulus_pci: 150,
      wheel_load_lb: 8500,
      contact_area_in2: 36,
      load_position: "interior" as const,
    };
    const close = runRaw({ ...base, wheel_spacing_in: 36 });
    const far = runRaw({ ...base, wheel_spacing_in: 120 });
    const solo = runRaw(base);

    expect(close.detail.dualWheelFactor).toBeGreaterThan(1.1);
    expect(far.detail.dualWheelFactor).toBe(1);
    expect(solo.detail.dualWheelFactor).toBe(1);
    expect(close.detail.interiorStressPsi).toBeGreaterThan(far.detail.interiorStressPsi);
    expect(far.detail.interiorStressPsi).toBeCloseTo(solo.detail.interiorStressPsi, 4);
  });

  it("applies dowel joint load transfer (1 - LT) to edge stress and evaluates uniform aisle hogging stress", () => {
    const base = {
      thickness_in: 8.0,
      fc_psi: 4000,
      subgrade_modulus_pci: 150,
      wheel_load_lb: 8500,
      contact_area_in2: 36,
      load_position: "edge" as const,
      uniform_load_psf: 1200,
    };
    const freeEdge = runRaw({ ...base, load_transfer_factor: 0 });
    const doweled = runRaw({ ...base, load_transfer_factor: 0.25 });

    expect(doweled.detail.edgeStressPsi).toBeCloseTo(0.75 * freeEdge.detail.edgeFreeStressPsi, 2);
    expect(doweled.detail.uniformAisleStressPsi).toBeGreaterThan(250);
    expect(doweled.detail.governingLoadCase).toBe("uniform_aisle");
  });

  it("reduces punching shear coefficient for elongated rectangular baseplates (beta > 2) and caps sqrt(f'c) at 100 psi", () => {
    const square = runRaw({
      thickness_in: 8,
      fc_psi: 12000,
      subgrade_modulus_pci: 150,
      wheel_load_lb: 10000,
      plate_length_in: 6,
      plate_width_in: 6,
    });
    const elongated = runRaw({
      thickness_in: 8,
      fc_psi: 12000,
      subgrade_modulus_pci: 150,
      wheel_load_lb: 10000,
      plate_length_in: 18,
      plate_width_in: 6,
    });

    expect(square.detail.punchingCoeff).toBe(4);
    expect(elongated.detail.aspectRatioBeta).toBe(3);
    expect(elongated.detail.punchingCoeff).toBeCloseTo(2 + 4 / 3, 4);
    const expectedCap = 0.75 * 4 * 1.0 * 100 * square.detail.punchingPerimeterIn * square.detail.effectiveDepthIn;
    expect(square.detail.punchingCapacityLb).toBeCloseTo(expectedCap, 1);
  });

  it("refuses ambiguous or invalid inputs cleanly", () => {
    expect(
      slabOnGradeDesignInputSchema.safeParse({
        thickness_in: 8,
        fc_psi: 4000,
        subgrade_modulus_pci: 150,
        wheel_load_lb: 8500,
      }).success,
    ).toBe(false);

    expect(
      slabOnGradeDesignInputSchema.safeParse({
        thickness_in: 8,
        fc_psi: 4000,
        subgrade_modulus_pci: 150,
        wheel_load_lb: 8500,
        contact_area_in2: 36,
        plate_length_in: 6,
        plate_width_in: 6,
      }).success,
    ).toBe(false);

    expect(
      slabOnGradeDesignInputSchema.safeParse({
        thickness_in: 6,
        fc_psi: 4000,
        subgrade_modulus_pci: 150,
        wheel_load_lb: 8500,
        contact_area_in2: 36,
        effective_depth_in: 6,
      }).success,
    ).toBe(false);

    const refusedUnknown = slabOnGradeDesignSheetSpec({
      options: {
        thickness_in: 8,
        fc_psi: 4000,
        subgrade_modulus_pci: 150,
        wheel_load_lb: 8500,
        contact_area_in2: 36,
        not_a_real_option: 123,
      },
    });
    expect("refused" in refusedUnknown).toBe(true);
  });

  it("renders a pipe-free, token-resolved live calc sheet for both PASS and FAIL cases", () => {
    for (const refCase of [SLAB_ON_GRADE_DESIGN_REFERENCES[0]!, SLAB_ON_GRADE_DESIGN_REFERENCES[2]!]) {
      const built = slabOnGradeDesignSheetOptions(refCase.inputs as never);
      if ("refused" in built) throw new Error(built.refused);
      const spec = SLAB_ON_GRADE_DESIGN_SHEET.build({ elements: {} } as never, { options: built.options });
      if ("refused" in spec) throw new Error(spec.refused);

      for (const sec of spec.sections ?? []) {
        for (const h of sec.headers) expect(h).not.toContain("|");
        for (const row of sec.rows) {
          for (const cell of row) expect(cell).not.toContain("|");
        }
      }
      expect(spec.result?.label ?? "").not.toContain("|");

      const ev = evaluateCalcSheet({ elements: {} }, spec, { tables: { table: () => null }, limits: {} });
      if ("refused" in ev) throw new Error(ev.refused);
      const rendered = renderCalcSheet(spec, ev).text;
      expect(rendered).not.toMatch(/\{[a-z_]+\}/);
      expect(rendered).toContain(refCase.expect.status?.value === "pass" ? "PASS" : "FAIL");
    }
  });
});
