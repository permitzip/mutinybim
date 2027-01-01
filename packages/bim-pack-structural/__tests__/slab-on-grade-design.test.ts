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

  it("bounds equal wheel pairs unless an interaction analysis is supplied", () => {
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

    for (const pair of [close, far]) {
      expect(pair.detail.dualWheelFactor).toBe(2);
      expect(pair.detail.interiorStressPsi).toBeCloseTo(2 * solo.detail.interiorStressPsi, 5);
      expect(pair.detail.status).toBe("fail");
    }
    expect(solo.detail.dualWheelFactor).toBe(1);
    const sourced = {
      ...base, wheel_spacing_in: 120, wheel_interaction_factor: 1,
      wheel_interaction_source: "Synthetic pair, independent panels",
    };
    expect(runRaw(sourced).detail.interiorStressPsi).toBeCloseTo(solo.detail.interiorStressPsi, 5);
    expect(runRaw(sourced).detail.status).toBe("pass");
    const payload = slabOnGradeDesignSheetOptions(sourced);
    if ("refused" in payload) throw new Error(payload.refused);
    expect(payload.options).toMatchObject(sourced);
    for (const invalid of [
      { wheel_spacing_in: 6 },
      { wheel_spacing_in: 7, contact_area_in2: undefined, plate_length_in: 8, plate_width_in: 6 },
      { wheel_spacing_in: undefined },
      { wheel_interaction_factor: undefined },
      { wheel_interaction_factor: 0.99 },
      { wheel_interaction_factor: 2.01 },
      { wheel_interaction_source: " " },
    ]) {
      expect(slabOnGradeDesignInputSchema.safeParse({ ...sourced, ...invalid }).success).toBe(false);
    }
  });

  it("uses equilibrium density for lightweight concrete and honors tested rupture", () => {
    const inputs = {
      thickness_in: 8, fc_psi: 4000, subgrade_modulus_pci: 150, concrete_unit_weight_pcf: 110,
      wheel_load_lb: 8500, contact_area_in2: 36,
    };
    const result = runRaw(inputs).detail;
    expect(result.lambdaConcrete).toBeCloseTo(0.825, 6);
    expect(result.concreteModulusPsi).toBeCloseTo(33 * 110 ** 1.5 * Math.sqrt(4000), 3);
    expect(result.modulusOfRupturePsi).toBeCloseTo(7.5 * 0.825 * Math.sqrt(4000), 4);
    expect(runRaw({ ...inputs, lambda_concrete: 0.75 }).detail.modulusOfRupturePsi).toBeCloseTo(7.5 * 0.75 * Math.sqrt(4000), 4);
    expect(runRaw({ ...inputs, modulus_of_rupture_psi: 480 }).detail.modulusOfRupturePsi).toBe(480);
    const payload = slabOnGradeDesignSheetOptions(inputs);
    if ("refused" in payload) throw new Error(payload.refused);
    expect(payload.options).not.toHaveProperty("lambda_concrete");
    const heavy = { ...inputs, concrete_unit_weight_pcf: 165 };
    expect(slabOnGradeDesignInputSchema.safeParse(heavy).success).toBe(false);
    expect(runRaw({ ...heavy, concrete_modulus_psi: 4200000 }).detail.concreteModulusPsi).toBe(4200000);
    expect(runRaw({ ...payload.options, concrete_unit_weight_pcf: 150 }).detail.lambdaConcrete).toBe(1);
  });

  it("honors the joint layout and verifies the first passing half-inch increment", () => {
    const base = SLAB_ON_GRADE_DESIGN_REFERENCES[0]!.inputs as Record<string, unknown>;
    expect(runRaw({ ...base, thickness_in: 11 }).detail.status).toBe("fail");
    expect(runRaw({ ...base, thickness_in: 11.5 }).detail.status).toBe("pass");
    expect(runRaw({ ...base, joint_spacing_ft: 42 }).detail.recommendedThicknessIn).toBe(14);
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

    expect(runRaw(base).detail.edgeStressPsi).toBeCloseTo(freeEdge.detail.edgeFreeStressPsi, 4);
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
    const first = SLAB_ON_GRADE_DESIGN_REFERENCES[0]!;
    const passing = {
      inputs: { ...(first.inputs as Record<string, unknown>), thickness_in: 11.5 },
      expect: { status: { value: "pass" } },
    };
    for (const refCase of [first, SLAB_ON_GRADE_DESIGN_REFERENCES[2]!, passing]) {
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

describe("critical sections at a free face", () => {
  const base = { thickness_in: 8, fc_psi: 4000, subgrade_modulus_pci: 150,
    wheel_load_lb: 10000, plate_length_in: 10, plate_width_in: 6 };
  it("uses the shorter orientation at the edge, including a combined check", () => {
    const perimeter = (load_position: string) => runRaw({ ...base, load_position }).detail.punchingPerimeterIn;
    expect(perimeter("interior")).toBe(56);
    expect(perimeter("edge")).toBe(34);
    expect(perimeter("interior_and_edge")).toBe(34);
    expect(perimeter("corner")).toBe(22);
    expect(runRaw({ ...base, plate_length_in: 6, plate_width_in: 10 }).detail.punchingPerimeterIn).toBe(34);
  });
  it("rejects an overloaded corner even when the same circular load passes the interior shear check", () => {
    const wheel = { thickness_in: 6, fc_psi: 3000, subgrade_modulus_pci: 50,
      contact_area_in2: 25, wheel_load_lb: 10000 };
    const corner = runRaw({ ...wheel, load_position: "corner" }).detail;
    expect(corner.punchingPerimeterIn).toBeCloseTo(13.6073, 4);
    expect(corner.punchingCapacityLb).toBeCloseTo(10061.6, 1);
    expect(corner.punchingOk).toBe(false);
    expect(runRaw({ ...wheel, load_position: "interior" }).detail.punchingOk).toBe(true);
  });
  it("counts both loads when circular critical perimeters meet", () => {
    const pair = { thickness_in: 8, fc_psi: 4000, subgrade_modulus_pci: 150,
      contact_area_in2: Math.PI * 9, wheel_load_lb: 10000 };
    expect(runRaw({ ...pair, wheel_spacing_in: 12 }).detail.factoredPunchingLoadLb).toBe(32000);
    expect(runRaw({ ...pair, wheel_spacing_in: 13 }).detail.factoredPunchingLoadLb).toBe(16000);
  });
  it("includes the depth reduction and critical-section term in resistance", () => {
    const thick = runRaw({ ...base, thickness_in: 24 }).detail;
    expect(thick.punchingSizeFactor).toBeCloseTo(Math.sqrt(2 / 2.8), 9);
    expect(thick.punchingCapacityLb).toBeCloseTo(0.75 * 4 * Math.sqrt(4000 * 2 / 2.8) * 58 * 18, 5);
    const wide = runRaw({ ...base, plate_length_in: 36, plate_width_in: 36 }).detail;
    expect(wide.punchingCoeff).toBeCloseTo(2 + 30 * 6 / 120, 9);
  });
});
