// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * `struct.steel_shear_tab` (AISC 360-22 Chapter J single-plate bolted shear
 * connection) through the real pack registry (`runPackCalc`), all 4 hand-worked
 * reference cases, every governing limit state, LRFD/ASD, ductility &
 * eccentricity checks, fail-closed invalid geometry, and its live sheet block.
 */
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { PackSet, installedFirstPartyPacks, runPackCalc } from "@permitzip/bim-pack";
import {
  AISC360_22_SHEAR_TAB_EQ,
  STEEL_SHEAR_TAB_CALC,
  STEEL_SHEAR_TAB_INPUTS_NOTE,
  STEEL_SHEAR_TAB_REFERENCES,
  STEEL_SHEAR_TAB_SCOPE_NOTE,
  defaultStandardHoleDiameterIn,
  steelShearTab,
  steelShearTabInputSchema,
  minEdgeDistanceIn,
  steelShearTabSheetOptions,
  steelShearTabSheetSpec,
} from "../src";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const SRC = "Synthetic test specification value";
const s = (value: number) => ({ value, source: SRC });

type Run = Extract<ReturnType<typeof runPackCalc>, { ok: true }>["run"];

function run(inputs: unknown): Run {
  const r = runPackCalc(SET, { calc: "struct.steel_shear_tab", inputs });
  if (!r.ok) throw new Error(r.reason);
  return r.run;
}

function refused(inputs: unknown): string {
  const r = runPackCalc(SET, { calc: "struct.steel_shear_tab", inputs });
  if (r.ok) throw new Error("struct.steel_shear_tab ran on inputs it should refuse");
  return r.reason;
}

const val = (r: Run, key: string) => r.values.find((v) => v.key === key)?.value;
const unit = (r: Run, key: string) => r.values.find((v) => v.key === key)?.unit;

const BASE_LRFD = {
  basis: "lrfd" as const,
  shear_kip: 40,
  bolt_count: 3,
  bolt_diameter_in: 0.75,
  bolt_fnv_ksi: s(54),
  bolt_spacing_in: 3.0,
  edge_vertical_in: 1.5,
  edge_horizontal_in: 1.5,
  eccentricity_in: 3.0,
  plate_thickness_in: 0.375,
  plate_length_in: 9.0,
  plate_fy_ksi: s(36),
  plate_fu_ksi: s(58),
  weld_size_in: 0.25,
  weld_fexx_ksi: s(70),
};

