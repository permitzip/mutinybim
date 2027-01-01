// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * ACI 318-19 §16.5 Concrete Corbel & Bracket Design (`struct.rc_corbel_bracket`)
 * unit tests, reference verification, edge physics, and live sheet block tests.
 */
import {
  RC_CORBEL_BRACKET_CALC,
  RC_CORBEL_BRACKET_CALC_ID,
  RC_CORBEL_BRACKET_CALC_VERSION,
  RC_CORBEL_BRACKET_EXAMPLE,
  RC_CORBEL_BRACKET_REFERENCES,
  RC_CORBEL_BRACKET_SHEET,
  rcCorbelBracket,
  rcCorbelBracketInputSchema,
  rcCorbelBracketInputsFromOptions,
  rcCorbelBracketSheetOptions,
  rcCorbelBracketSheetSpec,
  runRcCorbelBracket,
  type RcCorbelBracketInput,
} from "../src";

const parseAndRun = (input: RcCorbelBracketInput) => runRcCorbelBracket(rcCorbelBracketInputSchema.parse(input));

describe("struct.rc_corbel_bracket reference cases & contract", () => {
  it("exposes 4 hand-worked reference cases pinned to 1.0.0 with at least one edge case", () => {
    expect(RC_CORBEL_BRACKET_CALC.info.id).toBe(RC_CORBEL_BRACKET_CALC_ID);
    expect(RC_CORBEL_BRACKET_CALC.info.version).toBe(RC_CORBEL_BRACKET_CALC_VERSION);
    expect(RC_CORBEL_BRACKET_REFERENCES).toHaveLength(4);
    expect(RC_CORBEL_BRACKET_REFERENCES.some((c) => c.edge === true)).toBe(true);
    for (const refCase of RC_CORBEL_BRACKET_REFERENCES) {
      expect(refCase.version).toBe("1.0.0");
      const out = runRcCorbelBracket(rcCorbelBracketInputSchema.parse(refCase.inputs));
      const byName = new Map(out.values.map((v) => [v.key, v]));
      for (const [field, expected] of Object.entries(refCase.expect)) {
        const got = byName.get(field);
        expect(got).toBeDefined();
        if (typeof expected.value === "number" && "tol" in expected) {
          expect(typeof got?.value).toBe("number");
          expect(Math.abs((got?.value as number) - expected.value)).toBeLessThanOrEqual(expected.tol);
        } else {
          expect(got?.value).toBe(expected.value);
        }
      }
    }
  });

  it("uses strictly alphabetical snake_case value keys with zero digits and cites every value", () => {
    const out = parseAndRun(RC_CORBEL_BRACKET_EXAMPLE);
    expect(out.issues.filter((i) => i.severity === "error")).toEqual([]);
    for (const row of out.values) {
      expect(row.key).toMatch(/^[a-z]+(?:_[a-z]+)*$/);
      expect(row.cite.length).toBeGreaterThan(0);
    }
  });
});

