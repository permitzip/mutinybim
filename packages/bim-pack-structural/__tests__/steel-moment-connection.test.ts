/**
 * @jest-environment node
 *
 * AISC 360-22 Chapter J10 (LRFD) steel beam-to-column moment connection check
 * (`struct.steel_moment_connection`): reference cases, all 5 limit states,
 * end-distance reductions, axial-load reductions, elastic vs. inelastic
 * panel-zone shear, beam plastic-moment demand, continuity/doubler plate
 * sizing & verification, fail-closed input validation, and live sheet block.
 */
import { DEFAULT_SETTINGS, asRevision, type ModelState } from "@permitzip/bim-kernel";
import { evaluateCalcSheet, optionPieces, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { PackSet, installedFirstPartyPacks, runPackCalc } from "@permitzip/bim-pack";
import {
  STEEL_MOMENT_CONNECTION_CALC,
  STEEL_MOMENT_CONNECTION_CALC_ID,
  STEEL_MOMENT_CONNECTION_CALC_VERSION,
  STEEL_MOMENT_CONNECTION_REFERENCES,
  STEEL_MOMENT_CONNECTION_SHEET,
  STEEL_W_SHAPES,
  lookupSteelWShape,
  steelMomentConnectionInputsFromOptions,
  steelMomentConnectionSheetSpec,
  type SteelMomentConnectionInput,
  type SteelMomentConnectionResult,
} from "../src";

const SET = PackSet.create([...installedFirstPartyPacks()]);

const run = (inputs: Record<string, unknown>) =>
  runPackCalc(SET, { calc: STEEL_MOMENT_CONNECTION_CALC_ID, inputs });

const BASE: SteelMomentConnectionInput = {
  beam_section: "W18X50",
  column_section: "W14X132",
  fy_beam_ksi: 50,
  fy_column_ksi: 50,
  e_ksi: 29000,
  column_location: "exterior",
  beam_side: "one_sided",
  at_column_top: false,
  story_height_ft: 14,
  pu_column_kip: 250,
  mu_kip_ft: 280,
  panel_zone_inelastic: false,
};

describe("STEEL_W_SHAPES catalogue integrity", () => {
  it("normalizes designations and returns null for unknown shapes", () => {
    expect(lookupSteelWShape("w14x132")?.id).toBe("W14X132");
    expect(lookupSteelWShape(" W18 × 50 ")?.id).toBe("W18X50");
    expect(lookupSteelWShape("W99X999")).toBeNull();
  });

  it("every W-shape row satisfies basic geometric consistency bounds", () => {
    const ids = new Set<string>();
    for (const s of STEEL_W_SHAPES) {
      expect(ids.has(s.id)).toBe(false);
      ids.add(s.id);
      expect(s.d).toBeGreaterThan(2 * s.kdes);
      expect(s.kdes).toBeGreaterThan(s.tf);
      expect(s.bf).toBeGreaterThan(s.tw);
      expect(s.Zx).toBeGreaterThanOrEqual(s.Sx);
      const sxFromIx = (2 * s.Ix) / s.d;
      expect(Math.abs(sxFromIx - s.Sx) / s.Sx).toBeLessThan(0.02);
      const approxArea = 2 * s.bf * s.tf + (s.d - 2 * s.tf) * s.tw;
      expect(s.A).toBeGreaterThanOrEqual(approxArea * 0.98);
      expect(s.A).toBeLessThanOrEqual(approxArea * 1.15);
    }
  });
});

describe("struct.steel_moment_connection (AISC 360-22 Ch. J10)", () => {
  it("matches all 4 hand-worked reference cases pinned to 1.0.0", () => {
    expect(STEEL_MOMENT_CONNECTION_CALC.references).toEqual(STEEL_MOMENT_CONNECTION_REFERENCES);
    expect(STEEL_MOMENT_CONNECTION_REFERENCES).toHaveLength(4);
    for (const ref of STEEL_MOMENT_CONNECTION_REFERENCES) {
      expect(ref.version).toBe(STEEL_MOMENT_CONNECTION_CALC_VERSION);
      const r = run(ref.inputs as Record<string, unknown>);
      if (!r.ok) throw new Error(r.reason);
      for (const [key, expected] of Object.entries(ref.expect)) {
        const found = r.run.values.find((v) => v.key === key);
        expect(found).toBeDefined();
        if (typeof expected.value === "number" && "tol" in expected) {
          expect(typeof found?.value).toBe("number");
          expect(Math.abs((found?.value as number) - expected.value)).toBeLessThanOrEqual(expected.tol);
        } else {
          expect(found?.value).toBe(expected.value);
        }
      }
    }
  });

  it("computes J10-5b when near column end and lb/dc > 0.2", () => {
    // Use W8X31 column (dc = 8.0 in) with explicit bearing_length_in = 2.0 in -> lb/dc = 0.25 > 0.2
    const r = run({
      beam_section: "W18X50",
      column_section: "W8X31",
      story_height_ft: 12,
      mu_kip_ft: 100,
      at_column_top: true,
      bearing_length_in: 2.0,
    });
    if (!r.ok) throw new Error(r.reason);
    const d = r.run.detail as SteelMomentConnectionResult;
    expect(d.checks.j10_3.equation).toBe("Eq. J10-5b");
    // Hand check: 0.75 * 0.40 * 0.285^2 * [1 + (4*0.25 - 0.2)*(0.285/0.435)^1.5] * sqrt(29000*50*0.435/0.285)
    const expectedPhiRn =
      0.75 *
      0.4 *
      0.285 ** 2 *
      (1 + (4 * 0.25 - 0.2) * (0.285 / 0.435) ** 1.5) *
      Math.sqrt((29000 * 50 * 0.435) / 0.285);
    expect(d.checks.j10_3.phiRnKip).toBeCloseTo(expectedPhiRn, 2);
  });

  it("computes inelastic panel-zone shear Eq. J10-12 when Pr > 0.75 Pc", () => {
    // W14X61: Pc = 50 * 17.9 = 895 kip; 0.75*Pc = 671.25 kip -> use Pu = 750 kip (Pr/Pc = 0.83799)
    const r = run({
      beam_section: "W24X76",
      column_section: "W14X61",
      story_height_ft: 14,
      pu_column_kip: 750,
      mu_kip_ft: 400,
      panel_zone_inelastic: true,
    });
    if (!r.ok) throw new Error(r.reason);
    const d = r.run.detail as SteelMomentConnectionResult;
    expect(d.checks.j10_6.equation).toBe("Eq. J10-12");
    const prOverPc = 750 / (50 * 17.9);
    const cpz = 1 + (3 * 10.0 * 0.645 ** 2) / (23.9 * 13.9 * 0.375);
    const expectedPhiRn = 0.9 * 0.6 * 50 * 13.9 * 0.375 * cpz * (1.9 - 1.2 * prOverPc);
    expect(d.checks.j10_6.phiRnKip).toBeCloseTo(expectedPhiRn, 2);
  });

  it("supports capacity-design beam plastic moment (Fyb*Zxb and 1.1*Ry*Fyb*Zxb)", () => {
    const plain = run({
      beam_section: "W18X50",
      column_section: "W14X132",
      story_height_ft: 14,
      use_beam_plastic_moment: true,
    });
    if (!plain.ok) throw new Error(plain.reason);
    const dp = plain.run.detail as SteelMomentConnectionResult;
    expect(dp.mu1KipFt).toBeCloseTo((50 * 101) / 12, 3);

    const seismic = run({
      beam_section: "W18X50",
      column_section: "W14X132",
      story_height_ft: 14,
      use_beam_plastic_moment: true,
      ry: 1.1,
    });
    if (!seismic.ok) throw new Error(seismic.reason);
    const ds = seismic.run.detail as SteelMomentConnectionResult;
    expect(ds.mu1KipFt).toBeCloseTo((1.1 * 1.1 * 50 * 101) / 12, 3);
    expect(seismic.run.issues.some((iss) => iss.severity === "info" && iss.message.includes("AISC 341/358"))).toBe(true);
  });

  it("respects explicit distance_to_end_in thresholds independently per J10 clause", () => {
    // W14X90: dc = 14.0, dc/2 = 7.0, 10*tfc = 7.10
    // At distance_to_end_in = 7.05: < 10*tfc (J10.1 reduced), <= dc (J10.2 J10-3), >= dc/2 (J10.3 J10-4, J10.5 unreduced!)
    const r = run({
      beam_section: "W21X62",
      column_section: "W14X90",
      column_location: "interior",
      beam_side: "two_sided",
      distance_to_end_in: 7.05,
      story_height_ft: 14,
      mu_kip_ft: 200,
    });
    if (!r.ok) throw new Error(r.reason);
    const d = r.run.detail as SteelMomentConnectionResult;
    expect(d.checks.j10_1.endReduced).toBe(true);
    expect(d.checks.j10_2.endReduced).toBe(true);
    expect(d.checks.j10_2.equation).toBe("Eq. J10-3");
    expect(d.checks.j10_3.endReduced).toBe(false);
    expect(d.checks.j10_3.equation).toBe("Eq. J10-4");
    expect(d.checks.j10_5.endReduced).toBe(false);
    expect(d.checks.j10_5.equation).toBe("Eq. J10-8");
  });

  it("applies weld_leg_in to bearing length lb = tfb + 2*w", () => {
    const r = run({ ...BASE, weld_leg_in: 0.375 });
    if (!r.ok) throw new Error(r.reason);
    const d = r.run.detail as SteelMomentConnectionResult;
    expect(d.bearingLengthIn).toBeCloseTo(0.57 + 2 * 0.375, 4);
  });

  it("fails continuity plate verification when provided plate violates b/t slenderness or min thickness", () => {
    // W14X61 + W24X76 needs t_min = 0.441 in; supply thin 0.25 in plate -> fails both b/t and thickness
    const r = run({
      beam_section: "W24X76",
      column_section: "W14X61",
      story_height_ft: 14,
      pu_column_kip: 450,
      mu_kip_ft: 550,
      continuity_plate_thickness_in: 0.25,
      doubler_plate_thickness_in: 0.5,
    });
    if (!r.ok) throw new Error(r.reason);
    const d = r.run.detail as SteelMomentConnectionResult;
    expect(d.continuityPlate.status).toBe("FAIL");
    expect(d.continuityPlate.slendernessOk).toBe(false);
    expect(d.doublerPlate.status).toBe("PASS");
    expect(d.overallStatus).toBe("FAIL");
  });

  it("fails doubler plate verification when provided doubler is too thin", () => {
    const r = run({
      beam_section: "W24X76",
      column_section: "W14X61",
      story_height_ft: 14,
      pu_column_kip: 450,
      mu_kip_ft: 550,
      continuity_plate_thickness_in: 0.5,
      doubler_plate_thickness_in: 0.25,
    });
    if (!r.ok) throw new Error(r.reason);
    const d = r.run.detail as SteelMomentConnectionResult;
    expect(d.continuityPlate.status).toBe("PASS");
    expect(d.doublerPlate.status).toBe("FAIL");
    expect(d.overallStatus).toBe("FAIL");
  });

  it("refuses invalid inputs fail-closed", () => {
    expect(run({ ...BASE, beam_section: "W99X999" }).ok).toBe(false);
    expect(run({ ...BASE, column_section: "HSS8X8X1/2" }).ok).toBe(false);
    expect(run({ ...BASE, mu_kip_ft: 0 }).ok).toBe(false);
    expect(run({ ...BASE, mu_kip_ft: -100 }).ok).toBe(false);
    expect(run({ ...BASE, story_height_ft: 0 }).ok).toBe(false);
    expect(run({ ...BASE, pu_column_kip: -10 }).ok).toBe(false);
    expect(run({ ...BASE, fy_beam_ksi: 0 }).ok).toBe(false);
    expect(run({ ...BASE, fy_column_ksi: -50 }).ok).toBe(false);
    expect(run({ ...BASE, continuity_plate_thickness_in: 0 }).ok).toBe(false);
    expect(run({ ...BASE, doubler_plate_thickness_in: -0.25 }).ok).toBe(false);
    expect(run({ ...BASE, column_location: "exterior", beam_side: "two_sided" }).ok).toBe(false);
    expect(run({ ...BASE, beam_side: "one_sided", mu2_kip_ft: 100 }).ok).toBe(false);
    expect(run({ ...BASE, use_beam_plastic_moment: true }).ok).toBe(false); // conflicting mu_kip_ft
    expect(run({ beam_section: "W18X50", column_section: "W14X132", story_height_ft: 14 }).ok).toBe(false); // missing mu_kip_ft
    expect(run({ ...BASE, weld_leg_in: 0.25, bearing_length_in: 1.5 }).ok).toBe(false);
  });
});

describe("struct.steel_moment_connection live calculation sheet block", () => {
  const EMPTY_MODEL: ModelState = {
    modelId: "moment-conn-sheet-test",
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };

  it("refuses unknown options cleanly", () => {
    const bad = steelMomentConnectionInputsFromOptions({ ...BASE, bogus_flag: true });
    expect("refused" in bad && bad.refused).toContain("bogus_flag");
  });

  it("builds, evaluates, and renders a print-safe sheet with zero pipe corruption", () => {
    const spec = steelMomentConnectionSheetSpec({
      options: {
        mark: "MC-2 (Stiffened)",
        beam_section: "W24X76",
        column_section: "W14X61",
        story_height_ft: 14,
        pu_column_kip: 450,
        mu_kip_ft: 550,
        continuity_plate_thickness_in: 0.5,
        doubler_plate_thickness_in: 0.5,
      },
    });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.template).toBe(STEEL_MOMENT_CONNECTION_SHEET.id);
    expect(spec.sections).toHaveLength(2);
    // Verify no cell contains a raw "|" pipe separator
    for (const sec of spec.sections ?? []) {
      for (const h of sec.headers) expect(h).not.toContain("|");
      for (const row of sec.rows) {
        expect(row).toHaveLength(sec.headers.length);
        for (const cell of row) expect(cell).not.toContain("|");
      }
    }
    const ev = evaluateCalcSheet(EMPTY_MODEL, spec, { tables: { table: () => null }, limits: {} });
    if ("refused" in ev) throw new Error(ev.refused);
    expect(ev.missing).toEqual([]);
    const rendered = renderCalcSheet(spec, ev);
    expect(rendered.unresolved).toEqual([]);
    expect(rendered.text).toContain("Flange Local Bending");
    expect(rendered.text).toContain("Web Panel-Zone Shear");
    expect(rendered.text).toContain("Continuity plates (pair)");
    expect(rendered.text).toContain("Web doubler plate");
    expect(rendered.text).toContain("OVERALL PASS");
    // Every table row in the limit-state section should have exactly 5 pipe separators (6 columns)
    const limitHeader = rendered.text.split("\n").findIndex((l) => l.startsWith("Limit State |"));
    expect(limitHeader).toBeGreaterThan(-1);
    for (let k = 0; k < 6; k++) {
      const line = rendered.text.split("\n")[limitHeader + k]!;
      expect(line.split(" | ")).toHaveLength(6);
    }
  });
});