describe("struct.steel_shear_tab (AISC 360-22 Chapter J)", () => {
  it("Case 1: 3-bolt 3/4 in A325-N conventional shear tab in LRFD (bolt shear governs)", () => {
    const r = run(BASE_LRFD);
    expect([val(r, "hole_diameter"), unit(r, "hole_diameter")]).toEqual([0.8125, "in"]);
    expect([val(r, "bolt_shear_available"), unit(r, "bolt_shear_available")]).toEqual([44.39, "kip"]);
    expect(val(r, "plate_bearing_available")).toBeCloseTo(80.14, 2);
    expect(val(r, "plate_shear_yielding_available")).toBe(72.9);
    expect(val(r, "plate_shear_rupture_available")).toBeCloseTo(62.4, 2);
    expect(val(r, "plate_block_shear_available")).toBeCloseTo(62.89, 2);
    expect(val(r, "weld_shear_available")).toBeCloseTo(100.22, 2);
    expect(val(r, "beam_web_bearing_available")).toBeNull();
    expect(val(r, "governing_limit_state")).toBe("bolt_shear");
    expect(val(r, "governing_available")).toBeCloseTo(44.39, 2);
    expect(val(r, "utilization")).toBeCloseTo(0.9010, 4);
    expect(val(r, "status")).toBe("PASS");
    expect(r.issues.some((i) => i.severity === "warning" && i.message.startsWith("Not checked: Supported beam web"))).toBe(true);
    expect(r.issues.some((i) => i.severity === "info" && i.message === STEEL_SHEAR_TAB_INPUTS_NOTE)).toBe(true);
    expect(r.issues.some((i) => i.severity === "info" && i.message === STEEL_SHEAR_TAB_SCOPE_NOTE)).toBe(true);
    expect(r.citations.some((c) => c.clause.includes(`Eq. ${AISC360_22_SHEAR_TAB_EQ.boltShear}`))).toBe(true);
  });

  it("Case 2: 4-bolt 7/8 in A325-X thin 1/4 in A36 plate in LRFD (plate shear rupture governs)", () => {
    const r = run({
      ...BASE_LRFD,
      shear_kip: 50,
      bolt_count: 4,
      bolt_diameter_in: 0.875,
      edge_horizontal_in: 1.75,
      bolt_fnv_ksi: s(68),
      plate_thickness_in: 0.25,
      plate_length_in: 12.0,
      weld_size_in: 0.1875,
    });
    expect(val(r, "hole_diameter")).toBe(0.9375);
    expect(val(r, "bolt_shear_available")).toBeCloseTo(109.06, 2);
    expect(val(r, "plate_bearing_available")).toBeCloseTo(81.97, 2);
    expect(val(r, "plate_shear_yielding_available")).toBe(64.8);
    expect(val(r, "plate_shear_rupture_available")).toBe(52.2);
    expect(val(r, "plate_block_shear_available")).toBe(56.12);
    expect(val(r, "weld_shear_available")).toBeCloseTo(100.22, 2);
    expect(val(r, "governing_limit_state")).toBe("plate_shear_rupture");
    expect(val(r, "governing_available")).toBe(52.2);
    expect(val(r, "status")).toBe("PASS");
  });

  it("Case 3: 3-bolt connection in ASD applies exact Omega factors", () => {
    const r = run({ ...BASE_LRFD, basis: "asd", shear_kip: 30 });
    expect(val(r, "basis")).toBe("ASD");
    expect(val(r, "bolt_shear_available")).toBeCloseTo(29.60, 2);
    expect(val(r, "plate_bearing_available")).toBeCloseTo(53.42, 2);
    expect(val(r, "plate_shear_yielding_available")).toBe(48.6);
    expect(val(r, "plate_shear_rupture_available")).toBeCloseTo(41.6, 2);
    expect(val(r, "plate_block_shear_available")).toBeCloseTo(41.93, 2);
    expect(val(r, "weld_shear_available")).toBeCloseTo(66.81, 2);
    expect(val(r, "governing_limit_state")).toBe("bolt_shear");
    expect(val(r, "utilization")).toBeCloseTo(1.0136, 4);
    expect(val(r, "status")).toBe("FAIL");
  });

  it("Case 4: omitting weld, beam web and eccentricity returns null with explicit Not checked warnings", () => {
    const { weld_size_in: _w, weld_fexx_ksi: _f, eccentricity_in: _e, ...plateOnly } = BASE_LRFD;
    const r = run(plateOnly);
    expect(val(r, "status")).toBe("INCOMPLETE");
    expect(val(r, "weld_shear_available")).toBeNull();
    expect(unit(r, "weld_shear_available")).toBeNull();
    expect(val(r, "beam_web_bearing_available")).toBeNull();
    expect(unit(r, "beam_web_bearing_available")).toBeNull();
    const warnings = r.issues.filter((i) => i.severity === "warning").map((i) => i.message);
    expect(warnings.some((m) => m.startsWith("Not checked: Support fillet weld"))).toBe(true);
    expect(warnings.some((m) => m.startsWith("Not checked: Supported beam web"))).toBe(true);
    expect(warnings.some((m) => m.startsWith("Not checked: Weld-to-bolt eccentricity"))).toBe(true);
  });

  it("exercises every remaining limit state as governing: bearing, shear yielding, block shear, weld, beam web", () => {
    // 1. Plate shear yielding governs: high-strength bolts + long edge distances + lower Fy vs Fu
    const rYield = run({
      ...BASE_LRFD,
      bolt_fnv_ksi: s(84),
      bolt_spacing_in: 4.5,
      edge_vertical_in: 2.0,
      edge_horizontal_in: 2.5,
      plate_thickness_in: 0.25,
      plate_length_in: 13.0,
      plate_fy_ksi: s(30),
      plate_fu_ksi: s(65),
      weld_size_in: 0.3125,
    });
    expect(val(rYield, "governing_limit_state")).toBe("plate_shear_yielding");

    // 2. Plate block shear governs: small horizontal edge distance leh = 1.0 in (Table J3.4 min for 3/4 in) and extra plate bottom overhang
    const rBlock = run({
      ...BASE_LRFD,
      bolt_fnv_ksi: s(84),
      edge_horizontal_in: 1.0,
      plate_thickness_in: 0.25,
      plate_length_in: 11.5,
      weld_size_in: 0.3125,
    });
    expect(val(rBlock, "governing_limit_state")).toBe("plate_block_shear");

    // 3. Plate bearing/tearout governs: tight spacing + edge distance + deformation_considered comparison
    const rBear = run({
      ...BASE_LRFD,
      bolt_count: 2,
      bolt_diameter_in: 0.75,
      bolt_fnv_ksi: s(84),
      bolt_spacing_in: 2.0,
      edge_vertical_in: 1.0,
      edge_horizontal_in: 2.5,
      plate_thickness_in: 0.25,
      plate_length_in: 7.0,
      plate_fy_ksi: s(50),
      plate_fu_ksi: s(65),
      weld_size_in: 0.3125,
      deformation_considered: true,
    });
    expect(val(rBear, "governing_limit_state")).toBe("plate_bearing");
    const rBearNoDeform = run({
      ...BASE_LRFD,
      bolt_count: 2,
      bolt_diameter_in: 0.75,
      bolt_fnv_ksi: s(84),
      bolt_spacing_in: 2.0,
      edge_vertical_in: 1.0,
      edge_horizontal_in: 2.5,
      plate_thickness_in: 0.25,
      plate_length_in: 7.0,
      plate_fy_ksi: s(50),
      plate_fu_ksi: s(65),
      weld_size_in: 0.3125,
      deformation_considered: false,
    });
    expect(Number(val(rBearNoDeform, "plate_bearing_available"))).toBeCloseTo(
      Number(val(rBear, "plate_bearing_available")) * 1.25,
      1,
    );

    // 4. Weld shear governs: undersized 1/8 in fillet weld
    const rWeld = run({
      ...BASE_LRFD,
      bolt_fnv_ksi: s(68),
      weld_size_in: 0.125,
      weld_fexx_ksi: s(60),
    });
    expect(val(rWeld, "governing_limit_state")).toBe("weld_shear");

    // 5. Beam web bearing governs: thin beam web (0.1875 in) with top cope edge
    const rWebCoped = run({
      ...BASE_LRFD,
      beam_web_thickness_in: 0.1875,
      beam_fy_ksi: s(50),
      beam_fu_ksi: s(65),
      beam_edge_vertical_in: 1.25,
    });
    expect(val(rWebCoped, "governing_limit_state")).toBe("beam_web_bearing");
    const rWebUncoped = run({
      ...BASE_LRFD,
      beam_web_thickness_in: 0.1875,
      beam_fu_ksi: s(65),
    });
    expect(Number(val(rWebUncoped, "beam_web_bearing_available"))).toBeGreaterThan(
      Number(val(rWebCoped, "beam_web_bearing_available")),
    );
  });

  // AISC Manual 15th Ed. Table 10-9, standard holes (not checked against the 16th).
  const SIX_BOLT = { ...BASE_LRFD, bolt_count: 6, edge_vertical_in: 1.25, plate_length_in: 17.5, plate_thickness_in: 0.3125 };
  const detail = (input: object) => steelShearTab(steelShearTabInputSchema.parse(input));

  it("takes e = a from six bolts up, and e = a/2 below", () => {
    // C(e = 3) x 0.75 x 54 x 0.4418 = 89.2 kip; C(e = 1.5) would give more than plate block shear, 96.7.
    const six = detail({ ...SIX_BOLT, shear_kip: 92 });
    expect(six.designEccentricityIn).toBe(3);
    expect(six.boltShear.availableKip).toBeCloseTo(89.2, 0);
    expect(six.governingLimitState).toBe("bolt_shear");
    expect(six.status).toBe("FAIL");
    expect(detail({ ...SIX_BOLT, bolt_count: 5, plate_length_in: 14.5, shear_kip: 1 }).designEccentricityIn).toBe(1.5);
    // Bearing stays concentric: six bolts' own strengths, with no bolt group coefficient.
    const { edgeBoltNominalKip, interiorBoltNominalKip, nominalKip } = six.plateBearing;
    expect(nominalKip).toBeCloseTo(edgeBoltNominalKip + 5 * interiorBoltNominalKip, 6);
  });

  it("lets either the plate or the beam web meet the maximum thickness", () => {
    const thick = { ...SIX_BOLT, shear_kip: 1, plate_thickness_in: 0.375 };
    const web = (tw: number) => ({ ...thick, beam_web_thickness_in: tw, beam_fu_ksi: s(65), beam_edge_horizontal_in: 1.5 });
    expect(detail(thick)).toMatchObject({ plateDuctilityLimitIn: 0.3125, plateDuctilityOk: false, status: "OUTSIDE LIMITS" });
    expect(detail(web(0.3))).toMatchObject({ plateDuctilityOk: true, status: "PASS" });
    expect(detail(web(0.4))).toMatchObject({ plateDuctilityOk: false, status: "OUTSIDE LIMITS" });
  });

  it("requires 2 db of horizontal edge distance on the plate and the beam web", () => {
    const WITH_WEB = { ...BASE_LRFD, shear_kip: 1, beam_web_thickness_in: 0.375, beam_fu_ksi: s(65) };
    expect(detail({ ...BASE_LRFD, shear_kip: 1, edge_horizontal_in: 1.25 })).toMatchObject({ horizontalEdgeOk: false, status: "OUTSIDE LIMITS" });
    expect(detail({ ...WITH_WEB, beam_edge_horizontal_in: 1.25 })).toMatchObject({ horizontalEdgeOk: false, status: "OUTSIDE LIMITS" });
    expect(detail({ ...WITH_WEB, beam_edge_horizontal_in: 1.5 })).toMatchObject({ horizontalEdgeOk: true, status: "PASS" });
    const omitted = run({ ...BASE_LRFD, shear_kip: 1 }).issues.map((i) => i.message);
    expect(omitted.some((m) => m.includes("beam_edge_horizontal_in"))).toBe(true);
  });

  it("flags FAIL with an error issue when required shear exceeds capacity", () => {
    const r = run({ ...BASE_LRFD, shear_kip: 60 });
    expect(val(r, "status")).toBe("FAIL");
    expect(Number(val(r, "utilization"))).toBeGreaterThan(1.0);
    expect(r.issues.some((i) => i.severity === "error" && i.message.includes("exceeds governing available strength"))).toBe(true);
  });

  it("warns on plate ductility (tp > db/2 + 1/16), eccentricity (a > 3.5 in), bolt count > 12, and uses db + 1/8 hole for db > 1 in", () => {
    expect(defaultStandardHoleDiameterIn(0.75)).toBe(0.8125);
    expect(defaultStandardHoleDiameterIn(1.0)).toBe(1.125);
    expect(defaultStandardHoleDiameterIn(1.125)).toBe(1.25);
    expect(minEdgeDistanceIn(0.75)).toBe(1.0);
    expect(minEdgeDistanceIn(0.875)).toBe(1.125);
    expect(minEdgeDistanceIn(1.0)).toBe(1.25);

    const rThick = run({
      ...BASE_LRFD,
      plate_thickness_in: 0.5, // > 0.75/2 + 1/16 = 0.4375 in
      eccentricity_in: 4.5, // > 3.5 in
    });
    expect(val(rThick, "status")).not.toBe("PASS");
    const warnings = rThick.issues.filter((i) => i.severity === "warning").map((i) => i.message);
    expect(warnings.some((m) => m.includes("ductility limit"))).toBe(true);
    expect(warnings.some((m) => m.includes("conventional configuration limit of 3.5 in"))).toBe(true);

    const rLargeBolt = run({
      ...BASE_LRFD,
      bolt_count: 13,
      bolt_diameter_in: 1.125,
      bolt_spacing_in: 3.5,
      edge_vertical_in: 1.5,
      edge_horizontal_in: 1.5,
      plate_thickness_in: 0.5,
      plate_length_in: 45.0,
    });
    expect(val(rLargeBolt, "status")).not.toBe("PASS");
    expect(val(rLargeBolt, "hole_diameter")).toBe(1.25);
    expect(rLargeBolt.issues.some((i) => i.severity === "warning" && i.message.includes("2 <= n <= 12"))).toBe(true);
  });

  it("fails closed on invalid geometry, code minimums, missing sources, and partial optional pairs", () => {
    // Missing provenance source
    expect(refused({ ...BASE_LRFD, bolt_fnv_ksi: 54 })).toContain("bolt_fnv_ksi");
    expect(refused({ ...BASE_LRFD, plate_fy_ksi: { value: 36, source: "" } })).toContain("Say where this value came from");
    // Fu < Fy
    expect(refused({ ...BASE_LRFD, plate_fy_ksi: s(60), plate_fu_ksi: s(58) })).toContain("cannot be less than plate Fy");
    // Spacing < 2-2/3 db (for 3/4 in bolt, min is 2.0 in)
    expect(refused({ ...BASE_LRFD, bolt_spacing_in: 1.9 })).toContain("§J3.4 minimum");
    // Edge distances below Table J3.4 min (1.0 in for 3/4 in bolt)
    expect(refused({ ...BASE_LRFD, edge_vertical_in: 0.875 })).toContain("Table J3.4 minimum");
    expect(refused({ ...BASE_LRFD, edge_horizontal_in: 0.75 })).toContain("Table J3.4 minimum");
    expect(refused({ ...BASE_LRFD, edge_vertical_in: -1.0 })).toContain("edge_vertical_in");
    // Plate length too short for bolts + edge distances
    expect(refused({ ...BASE_LRFD, plate_length_in: 8.5 })).toContain("(n - 1) s + 2 lev");
    // Hole <= bolt diameter
    expect(refused({ ...BASE_LRFD, hole_diameter_in: 0.75 })).toContain("must exceed nominal bolt diameter");
    // Partial weld pair
    expect(refused({ ...BASE_LRFD, weld_fexx_ksi: undefined })).toContain("weld_fexx_ksi");
    // Partial beam web pair
    expect(refused({ ...BASE_LRFD, beam_web_thickness_in: 0.375 })).toContain("beam_fu_ksi");
    // Fewer than 2 bolts
    expect(refused({ ...BASE_LRFD, bolt_count: 1 })).toContain("bolt_count");
    // Unknown field
    expect(refused({ ...BASE_LRFD, unknown_field: 123 })).toContain("unknown_field");
  });
});