describe("struct.rc_corbel_bracket ACI 318-19 engineering physics", () => {
  it("computes effective depth from cover_to_tie_centroid_in when effective_depth_in is omitted", () => {
    const { effective_depth_in: _omitted, ...rest } = RC_CORBEL_BRACKET_EXAMPLE;
    const detail = rcCorbelBracket(rcCorbelBracketInputSchema.parse({ ...rest, cover_to_tie_centroid_in: 2.5 }));
    expect(detail.effectiveDepthIn).toBeCloseTo(19.5, 6);
    expect(detail.coverToCentroidIn).toBeCloseTo(2.5, 6);
  });

  it("enforces mandatory Nuc >= 0.2 Vu unless special_provisions_prevent_tension is true", () => {
    const enforced = parseAndRun({ ...RC_CORBEL_BRACKET_EXAMPLE, vu_kips: 80, nuc_kips: 0 });
    expect(enforced.detail.nucDesignKips).toBeCloseTo(16.0, 4);
    expect(enforced.detail.nucMinGoverned).toBe(true);
    expect(enforced.issues.some((i) => i.severity === "warning" && i.message.includes("16.5.3.5"))).toBe(true);

    const exempt = parseAndRun({
      ...RC_CORBEL_BRACKET_EXAMPLE,
      vu_kips: 80,
      nuc_kips: 0,
      special_provisions_prevent_tension: true,
    });
    expect(exempt.detail.nucDesignKips).toBe(0);
    expect(exempt.detail.nucMinGoverned).toBe(false);
    expect(exempt.detail.anIn2).toBe(0);
  });

  it("flags nuc_limit_ok = false when Nuc > Vu per §16.5.1.1(b)", () => {
    const out = parseAndRun({ ...RC_CORBEL_BRACKET_EXAMPLE, vu_kips: 50, nuc_kips: 60 });
    expect(out.detail.nucLimitOk).toBe(false);
    expect(out.detail.overallPass).toBe(false);
    expect(out.detail.status).toBe("FAIL");
    expect(out.detail.failedChecks).toContain("nuc_upper_limit");
  });

  it("caps shear-friction fy at 60,000 psi per §22.9.1.4 when Grade 80 steel is supplied", () => {
    const g60 = rcCorbelBracket(rcCorbelBracketInputSchema.parse({ ...RC_CORBEL_BRACKET_EXAMPLE, fy_psi: 60000 }));
    const g80 = parseAndRun({ ...RC_CORBEL_BRACKET_EXAMPLE, fy_psi: 80000 });
    expect(g80.detail.fyShearFrictionCapped).toBe(true);
    expect(g80.detail.fyShearFrictionPsi).toBe(60000);
    expect(g80.detail.avfIn2).toBeCloseTo(g60.avfIn2, 6);
    expect(g80.detail.anIn2).toBeLessThan(g60.anIn2);
    expect(g80.issues.some((i) => i.severity === "warning" && i.message.includes("22.9.1.4"))).toBe(true);
  });

  it("evaluates all-lightweight and cold-joint interface friction and span-reduced shear cap", () => {
    const alwCold = rcCorbelBracket(
      rcCorbelBracketInputSchema.parse({
        ...RC_CORBEL_BRACKET_EXAMPLE,
        concrete_type: "all_lightweight",
        interface_condition: "roughened_cold_joint",
        fc_psi: 6000,
      }),
    );
    expect(alwCold.lambda).toBe(0.75);
    expect(alwCold.muFriction).toBeCloseTo(0.75, 6);
    expect(alwCold.shearCapStressPsi).toBeCloseTo(716);
    const edge = rcCorbelBracket(rcCorbelBracketInputSchema.parse({
      ...RC_CORBEL_BRACKET_EXAMPLE, concrete_type: "sand_lightweight", shear_span_in: 20, fc_psi: 3000,
    }));
    expect(edge.shearCapStressPsi).toBeCloseTo(390);

    const unroughened = rcCorbelBracket(
      rcCorbelBracketInputSchema.parse({
        ...RC_CORBEL_BRACKET_EXAMPLE,
        concrete_type: "normalweight",
        interface_condition: "unroughened_cold_joint",
        fc_psi: 6000,
      }),
    );
    expect(unroughened.muFriction).toBeCloseTo(0.6, 6);
    expect(unroughened.shearCapStressPsi).toBe(800);
  });

  it("applies §22.8.3.2 confinement modifier sqrt(A2/A1) <= 2.0 when confinement_area_in2 is supplied", () => {
    const unconfined = rcCorbelBracket(rcCorbelBracketInputSchema.parse(RC_CORBEL_BRACKET_EXAMPLE));
    const confined = rcCorbelBracket(
      rcCorbelBracketInputSchema.parse({
        ...RC_CORBEL_BRACKET_EXAMPLE,
        confinement_area_in2: 84 * 4, // sqrt(4) = 2.0
      }),
    );
    const overConfined = rcCorbelBracket(
      rcCorbelBracketInputSchema.parse({
        ...RC_CORBEL_BRACKET_EXAMPLE,
        confinement_area_in2: 84 * 9, // capped at 2.0
      }),
    );
    expect(confined.bearingConfinementFactor).toBeCloseTo(2.0, 6);
    expect(confined.phiBnKips).toBeCloseTo(unconfined.phiBnKips * 2, 4);
    expect(overConfined.bearingConfinementFactor).toBeCloseTo(2.0, 6);
  });

  it("auto-recommends primary steel Asc and closed horizontal stirrups Ah when omitted and checks insufficient provided steel", () => {
    const { provided_asc_in2: _a, provided_ah_in2: _h, ...autoInputs } = RC_CORBEL_BRACKET_EXAMPLE;
    const autoOut = parseAndRun(autoInputs);
    expect(autoOut.detail.ascAutoRecommended).toBe(true);
    expect(autoOut.detail.ahAutoRecommended).toBe(true);
    expect(autoOut.detail.primarySteelOk).toBe(false);
    expect(autoOut.detail.stirrupSteelOk).toBe(false);
    expect(autoOut.detail.status).toBe("REQUIRED AREA");
    expect(autoOut.detail.overallPass).toBe(false);
    expect(autoOut.detail.recommendedPrimaryBars).toContain("#");
    expect(autoOut.detail.recommendedStirrups).toContain("closed ties");

    const underSteel = parseAndRun({
      ...RC_CORBEL_BRACKET_EXAMPLE,
      provided_asc_in2: 0.9,
      provided_ah_in2: 0.2,
    });
    expect(underSteel.detail.primarySteelOk).toBe(false);
    expect(underSteel.detail.stirrupSteelOk).toBe(false);
    expect(underSteel.detail.status).toBe("FAIL");
  });

  it("rejects invalid geometric and schema inputs fail-closed", () => {
    expect(rcCorbelBracketInputSchema.safeParse({ ...RC_CORBEL_BRACKET_EXAMPLE, bearing_plate_width_in: 20 }).success).toBe(false);
    expect(rcCorbelBracketInputSchema.safeParse({ ...RC_CORBEL_BRACKET_EXAMPLE, effective_depth_in: 24 }).success).toBe(false);
    expect(rcCorbelBracketInputSchema.safeParse({ ...RC_CORBEL_BRACKET_EXAMPLE, cover_to_tie_centroid_in: 2 }).success).toBe(false);
    expect(rcCorbelBracketInputSchema.safeParse({ ...RC_CORBEL_BRACKET_EXAMPLE, depth_at_outer_bearing_in: 25 }).success).toBe(false);
    expect(rcCorbelBracketInputSchema.safeParse({ ...RC_CORBEL_BRACKET_EXAMPLE, confinement_area_in2: 20 }).success).toBe(false);
    expect(rcCorbelBracketInputSchema.safeParse({ ...RC_CORBEL_BRACKET_EXAMPLE, unknownField: 1 }).success).toBe(false);
  });
});