it("includes applied beam flexure on either side in the joint verdict", () => {
  for (const load of [{ mu_kip_ft: 600 }, { beam_side: "two_sided", column_location: "interior", mu2_kip_ft: 600 }] as const) {
    const r = run({ ...BASE, column_section: "W14X311", ...load });
    if (!r.ok) throw new Error(r.reason);
    const d = r.run.detail as SteelMomentConnectionResult;
    expect(d.overallStatus).toBe("FAIL");
    expect(d.governingDcr).toBeGreaterThanOrEqual(600 / 378.75);
    expect(d.governingLimitState).toContain("Beam flexure");
  }
});

it("deducts corner clips, reduces thin doubler credit and refuses a malformed project table", () => {
  const r = run({ ...BASE, column_section: "W14X61", continuity_plate_thickness_in: 0.5,
    continuity_clip_in: 1, doubler_plate_thickness_in: 0.1 });
  if (!r.ok) throw new Error(r.reason);
  const d = r.run.detail as SteelMomentConnectionResult;
  expect(d.continuityPlate.contactWidthIn).toBeCloseTo(3.8125);
  expect(d.continuityPlate.addedCapacityKip).toBeCloseTo(0.9 * 50 * 3.8125);
  expect(d.doublerPlate.shearBucklingFactor).toBeCloseTo(0.1 * 1.1 * Math.sqrt(5.34 * 29000 / 50) / 11.42);
  expect(run({ ...BASE, continuity_clip_in: 40 }).ok).toBe(false);
  expect(run({ ...BASE, catalogue: {} as never }).ok).toBe(false);
});

it("requires a complete project catalogue even when split across sheet options", () => {
  const catalogue = { rows: ["a".repeat(890)] };
  const options = optionPieces("catalogue_", JSON.stringify(catalogue));
  expect(steelMomentConnectionInputsFromOptions(options)).toEqual({ inputs: { catalogue } });
  expect(steelMomentConnectionInputsFromOptions({ ...options, catalogue: "{}" })).toHaveProperty("refused");
  expect(steelMomentConnectionInputsFromOptions({ ...options, catalogue_1: undefined })).toHaveProperty("refused");
});