describe("its reference cases", () => {
  it("carries 4 hand-worked reference cases pinned to calc version 1.1.0", () => {
    expect(STEEL_SHEAR_TAB_CALC.references).toEqual(STEEL_SHEAR_TAB_REFERENCES);
    expect(STEEL_SHEAR_TAB_REFERENCES).toHaveLength(4);
    for (const c of STEEL_SHEAR_TAB_REFERENCES) {
      expect(c.version).toBe(STEEL_SHEAR_TAB_CALC.info.version);
      expect(c.source.kind).toBe("hand");
    }
  });
});

describe("the live calculation sheet block", () => {
  it("evaluates and renders cleanly on a sheet with limit states and configuration notes", () => {
    const options = steelShearTabSheetOptions({ ...BASE_LRFD, mark: "ST-1" });
    const spec = steelShearTabSheetSpec({ options });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.title).toBe("Steel single-plate shear connection (LRFD) — ST-1");
    expect(spec.sections?.[0]?.title).toBe("Limit states (LRFD)");
    expect(spec.sections?.[0]?.rows).toHaveLength(7);
    expect(spec.sections?.[0]?.rows[0]?.[6]).toBe("GOVERNS (PASS)");
    expect(spec.sections?.[0]?.rows[6]?.[4]).toBe("NOT CHECKED");

    const evaluated = evaluateCalcSheet({ elements: {} }, spec, { tables: { table: () => null }, limits: {} });
    if ("refused" in evaluated) throw new Error(evaluated.refused);
    expect(evaluated.values.governing_available).toBeCloseTo(44.39, 1);
    expect(evaluated.values.utilization).toBeCloseTo(0.9010, 3);
    const rendered = renderCalcSheet(spec, evaluated);
    expect(rendered.text).toContain("Bolt shear");
    expect(rendered.text).toContain("NOT CHECKED");
  });

  it("refuses unknown block options and incomplete sourced values", () => {
    const unknown = steelShearTabSheetSpec({ options: { ...steelShearTabSheetOptions(BASE_LRFD), bogus: 1 } });
    expect("refused" in unknown && unknown.refused).toContain("bogus");
    const { bolt_fnv_ksi_source: _drop, ...noSource } = steelShearTabSheetOptions(BASE_LRFD);
    const missingSrc = steelShearTabSheetSpec({ options: noSource });
    expect("refused" in missingSrc && missingSrc.refused).toContain("bolt_fnv_ksi");
  });
});

it("checks eccentric bolt shear and conventional limits independently of shear capacity", () => {
  const r = run({ ...BASE_LRFD, shear_kip: 50, plate_fy_ksi: s(50), plate_fu_ksi: s(65) });
  expect(val(r, "bolt_coefficient")).toBeCloseTo(2.48119, 5);
  expect(val(r, "status")).toBe("FAIL");
  for (const changed of [{ eccentricity_in: 4 }, { plate_thickness_in: 0.5 }, { weld_size_in: 0.125 }]) {
    expect(val(run({ ...BASE_LRFD, shear_kip: 1, ...changed }), "status")).toBe("OUTSIDE LIMITS");
  }
});