describe("struct.rc_corbel_bracket live sheet block", () => {
  it("round-trips sheet options and builds a pipe-free CalcSheetSpec with zero unresolved tokens", () => {
    const built = rcCorbelBracketSheetOptions(RC_CORBEL_BRACKET_EXAMPLE);
    expect("options" in built).toBe(true);
    if (!("options" in built)) return;

    const back = rcCorbelBracketInputsFromOptions(built.options);
    expect("inputs" in back).toBe(true);

    const spec = rcCorbelBracketSheetSpec({ options: built.options });
    expect("template" in spec).toBe(true);
    if (!("template" in spec)) return;

    expect(spec.template).toBe(RC_CORBEL_BRACKET_CALC_ID);
    expect(RC_CORBEL_BRACKET_SHEET.id).toBe(RC_CORBEL_BRACKET_CALC_ID);
    expect(spec.sections?.length).toBeGreaterThanOrEqual(3);

    // Pipe-free cells and single-line headers
    for (const sec of spec.sections ?? []) {
      for (const hdr of sec.headers) {
        expect(hdr).not.toContain("|");
        expect(hdr).not.toContain("\n");
      }
      for (const row of sec.rows) {
        for (const cell of row) {
          expect(cell).not.toContain("|");
        }
      }
    }

    // All step formula tokens must resolve to input keys and contain zero digits
    const inputNames = new Set(spec.inputs.map((inp) => inp.key));
    for (const inp of spec.inputs) expect(inp.key).toMatch(/^[a-z]+(?:_[a-z]+)*$/);
    for (const step of spec.steps) {
      expect(step.key).toMatch(/^[a-z]+(?:_[a-z]+)*$/);
      for (const match of step.formula.matchAll(/\{([^}]+)\}/g)) {
        expect(inputNames.has(match[1] ?? "")).toBe(true);
      }
    }

    const refusedUnknown = rcCorbelBracketInputsFromOptions({ ...built.options, bogusOption: 1 });
    expect("refused" in refusedUnknown).toBe(true);
  });
});
