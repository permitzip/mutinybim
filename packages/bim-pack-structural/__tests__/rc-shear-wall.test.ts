// SPDX-License-Identifier: Apache-2.0
/**
 * Unit tests for `struct.rc_shear_wall` (ACI 318-19 Chapter 11 & §18.10) and its
 * live calculation sheet block (`rcShearWallSheetSpec` / `rcShearWallSheetOptions`).
 */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import {
  RC_SHEAR_WALL_CALC,
  RC_SHEAR_WALL_CALC_ID,
  RC_SHEAR_WALL_EXAMPLE,
  RC_SHEAR_WALL_REFERENCES,
  RC_SHEAR_WALL_SHEET,
  rcShearWall,
  rcShearWallInputSchema,
  rcShearWallInputsFromOptions,
  rcShearWallSheetOptions,
  rcShearWallSheetSpec,
  runRcShearWall,
  wallAlphaC,
  type RcShearWallInput,
} from "../src";

const SRC = "Synthetic test structural notes";
const s = (value: number) => ({ value, source: SRC });

const EMPTY_MODEL: ModelState = {
  modelId: "rc-shear-wall-test",
  revision: 1 as Revision,
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

function makeWall(overrides: Partial<RcShearWallInput> = {}): RcShearWallInput {
  return {
    mark: "SW-T1",
    category: "special",
    vu_amplified: true,
    lw_in: 180,
    h_in: 12,
    hw_in: 420,
    h_story_in: 144,
    fc_psi: s(5000),
    fy_psi: s(60000),
    lambda: 1,
    curtains: 2,
    transverse_bars: { bar_size: "#4", spacing_in: 10 },
    longitudinal_bars: { bar_size: "#4", spacing_in: 10 },
    boundary_bars: { count: 6, bar_size: "#7" },
    lbe_in: 24,
    cover_in: 2,
    pu_kip: 450,
    vu_kip: 260,
    mu_kip_ft: 3200,
    delta_u_over_hw: 0.006,
    flexure_controlled_shear: true,
    shear_cap_mode: "single_wall",
    friction_mu: 1.0,
    check_sliding: true,
    ...overrides,
  };
}

describe("struct.rc_shear_wall — ACI 318-19 Chapter 11 & §18.10", () => {
  it("computes wall aspect ratio coefficient alpha_c per §11.5.4.3 / §18.10.4.1", () => {
    expect(wallAlphaC(0.8)).toBe(3.0);
    expect(wallAlphaC(1.5)).toBe(3.0);
    expect(wallAlphaC(1.75)).toBeCloseTo(2.5, 6);
    expect(wallAlphaC(2.0)).toBe(2.0);
    expect(wallAlphaC(3.5)).toBe(2.0);
  });

  it("passes all 4 pinned synthetic hand-worked reference cases", () => {
    expect(RC_SHEAR_WALL_REFERENCES).toHaveLength(4);
    for (const ref of RC_SHEAR_WALL_REFERENCES) {
      const parsed = rcShearWallInputSchema.parse(ref.inputs);
      const out = runRcShearWall(parsed);
      const valueMap = new Map(out.values.map((v) => [v.key, v]));
      for (const [key, exp] of Object.entries(ref.expect)) {
        const row = valueMap.get(key);
        expect(row).toBeDefined();
        if (typeof exp.value === "number") {
          expect(typeof row?.value).toBe("number");
          const tol = "tol" in exp && typeof exp.tol === "number" ? exp.tol : 1e-6;
          expect(Math.abs((row?.value as number) - exp.value)).toBeLessThanOrEqual(tol);
        } else {
          expect(row?.value).toBe(exp.value);
        }
      }
    }
  });

  it("evaluates passing special wall (Case 1) with exact strain-compatibility P-M equilibrium", () => {
    const parsed = rcShearWallInputSchema.parse(RC_SHEAR_WALL_EXAMPLE);
    const r = rcShearWall(parsed);

    expect(r.status).toBe("PASS");
    expect(r.failedChecks).toEqual([]);
    expect(r.hwOverLw).toBeCloseTo(420 / 180, 6);
    expect(r.alphaC).toBe(2.0);
    expect(r.rhoT).toBeCloseTo((2 * 0.2) / (12 * 10), 6);
    expect(r.rhoL).toBeCloseTo((2 * 0.2) / (12 * 10), 6);
    expect(r.asBoundaryEachIn2).toBeCloseTo(3.6, 6);
    expect(r.asWebVertIn2).toBeCloseTo(5.28, 6);
    expect(r.asTotalVertIn2).toBeCloseTo(12.48, 6);
    expect(r.vnKip).toBeCloseTo(737.47, 1);
    expect(r.phiShear).toBe(0.75);
    expect(r.phiVnKip).toBeCloseTo(553.1, 1);
    expect(r.cIn).toBeGreaterThan(15);
    expect(r.cIn).toBeLessThan(r.cLimitIn!);
    expect(r.phiFlexure).toBe(0.9);
    expect(r.ductilityClass).toBe("tension_controlled");
    expect(r.phiMnKipFt).toBeGreaterThan(3200);
    expect(r.sbeStatus).toBe("not_required");
    expect(r.phiVnSlidingKip).toBeCloseTo(899.1, 1);
    expect(r.slidingOk).toBe(true);
  });

  it("defaults special wall phi_v to 0.60 (§21.2.4.1) and triggers SBE by both displacement and stress methods", () => {
    const parsed = rcShearWallInputSchema.parse({
      mark: "SW-SBE",
      category: "special",
      vu_amplified: true,
      lw_in: 144,
      h_in: 12,
      hw_in: 432,
      fc_psi: s(4000),
      fy_psi: s(60000),
      curtains: 2,
      rho_t: 0.0025,
      s_t_in: 12,
      rho_l: 0.0025,
      s_l_in: 12,
      as_boundary_in2: 6.0,
      lbe_in: 16,
      cover_in: 2,
      pu_kip: 1200,
      vu_kip: 350,
      mu_kip_ft: 4200,
      delta_u_over_hw: 0.012,
    });
    const r = rcShearWall(parsed);

    expect(r.phiShear).toBe(0.6);
    expect(r.shearOk).toBe(false);
    expect(r.sbeStressTriggered).toBe(true);
    expect(r.sbeDisplacementTriggered).toBe(true);
    expect(r.sbeStatus).toBe("required");
    expect(r.lbeReqIn).toBeCloseTo(Math.max(r.cIn - 0.1 * 144, r.cIn / 2), 6);
    expect(r.lbeReqIn!).toBeGreaterThan(16);
    expect(r.sbeLengthOk).toBe(false);
    expect(r.failedChecks).toContain("shear");
    expect(r.failedChecks).toContain("sbe_length");
    expect(r.status).toBe("FAIL");
  });

  it("caps ordinary Vn at 8·Acv·√f'c in both modes and checks §22.9 sliding", () => {
    const single = rcShearWall(
      rcShearWallInputSchema.parse({
        category: "ordinary",
        lw_in: 180,
        h_in: 10,
        hw_in: 144,
        fc_psi: s(4000),
        fy_psi: s(60000),
        curtains: 2,
        rho_t: 0.009,
        s_t_in: 8,
        rho_l: 0.004,
        s_l_in: 12,
        pu_kip: 150,
        vu_kip: 620,
        mu_kip_ft: 2200,
        shear_cap_mode: "single_wall",
        friction_mu: 0.6,
      }),
    );
    expect(single.alphaC).toBe(3.0);
    expect(single.vnCapped).toBe(true);
    expect(single.vnKip).toBeCloseTo(single.vnMaxSingleKip, 4);
    expect(single.shearOk).toBe(true);
    expect(single.slidingOk).toBe(false);
    expect(single.sbeStatus).toBe("not_applicable");
    expect(single.failedChecks).toContain("sliding");

    const group = rcShearWall(
      rcShearWallInputSchema.parse({
        category: "ordinary",
        lw_in: 180,
        h_in: 10,
        hw_in: 144,
        fc_psi: s(4000),
        fy_psi: s(60000),
        curtains: 2,
        rho_t: 0.009,
        s_t_in: 8,
        rho_l: 0.004,
        s_l_in: 12,
        pu_kip: 150,
        vu_kip: 620,
        mu_kip_ft: 2200,
        shear_cap_mode: "wall_group",
        friction_mu: 1.4,
      }),
    );
    expect(group.vnKip).toBeCloseTo(group.vnMaxGroupKip, 4);
    expect(group.vnMaxGroupKip).toBeCloseTo(group.vnMaxSingleKip, 4);
  });

  it("shifts neutral axis depth c smaller under net axial tension Pu < 0 vs compression Pu > 0", () => {
    const base: RcShearWallInput = {
      category: "special",
      vu_amplified: true,
      lw_in: 160,
      h_in: 12,
      hw_in: 280,
      fc_psi: s(5000),
      fy_psi: s(60000),
      curtains: 2,
      rho_t: 0.0035,
      s_t_in: 10,
      rho_l: 0.0035,
      s_l_in: 10,
      as_boundary_in2: 4.8,
      lbe_in: 20,
      cover_in: 2,
      pu_kip: 300,
      vu_kip: 220,
      mu_kip_ft: 1600,
      flexure_controlled_shear: true,
    };
    const comp = rcShearWall(rcShearWallInputSchema.parse(base));
    const tens = rcShearWall(rcShearWallInputSchema.parse({ ...base, pu_kip: -180 }));

    expect(tens.cIn).toBeLessThan(comp.cIn);
    expect(tens.phiFlexure).toBe(0.9);
    expect(tens.phiMnKipFt).toBeLessThan(comp.phiMnKipFt);
    expect(tens.clampingKip).toBeLessThan(comp.clampingKip);
    expect(tens.status).toBe("PASS");
    expect(tens.alphaC).toBeCloseTo(1.625);
    const evaluate = (changes: Partial<RcShearWallInput>) => rcShearWall(rcShearWallInputSchema.parse({ ...base, ...changes }));
    expect(evaluate({ vu_amplified: false }).status).toBe("NOT CHECKED");
    expect(evaluate({ vu_amplified: undefined }).status).toBe("NOT CHECKED");
    expect(evaluate({ pu_kip: -1000 }).alphaC).toBe(0);
    expect(evaluate({ fy_psi: s(80000) }).clampingKip).toBeCloseTo(comp.clampingKip);
  });

  it("enforces minimum web steel ratios, two curtains (§18.10.2.2), max spacing (<= 18 in), and squat special rho_l >= rho_t", () => {
    const failMinAndCurtains = rcShearWall(
      rcShearWallInputSchema.parse({
        category: "special",
        vu_amplified: true,
        lw_in: 120,
        h_in: 10,
        hw_in: 240,
        fc_psi: s(4000),
        fy_psi: s(60000),
        curtains: 1,
        rho_t: 0.002,
        s_t_in: 20,
        rho_l: 0.0018,
        s_l_in: 20,
        pu_kip: 100,
        vu_kip: 120,
        mu_kip_ft: 500,
      }),
    );
    expect(failMinAndCurtains.failedChecks).toEqual(
      expect.arrayContaining(["min_rho_t", "min_rho_l", "curtains", "spacing_t", "spacing_l", "squat_rho_l"]),
    );
    expect(failMinAndCurtains.status).toBe("FAIL");
  });

  it("emits Not checked warning when explicit rho_t/rho_l omit bar spacings", () => {
    const out = runRcShearWall(
      rcShearWallInputSchema.parse({
        category: "ordinary",
        lw_in: 120,
        h_in: 8,
        hw_in: 144,
        fc_psi: s(4000),
        fy_psi: s(60000),
        curtains: 1,
        rho_t: 0.003,
        rho_l: 0.003,
        pu_kip: 80,
        vu_kip: 80,
        mu_kip_ft: 300,
      }),
    );
    expect(out.issues.some((iss) => iss.severity === "warning" && iss.message.startsWith("Not checked:"))).toBe(true);
  });

  it("rejects invalid / conflicting inputs with clear schema issues", () => {
    expect(
      rcShearWallInputSchema.safeParse({
        ...makeWall(),
        rho_t: 0.003, // conflicts with transverse_bars
      }).success,
    ).toBe(false);

    expect(
      rcShearWallInputSchema.safeParse({
        ...makeWall(),
        as_boundary_in2: 3.0, // conflicts with boundary_bars
      }).success,
    ).toBe(false);

    expect(
      rcShearWallInputSchema.safeParse({
        ...makeWall({ lbe_in: 3, cover_in: 2 }), // lbe < 2*cover
      }).success,
    ).toBe(false);
  });

  it("round-trips live calc sheet options and builds a valid CalcSheetSpec", () => {
    const built = rcShearWallSheetOptions(RC_SHEAR_WALL_EXAMPLE);
    expect("options" in built).toBe(true);
    if (!("options" in built)) return;

    const restored = rcShearWallInputsFromOptions(built.options);
    expect("inputs" in restored).toBe(true);

    const spec = rcShearWallSheetSpec({ options: built.options });
    expect("refused" in spec).toBe(false);
    if ("refused" in spec) return;
    expect(spec.template).toBe(RC_SHEAR_WALL_CALC_ID);
    expect(spec.sections?.length).toBe(3);
    expect(spec.title).toContain("SW-1");

    const builtViaTemplate = RC_SHEAR_WALL_SHEET.build(EMPTY_MODEL, { options: built.options });
    expect("refused" in builtViaTemplate).toBe(false);

    const refusedUnknown = rcShearWallInputsFromOptions({ ...built.options, unknown_option: 42 });
    expect("refused" in refusedUnknown).toBe(true);
  });

  it("registers metadata cleanly on RC_SHEAR_WALL_CALC", () => {
    expect(RC_SHEAR_WALL_CALC.info.id).toBe(RC_SHEAR_WALL_CALC_ID);
    expect(RC_SHEAR_WALL_CALC.info.needsModel).toBe(false);
    expect(RC_SHEAR_WALL_CALC.info.references?.count).toBe(4);
  });
});
