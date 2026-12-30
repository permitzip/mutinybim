/** @jest-environment node */
import {
  CALC_POINT,
  contribute,
  definePack,
  installedFirstPartyPacks,
  LINT_RULE_POINT,
  PACK_READ_POINT,
  packFieldRegistry,
  PackSet,
  PARAMETER_SET_POINT,
  PROVISION_SET_POINT,
  runPackCalc,
  runPackConformance,
  runPackLint,
  withPackSet,
  type ProvisionSetInput,
  type ProvisionSetRow,
} from "@permitzip/bim-pack";
import {
  asElementId,
  asRevision,
  DEFAULT_SETTINGS,
  type BimElement,
  type DeterminationElement,
  type Level,
  type ModelState,
  type Opening,
  type Room,
  type Slab,
  type StoredAddOnElement,
  type Wall,
} from "@permitzip/bim-kernel";
import {
  computeRemodelScope,
  ENERGY_ENVELOPE_VOCABULARY_ID,
  ENERGY_REMODEL_CALC_ID,
  ENERGY_REMODEL_CALCS,
  ENERGY_REMODEL_LINT,
  ENERGY_REMODEL_PARAM,
  ENERGY_REMODEL_PARAMETER_SETS,
  ENERGY_REMODEL_PROVISIONS,
  ENERGY_REMODEL_READ_ID,
  ENERGY_REMODEL_READS,
  ENERGY_REMODEL_RULES,
  ENERGY_SCREENING_PROVISION_SET_ID,
  ENERGY_UA_TRADEOFF_EXAMPLE,
  resolveEnergyThresholds,
} from "../src/energy-remodel";

const FT = 304.8;
const IN = 25.4;

const testEnergyRemodelPack = definePack(
  {
    id: "residential",
    name: "Residential Building (Energy & Remodel Slice)",
    version: "0.1.0",
    kernel: "^1.45.0",
    requires: [{ id: "architecture", range: "*" }],
    description: "Test bundle for residential energy, IRC separation/stair/guard, and remodel scope.",
  },
  [
    contribute(PARAMETER_SET_POINT, ENERGY_REMODEL_PARAMETER_SETS),
    contribute(PROVISION_SET_POINT, ENERGY_REMODEL_PROVISIONS),
    contribute(PACK_READ_POINT, ENERGY_REMODEL_READS),
    contribute(CALC_POINT, ENERGY_REMODEL_CALCS),
    contribute(LINT_RULE_POINT, ENERGY_REMODEL_RULES),
  ],
);

const packSet = PackSet.create([...installedFirstPartyPacks(), testEnergyRemodelPack]);

const LV1: Level = {
  id: asElementId("lv1"),
  kind: "level",
  version: 1,
  authoredRev: {},
  name: "Level 1",
  elevationMm: 0,
};

const LV2: Level = {
  id: asElementId("lv2"),
  kind: "level",
  version: 1,
  authoredRev: {},
  name: "Level 2",
  elevationMm: 9 * FT,
};

function wall(
  id: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  opts: {
    readonly level?: Level;
    readonly heightMm?: number;
    readonly thicknessMm?: number;
    readonly phaseCreated?: string;
    readonly phaseDemolished?: string;
    readonly values?: Readonly<Record<string, string | number | boolean>>;
  } = {},
): Wall {
  const lvl = opts.level ?? LV1;
  return {
    id: asElementId(id),
    kind: "wall",
    classId: "arch.wall",
    version: 1,
    authoredRev: {},
    start: { x: x0, y: y0 },
    end: { x: x1, y: y1 },
    thickness: opts.thicknessMm ?? 150,
    height: opts.heightMm ?? 9 * FT,
    wallType: "Exterior 2x6",
    placement: {
      kind: "line",
      levelId: lvl.id,
      start: { x: x0, y: y0 },
      end: { x: x1, y: y1 },
      startOffsetMm: 0,
      endOffsetMm: 0,
      lateral: "center",
      vertical: "bottom",
    },
    ...(opts.phaseCreated ? { phaseCreated: opts.phaseCreated } : {}),
    ...(opts.phaseDemolished ? { phaseDemolished: opts.phaseDemolished } : {}),
    values: opts.values ?? {},
  };
}

function opening(
  id: string,
  host: Wall,
  openingType: "window" | "door",
  offsetMm: number,
  widthMm: number,
  heightMm: number,
  opts: {
    readonly sillMm?: number;
    readonly phaseCreated?: string;
    readonly phaseDemolished?: string;
    readonly values?: Readonly<Record<string, string | number | boolean>>;
  } = {},
): Opening {
  const len = Math.hypot(host.end.x - host.start.x, host.end.y - host.start.y);
  const tx = (host.end.x - host.start.x) / len;
  const ty = (host.end.y - host.start.y) / len;
  return {
    id: asElementId(id),
    kind: "opening",
    classId: openingType === "door" ? "arch.door" : "arch.window",
    version: 1,
    authoredRev: {},
    openingType,
    mark: id.toUpperCase(),
    hostId: host.id,
    offset: offsetMm,
    width: widthMm,
    height: heightMm,
    position: { x: host.start.x + tx * offsetMm, y: host.start.y + ty * offsetMm },
    ...(opts.phaseCreated ? { phaseCreated: opts.phaseCreated } : {}),
    ...(opts.phaseDemolished ? { phaseDemolished: opts.phaseDemolished } : {}),
    values: { "opening.sill_mm": opts.sillMm ?? 0, ...(opts.values ?? {}) },
  };
}

function room(
  id: string,
  name: string,
  x0Ft: number,
  y0Ft: number,
  x1Ft: number,
  y1Ft: number,
  opts: {
    readonly level?: Level;
    readonly values?: Readonly<Record<string, string | number | boolean>>;
  } = {},
): Room {
  const lvl = opts.level ?? LV1;
  const outline = [
    { x: x0Ft * FT, y: y0Ft * FT },
    { x: x1Ft * FT, y: y0Ft * FT },
    { x: x1Ft * FT, y: y1Ft * FT },
    { x: x0Ft * FT, y: y1Ft * FT },
  ];
  return {
    id: asElementId(id),
    kind: "room",
    classId: "arch.room",
    version: 1,
    authoredRev: {},
    number: id,
    name,
    outline,
    areaSqM: (x1Ft - x0Ft) * (y1Ft - y0Ft) * 0.09290304,
    placement: { kind: "area", levelId: lvl.id, outline, offsetMm: 0, vertical: "bottom" },
    values: opts.values ?? {},
  };
}

function slab(
  id: string,
  x0Ft: number,
  y0Ft: number,
  x1Ft: number,
  y1Ft: number,
  opts: {
    readonly thicknessMm?: number;
    readonly level?: Level;
    readonly phaseCreated?: string;
    readonly phaseDemolished?: string;
    readonly values?: Readonly<Record<string, string | number | boolean>>;
  } = {},
): Slab {
  const lvl = opts.level ?? LV1;
  const outline = [
    { x: x0Ft * FT, y: y0Ft * FT },
    { x: x1Ft * FT, y: y0Ft * FT },
    { x: x1Ft * FT, y: y1Ft * FT },
    { x: x0Ft * FT, y: y1Ft * FT },
  ];
  return {
    id: asElementId(id),
    kind: "slab",
    classId: "arch.slab",
    version: 1,
    authoredRev: {},
    outline,
    thickness: opts.thicknessMm ?? 4 * IN,
    placement: { kind: "area", levelId: lvl.id, outline, offsetMm: 0, vertical: "top" },
    ...(opts.phaseCreated ? { phaseCreated: opts.phaseCreated } : {}),
    ...(opts.phaseDemolished ? { phaseDemolished: opts.phaseDemolished } : {}),
    values: opts.values ?? {},
  };
}

function roof(
  id: string,
  x0Ft: number,
  y0Ft: number,
  x1Ft: number,
  y1Ft: number,
  opts: {
    readonly phaseCreated?: string;
    readonly thicknessMm?: number;
    readonly values?: Readonly<Record<string, string | number | boolean>>;
  } = {},
): StoredAddOnElement<{
  readonly id: string;
  readonly kind: "architecture.roof";
  readonly levelId: string;
  readonly outline: readonly { readonly x: number; readonly y: number }[];
  readonly thicknessMm: number;
  readonly baseOffsetMm: number;
}> {
  const outline = [
    { x: x0Ft * FT, y: y0Ft * FT },
    { x: x1Ft * FT, y: y0Ft * FT },
    { x: x1Ft * FT, y: y1Ft * FT },
    { x: x0Ft * FT, y: y1Ft * FT },
  ];
  return {
    id: asElementId(id),
    kind: "architecture.roof",
    classId: "arch.roof",
    version: 1,
    authoredRev: {},
    levelId: LV2.id,
    outline,
    thicknessMm: opts.thicknessMm ?? 250,
    baseOffsetMm: 0,
    ...(opts.phaseCreated ? { phaseCreated: opts.phaseCreated } : {}),
    values: opts.values ?? {},
  };
}

function stair(
  id: string,
  startFt: readonly [number, number],
  endFt: readonly [number, number],
  widthMm: number,
  risers: number,
  values: Readonly<Record<string, string | number | boolean>> = {},
): StoredAddOnElement<{
  readonly id: string;
  readonly kind: "architecture.stair";
  readonly levelId: string;
  readonly topLevelId: string;
  readonly start: { readonly x: number; readonly y: number };
  readonly end: { readonly x: number; readonly y: number };
  readonly widthMm: number;
  readonly risers: number;
}> {
  return {
    id: asElementId(id),
    kind: "architecture.stair",
    classId: "arch.stair",
    version: 1,
    authoredRev: {},
    levelId: LV1.id,
    topLevelId: LV2.id,
    start: { x: startFt[0] * FT, y: startFt[1] * FT },
    end: { x: endFt[0] * FT, y: endFt[1] * FT },
    widthMm,
    risers,
    values,
  };
}

function railing(
  id: string,
  heightMm: number,
  values: Readonly<Record<string, string | number | boolean>> = {},
): StoredAddOnElement<{
  readonly id: string;
  readonly kind: "architecture.railing";
  readonly levelId: string;
  readonly start: { readonly x: number; readonly y: number };
  readonly end: { readonly x: number; readonly y: number };
  readonly heightMm: number;
}> {
  return {
    id: asElementId(id),
    kind: "architecture.railing",
    classId: "arch.railing",
    version: 1,
    authoredRev: {},
    levelId: LV1.id,
    start: { x: 0, y: 0 },
    end: { x: 10 * FT, y: 0 },
    heightMm,
    values,
  };
}

function determination(
  id: string,
  key: string,
  value: string | number | boolean,
  edition?: string,
): DeterminationElement {
  return {
    id: asElementId(id),
    kind: "determination",
    version: 1,
    authoredRev: {},
    determination: {
      key,
      subject: { kind: "model" },
      value,
      inputs: [],
      reasoning: "Test code record",
      decidedBy: "Test Reviewer",
      confidence: "high",
      status: "recorded",
      ...(edition ? { edition } : {}),
      decidedAt: "2026-12-29T00:00:00Z",
    },
  };
}

function modelOf(elements: readonly BimElement[], id = "res-energy-remodel"): ModelState {
  return {
    modelId: id,
    revision: asRevision(1),
    elements: Object.fromEntries(elements.map((e) => [e.id, e])),
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

describe("Slice 5: residential energy, IRC extra rules, and kernel-phase-native remodel scope", () => {
  it("passes runPackConformance 100%, registers parameters, and matches amended ORSC energy overrides by jurisdiction/codeOfRecord", () => {
    const conformance = runPackConformance(testEnergyRemodelPack);
    expect(conformance.problems).toEqual([]);
    expect(conformance.ok).toBe(true);

    const fields = packFieldRegistry(packSet);
    expect(fields.field("arch.wall", "architecture.thermal_transmittance")).toBeDefined();
    expect(fields.field("arch.wall", ENERGY_REMODEL_PARAM.fireSeparationDistanceMm)).toBeDefined();
    expect(fields.field("arch.wall", "architecture.load_bearing")).toBeDefined();
    expect(fields.field("arch.stair", ENERGY_REMODEL_PARAM.occupancyScope)).toBeDefined();
    expect(fields.field("arch.slab", ENERGY_REMODEL_PARAM.slabHeated)).toBeDefined();

    // Refuse malformed remodel_scope input cleanly.
    const read = packSet.items(PACK_READ_POINT).find((r) => r.id === ENERGY_REMODEL_READ_ID);
    expect(read?.run(modelOf([LV1]), { existing_year_built: 1200, extra: true })).toMatchObject({
      refused: expect.stringContaining("existing_year_built"),
    });

    // Oregon ORSC amended provision set matched by jurisdiction + code_of_record.energy.
    const orscEnergyOverride: ProvisionSetInput = {
      schema: 1,
      id: "orsc_2023_energy_screening",
      base: ENERGY_SCREENING_PROVISION_SET_ID,
      label: "ORSC 2023 Energy Screening Override",
      instrument: "ORSC",
      edition: "2023",
      jurisdiction: "US-OR",
      changes: [
        {
          change: "parameter",
          name: "ref_window_u_factor",
          value: 0.27,
          unit: "Btu/h.ft2.degF",
          reason: "Stricter ORSC window U-factor screening target",
        },
      ],
    };
    const orscPack = definePack(
      { id: "test_orsc_energy", name: "Test ORSC Energy", version: "0.1.0", kernel: "^1.45.0" },
      [contribute(PROVISION_SET_POINT, [{ vocabulary: ENERGY_ENVELOPE_VOCABULARY_ID, set: orscEnergyOverride }])],
    );
    const orscSet = PackSet.create([...installedFirstPartyPacks(), testEnergyRemodelPack, orscPack]);

    const wExt = wall("w_ext", 0, 0, 12 * FT, 0, {
      values: { "architecture.is_external": true, "architecture.thermal_transmittance": 0.2271 },
    });
    const win029 = opening("win_029", wExt, "window", 6 * FT, 36 * IN, 48 * IN, {
      values: { "architecture.thermal_transmittance": 1.647 },
    });

    const oregonModel = modelOf([
      LV1,
      determination("det_jur_or", "jurisdiction", "US-OR"),
      determination("det_code_or", "code_of_record.energy", "ORSC", "2023"),
      wExt,
      win029,
    ]);
    const washingtonModel = modelOf([
      LV1,
      determination("det_jur_wa", "jurisdiction", "US-WA"),
      determination("det_code_wa", "code_of_record.energy", "IECC", "2021"),
      wExt,
      win029,
    ]);

    const orThresholds = withPackSet(orscSet, () => resolveEnergyThresholds(oregonModel));
    expect(orThresholds.provisionSetId).toBe("orsc_2023_energy_screening");
    expect(orThresholds.windowMaxU).toBe(0.27);
    const ua = runPackCalc(orscSet, { calc: ENERGY_REMODEL_CALC_ID, model: oregonModel,
      inputs: { components: [{ id: "glass", category: "window", area_ft2: 100, u_factor: 0.29 }] } });
    if (!ua.ok) throw new Error("UA calculation failed");
    expect(ua.run.detail).toMatchObject({ status: "fail", totalUaProposed: 29, totalUaReference: 27 });

    const waThresholds = withPackSet(orscSet, () => resolveEnergyThresholds(washingtonModel));
    expect(waThresholds.provisionSetId).toBe(ENERGY_SCREENING_PROVISION_SET_ID);
    expect(waThresholds.windowMaxU).toBe(0.3);

    const orFindings = withPackSet(orscSet, () => runPackLint(oregonModel, orscSet)).filter(
      (f) => f.rule === ENERGY_REMODEL_LINT.envelopeThermalCheck,
    );
    expect(orFindings.some((f) => f.elementIds.includes("win_029"))).toBe(true);

    const waFindings = withPackSet(orscSet, () => runPackLint(washingtonModel, orscSet)).filter(
      (f) => f.rule === ENERGY_REMODEL_LINT.envelopeThermalCheck,
    );
    expect(waFindings.some((f) => f.elementIds.includes("win_029"))).toBe(false);
  });

  it("evaluates Total UA Tradeoff (IECC R402.1.5) where attic/wall insulation offsets slightly higher window U-factor, and fails when wall R-value drops", () => {
    const pass = runPackCalc(packSet, {
      calc: ENERGY_REMODEL_CALC_ID,
      inputs: ENERGY_UA_TRADEOFF_EXAMPLE,
    });
    expect(pass.ok).toBe(true);
    if (pass.ok) {
      expect(pass.run.values.find((v) => v.key === "status")?.value).toBe("pass");
      const proposed = Number(pass.run.values.find((v) => v.key === "total_ua_proposed")?.value);
      const ref = Number(pass.run.values.find((v) => v.key === "total_ua_reference")?.value);
      expect(proposed).toBeLessThanOrEqual(ref);
      expect(pass.run.detail).toMatchObject({ uaUnit: "Btu/(h·°F)" });
      expect(pass.run.values.filter((v) => v.key.startsWith("total_ua_")).map((v) => v.unit)).toEqual(["Btu/h", "Btu/h"]);
      expect(Number(pass.run.values.find((v) => v.key === "margin_pct")?.value)).toBeGreaterThan(0);
    }

    const degradedWall = runPackCalc(packSet, {
      calc: ENERGY_REMODEL_CALC_ID,
      inputs: {
        climate_zone: "4C",
        components: [
          { id: "ext-walls", category: "wall", area_ft2: 1400, r_value: 11, reference_u_factor: 0.045 },
          { id: "windows", category: "window", area_ft2: 260, u_factor: 0.34, reference_u_factor: 0.3 },
          { id: "front-door", category: "door", area_ft2: 21, u_factor: 0.18, reference_u_factor: 0.2 },
          { id: "attic-ceiling", category: "ceiling", area_ft2: 1600, r_value: 60, reference_u_factor: 0.026 },
          { id: "crawl-floor", category: "floor", area_ft2: 1600, r_value: 30, reference_u_factor: 0.033 },
        ],
        slabs: [{ id: "garage-apron", perimeter_ft: 40, heated: false, f_factor: 0.73, reference_f_factor: 0.73 }],
      },
    });
    expect(degradedWall.ok).toBe(true);
    if (degradedWall.ok) {
      expect(degradedWall.run.values.find((v) => v.key === "status")?.value).toBe("fail");
      expect(degradedWall.run.issues.some((i) => i.severity === "error")).toBe(true);
    }

    // Envelope lint check honors recorded UA pass determination and skips commercial/garage scopes.
    const wHighU = wall("w_u", 0, 0, 12 * FT, 0, {
      values: { "architecture.is_external": true, "architecture.thermal_transmittance": 0.341 },
    });
    const wComm = wall("w_comm", 20 * FT, 0, 32 * FT, 0, {
      values: { "architecture.is_external": true, [ENERGY_REMODEL_PARAM.occupancyScope]: "commercial" },
    });
    const failLint = withPackSet(packSet, () => runPackLint(modelOf([LV1, wHighU, wComm]), packSet)).filter(
      (f) => f.rule === ENERGY_REMODEL_LINT.envelopeThermalCheck,
    );
    expect(failLint.map((f) => f.elementIds)).toEqual([["w_u"]]);

    const uaPassedLint = withPackSet(packSet, () =>
      runPackLint(modelOf([LV1, wHighU, wComm, determination("det_ua", ENERGY_REMODEL_CALC_ID, "pass")]), packSet),
    ).filter((f) => f.rule === ENERGY_REMODEL_LINT.envelopeThermalCheck);
    expect(uaPassedLint).toEqual([]);
  });

  it("enforces garage-to-dwelling separation (R302.5.1/R302.6), property line separation (R302.1), and scoped IRC stair/guard checks (R311.7/R312.1)", () => {
    // 1. Garage-to-bedroom direct door fails; moving to hallway with 20-min door + 1/2" gypsum passes.
    const garage = room("rm_gar", "Garage", 0, 0, 20, 20, {
      values: { [ENERGY_REMODEL_PARAM.occupancyScope]: "accessory_garage" },
    });
    const bedroom = room("rm_bed", "Bedroom 1", 20, 0, 34, 12, {
      values: {
        [ENERGY_REMODEL_PARAM.occupancyScope]: "irc_dwelling",
        "residential.is_sleeping_room": true,
      },
    });
    const hallway = room("rm_hall", "Hallway", 20, 12, 34, 20, {
      values: { [ENERGY_REMODEL_PARAM.occupancyScope]: "irc_dwelling" },
    });
    const sepWallBad = wall("w_sep", 20 * FT, 0, 20 * FT, 20 * FT);
    const badDoor = opening("d_gar_bed", sepWallBad, "door", 6 * FT, 32 * IN, 80 * IN, {
      values: { "arch.fire_rating": "20 min" },
    });

    const badGarFindings = withPackSet(packSet, () =>
      runPackLint(modelOf([LV1, garage, bedroom, hallway, sepWallBad, badDoor]), packSet),
    ).filter((f) => f.rule === ENERGY_REMODEL_LINT.garageDwellingSeparation);
    expect(badGarFindings.some((f) => f.message.includes("sleeping room"))).toBe(true);
    expect(badGarFindings.some((f) => f.message.includes("gypsum"))).toBe(true);

    // The 4 ft shared length on a 100 ft wall ends before the first of nine old samples.
    const longWall = wall("w_long", 20 * FT, 0, 20 * FT, 100 * FT);
    const shortRoom = room("short", "Bedroom", 20, 0, 34, 4, { values: { "residential.is_sleeping_room": true } });
    const endDoor = opening("end_door", longWall, "door", 2 * FT, 32 * IN, 80 * IN, {});
    const shortFindings = findingsOf(ENERGY_REMODEL_LINT.garageDwellingSeparation, [LV1, garage, shortRoom, longWall, endDoor]);
    expect(shortFindings.some((f) => f.message.includes("sleeping room"))).toBe(true);
    expect(shortFindings.some((f) => f.message.includes("gypsum"))).toBe(true);

    const sepWallGood = wall("w_sep", 20 * FT, 0, 20 * FT, 20 * FT, {
      values: { [ENERGY_REMODEL_PARAM.garageSeparationGypsumMm]: 12.7 },
    });
    const hardware = { [ENERGY_REMODEL_PARAM.doorSelfClosing]: true, [ENERGY_REMODEL_PARAM.doorSelfLatching]: true };
    const goodDoor = opening("d_gar_hall", sepWallGood, "door", 16 * FT, 32 * IN, 80 * IN, {
      values: { ...hardware, "arch.fire_rating": "20 min" },
    });
    const goodGarFindings = withPackSet(packSet, () =>
      runPackLint(modelOf([LV1, garage, bedroom, hallway, sepWallGood, goodDoor]), packSet),
    ).filter((f) => f.rule === ENERGY_REMODEL_LINT.garageDwellingSeparation);
    expect(goodGarFindings).toEqual([]);
    const ratedType: BimElement = {
      kind: "element_type", id: asElementId("rated"), version: 1, authoredRev: {}, name: "Rated assembly",
      values: { ...hardware, "arch.fire_rating": "20-minute" },
    };
    const typedDoor = { ...goodDoor, typeId: ratedType.id, values: {} };
    const typedLint = runPackLint(modelOf([LV1, garage, hallway, sepWallGood, ratedType, typedDoor]), packSet);
    expect(typedLint.filter((f) => f.rule === ENERGY_REMODEL_LINT.garageDwellingSeparation)).toEqual([]);

    const garageFindings = (values: Record<string, string | boolean | number>) =>
      findingsOf(ENERGY_REMODEL_LINT.garageDwellingSeparation, [LV1, garage, hallway, sepWallGood, { ...goodDoor, values }]);
    for (const material of ["solid_wood", "solid_steel", "honeycomb_core_steel"]) {
      const construction = { ...hardware, [ENERGY_REMODEL_PARAM.garageDoorMaterial]: material };
      expect(garageFindings({ ...construction, [ENERGY_REMODEL_PARAM.garageDoorThicknessMm]: 1.375 * IN })).toEqual([]);
      expect(garageFindings({ ...construction, [ENERGY_REMODEL_PARAM.garageDoorThicknessMm]: 1.25 * IN })).toHaveLength(1);
    }
    expect(garageFindings({ "arch.fire_rating": "20 min" })[0]?.message).toContain("self-latching");

    // Habitable room above garage requires 5/8 in. (15.875 mm) Type X gypsum.
    const bedAbove = room("rm_bed_up", "Bonus Room", 0, 0, 16, 16, {
      level: LV2,
      values: { [ENERGY_REMODEL_PARAM.occupancyScope]: "irc_dwelling" },
    });
    const aboveFindings = withPackSet(packSet, () =>
      runPackLint(modelOf([LV1, LV2, garage, hallway, bedAbove, sepWallGood, goodDoor]), packSet),
    ).filter((f) => f.rule === ENERGY_REMODEL_LINT.garageDwellingSeparation);
    expect(aboveFindings).toHaveLength(1);
    expect(aboveFindings[0]?.message).toContain("Type X");
    expect(aboveFindings[0]?.elementIds).toEqual([garage.id]);
    const nextDoor = room("rm_next", "Bedroom", 20, 0, 34, 12, { level: LV2 });
    expect(findingsOf(ENERGY_REMODEL_LINT.garageDwellingSeparation, [LV1, LV2, garage, nextDoor])).toEqual([]);
    const protectedGarage = { ...garage, values: {
      ...garage.values, [ENERGY_REMODEL_PARAM.garageCeilingTypeX]: true, [ENERGY_REMODEL_PARAM.garageSeparationGypsumMm]: 15.875,
    } };
    expect(findingsOf(ENERGY_REMODEL_LINT.garageDwellingSeparation, [LV1, LV2, protectedGarage, hallway, bedAbove, sepWallGood, goodDoor])).toEqual([]);

    // 2. Property line separation (IRC R302.1): <5 ft needs 1-hr rating, <3 ft forbids openings.
    const wLotLine = wall("w_lot", 0, 0, 15 * FT, 0, {
      values: {
        "architecture.is_external": true,
        [ENERGY_REMODEL_PARAM.fireSeparationDistanceMm]: 2.5 * FT,
        [ENERGY_REMODEL_PARAM.eaveProjectionMm]: 1 * FT,
      },
    });
    const ratedWall = { ...wLotLine, typeId: ratedType.id, values: {
      "architecture.is_external": true, [ENERGY_REMODEL_PARAM.fireSeparationDistanceMm]: 4 * FT,
    } };
    const wallType = { ...ratedType, values: { "arch.fire_resistance": 1 } };
    expect(runPackLint(modelOf([LV1, wallType, ratedWall]), packSet)
      .filter((f) => f.rule === ENERGY_REMODEL_LINT.propertyLineSeparation)).toEqual([]);
    const lotWin = opening("win_lot", wLotLine, "window", 7 * FT, 36 * IN, 36 * IN);
    const lotFindings = withPackSet(packSet, () =>
      runPackLint(modelOf([LV1, wLotLine, lotWin]), packSet),
    ).filter((f) => f.rule === ENERGY_REMODEL_LINT.propertyLineSeparation);
    expect(lotFindings.some((f) => f.message.includes("1-hr fire-resistance"))).toBe(true);
    expect(lotFindings.some((f) => f.message.includes("eave projection"))).toBe(true);
    expect(lotFindings.some((f) => f.message.includes("openings are prohibited"))).toBe(true);

    // 3. IRC stair/guard strictly opt-in for occupancy_scope === "irc_dwelling".
    const resStairBad = stair("st_bad", [0, 0], [8, 0], 30 * IN, 12, {
      [ENERGY_REMODEL_PARAM.occupancyScope]: "irc_dwelling",
      [ENERGY_REMODEL_PARAM.stairHeadroomMm]: 74 * IN,
    });
    const commStairIgnored = stair("st_comm", [20, 0], [28, 0], 30 * IN, 12, {
      [ENERGY_REMODEL_PARAM.occupancyScope]: "commercial",
    });
    const unscopedStairIgnored = stair("st_none", [40, 0], [48, 0], 30 * IN, 12);
    const resGuardBad = railing("rl_bad", 32 * IN, {
      [ENERGY_REMODEL_PARAM.occupancyScope]: "irc_dwelling",
    });
    const resGuardOk = railing("rl_ok", 36 * IN, {
      [ENERGY_REMODEL_PARAM.occupancyScope]: "irc_dwelling",
    });
    const commGuardIgnored = railing("rl_comm", 32 * IN, {
      [ENERGY_REMODEL_PARAM.occupancyScope]: "commercial",
    });

    const stairFindings = withPackSet(packSet, () =>
      runPackLint(
        modelOf([LV1, LV2, resStairBad, commStairIgnored, unscopedStairIgnored, resGuardBad, resGuardOk, commGuardIgnored]),
        packSet,
      ),
    ).filter((f) => f.rule === ENERGY_REMODEL_LINT.ircStairAndGuard);

    expect(stairFindings.find((f) => f.elementIds.includes("st_bad"))?.message).toEqual(
      expect.stringContaining("riser"),
    );
    expect(stairFindings.find((f) => f.elementIds.includes("st_bad"))?.message).toEqual(
      expect.stringContaining("tread"),
    );
    expect(stairFindings.find((f) => f.elementIds.includes("st_bad"))?.message).toEqual(
      expect.stringContaining("width"),
    );
    expect(stairFindings.find((f) => f.elementIds.includes("st_bad"))?.message).toEqual(
      expect.stringContaining("headroom"),
    );
    expect(stairFindings.some((f) => f.elementIds.includes("st_comm"))).toBe(false);
    expect(stairFindings.some((f) => f.elementIds.includes("st_none"))).toBe(false);
    expect(stairFindings.some((f) => f.elementIds.includes("rl_bad"))).toBe(true);
    expect(stairFindings.some((f) => f.elementIds.includes("rl_ok"))).toBe(false);
    expect(stairFindings.some((f) => f.elementIds.includes("rl_comm"))).toBe(false);
  });

  it("handles a 1972 house remodel using kernel phases: demo LF/SF, tie-ins, hazmat flags, and bearing cut-in rule", () => {
    const extBearingWall = wall("w_ext_existing", 0, 0, 24 * FT, 0, {
      phaseCreated: "phase-existing",
      values: {
        "architecture.load_bearing": true,
        [ENERGY_REMODEL_PARAM.existingYearBuilt]: 1972,
      },
    });
    const demoPartition = wall("w_demo_part", 10 * FT, 0, 10 * FT, 12 * FT, {
      heightMm: 9 * FT,
      thicknessMm: 5 * IN,
      phaseCreated: "phase-existing",
      phaseDemolished: "phase-new",
    });
    const demoSlab = slab("s_demo", 0, 0, 10, 10, {
      thicknessMm: 4 * IN,
      phaseCreated: "phase-existing",
      phaseDemolished: "phase-new",
    });
    const sliderCutInUnshored = opening("d_slider", extBearingWall, "door", 14 * FT, 8 * FT, 80 * IN, {
      phaseCreated: "phase-new",
    });
    const additionWall = wall("w_add", 24 * FT, 0, 24 * FT, 14 * FT, {
      phaseCreated: "phase-new",
    });
    const additionRoof = roof("rf_add", 18, 0, 30, 14, {
      phaseCreated: "phase-new",
    });

    const modelUnshored = modelOf([
      LV1,
      LV2,
      extBearingWall,
      demoPartition,
      demoSlab,
      sliderCutInUnshored,
      additionWall,
      additionRoof,
    ]);

    const scope = computeRemodelScope(modelUnshored);
    expect(scope.demolition.code).toBe("02-100");
    expect(scope.demolition.wallCount).toBe(1);
    expect(scope.demolition.wallLf).toBeCloseTo(12, 1);
    expect(scope.demolition.wallSf).toBeCloseTo(108, 1);
    expect(scope.demolition.slabCount).toBe(1);
    expect(scope.demolition.slabSf).toBeCloseTo(100, 1);
    expect(scope.demolition.slabConcreteCy).toBeGreaterThan(1.1);
    expect(scope.demolition.estimatedDebrisCy).toBeGreaterThan(scope.demolition.solidDebrisCy);

    expect(scope.tieIns.code).toBe("02-170");
    expect(scope.tieIns.cutIns).toHaveLength(1);
    expect(scope.tieIns.cutIns[0]?.openingId).toBe("d_slider");
    expect(scope.tieIns.cutIns[0]?.isLoadBearing).toBe(true);
    expect(scope.tieIns.wallAbutments.some((a) => a.newWallId === "w_add" && a.existingWallId === "w_ext_existing")).toBe(true);
    expect(scope.tieIns.roofTieIns.some((t) => t.roofId === "rf_add" && t.existingWallId === "w_ext_existing")).toBe(true);

    expect(scope.hazmat.code).toBe("02-160");
    expect(scope.hazmat.existingYearBuilt).toBe(1972);
    expect(scope.hazmat.leadRrpFlagged).toBe(true);
    expect(scope.hazmat.asbestosSurveyFlagged).toBe(true);
    expect(scope.hazmat.notices.length).toBe(2);

    const unshoredFindings = withPackSet(packSet, () => runPackLint(modelUnshored, packSet)).filter(
      (f) => f.rule === ENERGY_REMODEL_LINT.remodelBearingCutIn,
    );
    expect(unshoredFindings).toHaveLength(1);
    expect(unshoredFindings[0]?.elementIds).toContain("d_slider");
    expect(unshoredFindings[0]?.message).toContain(ENERGY_REMODEL_PARAM.shoringAndHeaderPlanned);

    const sliderPlanned = opening("d_slider", extBearingWall, "door", 14 * FT, 8 * FT, 80 * IN, {
      phaseCreated: "phase-new",
      values: { [ENERGY_REMODEL_PARAM.shoringAndHeaderPlanned]: true },
    });
    const modelPlanned = modelOf([
      LV1,
      LV2,
      extBearingWall,
      demoPartition,
      demoSlab,
      sliderPlanned,
      additionWall,
      additionRoof,
    ]);
    const plannedFindings = withPackSet(packSet, () => runPackLint(modelPlanned, packSet)).filter(
      (f) => f.rule === ENERGY_REMODEL_LINT.remodelBearingCutIn,
    );
    expect(plannedFindings).toEqual([]);
  });
});

it("checks automatic risers exactly as explicit ones and detects the short tread", () => {
  const top = { ...LV2, elevationMm: 2100 };
  const explicit = stair("auto", [0, 0], [2200 / FT, 0], 1000, 12, { [ENERGY_REMODEL_PARAM.occupancyScope]: "irc_dwelling" });
  const { risers, ...automatic } = explicit;
  expect(risers).toBe(12);
  const check = (s: BimElement) => runPackLint(modelOf([LV1, top, s]), packSet)
    .filter((f) => f.rule === ENERGY_REMODEL_LINT.ircStairAndGuard).map((f) => f.message);
  expect(check(automatic)).toEqual([expect.stringContaining("tread")]);
  expect(check(automatic)).toEqual(check(explicit));
  expect(check({ ...automatic, end: { x: 3000, y: 0 } })).toEqual([]);
});

it("uses Architecture's SI assembly resistance and excludes wood decks from the slab check", () => {
  const wallR = (id: string, r: number) => wall(id, 0, 0, 12 * FT, 0, {
    values: { "architecture.is_external": true, "architecture.r_value": r },
  });
  const deck = slab("deck", 0, 0, 10, 10, { values: { "residential.is_wood_deck": true } });
  const findings = runPackLint(modelOf([LV1, deck, slab("floor", 10, 0, 20, 10), wallR("low", 1), wallR("high", 6)]), packSet);
  expect(findings.filter((f) => f.rule === ENERGY_REMODEL_LINT.envelopeThermalCheck)
    .flatMap((f) => f.elementIds).sort()).toEqual(["floor", "low"]);
});

const demolished = <T extends BimElement>(el: T): T => ({ ...el, phaseDemolished: "phase-new" });

const findingsOf = (rule: string, elements: readonly BimElement[], set: PackSet = packSet) =>
  withPackSet(set, () => runPackLint(modelOf(elements), set)).filter((f) => f.rule === rule);

/** Each finding's elements, which lint reports sorted. */
const named = (findings: readonly { readonly elementIds: readonly string[] }[]) => findings.map((f) => f.elementIds.join(",")).sort();

const DWELLING = { [ENERGY_REMODEL_PARAM.occupancyScope]: "irc_dwelling" };
const GARAGE = { [ENERGY_REMODEL_PARAM.occupancyScope]: "accessory_garage" };

it("raises no separation finding for a demolished garage, bedroom, door, wall or window", () => {
  const garage = room("gar", "Garage", 0, 0, 20, 20, { values: GARAGE });
  const bedroom = room("bed", "Bedroom 1", 20, 0, 34, 20, { values: DWELLING });
  const sep = wall("w_sep", 20 * FT, 0, 20 * FT, 20 * FT);
  const door = opening("d_gar", sep, "door", 6 * FT, 32 * IN, 80 * IN);
  const separation = (...els: BimElement[]) => findingsOf(ENERGY_REMODEL_LINT.garageDwellingSeparation, [LV1, ...els]);

  expect(named(separation(garage, bedroom, sep, door))).toEqual(["bed,d_gar,w_sep", "bed,gar,w_sep"]);
  expect(separation(demolished(garage), bedroom, sep, door)).toEqual([]);
  expect(separation(garage, demolished(bedroom), sep, door)).toEqual([]);
  expect(named(separation(garage, bedroom, sep, demolished(door)))).toEqual(["bed,gar,w_sep"]);
  expect(separation(garage, bedroom, demolished(sep), door)).toEqual([]);

  const lot = wall("w_lot", 0, 0, 15 * FT, 0, {
    values: { [ENERGY_REMODEL_PARAM.fireSeparationDistanceMm]: 2.5 * FT, "arch.fire_resistance": 1 },
  });
  const win = opening("win_lot", lot, "window", 7 * FT, 36 * IN, 36 * IN);
  const lotLine = (...els: BimElement[]) => findingsOf(ENERGY_REMODEL_LINT.propertyLineSeparation, [LV1, ...els]);
  expect(lotLine(lot, win)).toHaveLength(1);
  expect(lotLine(lot, demolished(win))).toEqual([]);
  expect(lotLine(demolished(lot), win)).toEqual([]);
  const unrated = wall("w_lot", 0, 0, 15 * FT, 0, { values: { [ENERGY_REMODEL_PARAM.fireSeparationDistanceMm]: 2.5 * FT } });
  expect(lotLine(unrated)).toHaveLength(1);
  expect(lotLine(demolished(unrated))).toEqual([]);
});

it("raises no thermal finding for demolished envelope, or for an opening in a demolished wall", () => {
  const ext = wall("w_ext", 0, 0, 12 * FT, 0, { values: { "architecture.is_external": true } });
  const win = opening("win", ext, "window", 6 * FT, 36 * IN, 48 * IN);
  const floor = slab("floor", 0, 0, 10, 10);
  const cap = roof("rf", 0, 0, 10, 10);
  const thermal = (...els: BimElement[]) =>
    named(findingsOf(ENERGY_REMODEL_LINT.envelopeThermalCheck, [LV1, LV2, ...els]));

  expect(thermal(ext, win, floor, cap)).toEqual(["floor", "rf", "w_ext", "w_ext,win"]);
  expect(thermal(demolished(ext), demolished(floor), demolished(cap))).toEqual([]);
  expect(thermal(ext, demolished(win))).toEqual(["w_ext"]);
  expect(thermal(demolished(ext), win)).toEqual([]);
});

it("ignores a demolished slab over a stair and a demolished stair or guard", () => {
  const attic: Level = { ...LV2, id: asElementId("lv3"), name: "Level 3", elevationMm: 14 * FT };
  const flight = stair("st", [0, 0], [14, 0], 40 * IN, 16, DWELLING);
  const ceiling = slab("s_over", 0, -3, 20, 3, { level: attic });
  const narrow = stair("st_narrow", [0, 0], [14, 0], 30 * IN, 16, DWELLING);
  const low = railing("rl", 32 * IN, DWELLING);
  const stairs = (...els: BimElement[]) => findingsOf(ENERGY_REMODEL_LINT.ircStairAndGuard, [LV1, LV2, attic, ...els]);

  expect(stairs(flight, ceiling).map((f) => f.message)).toEqual([expect.stringContaining("headroom")]);
  expect(stairs(flight, demolished(ceiling))).toEqual([]);
  expect(stairs(narrow, low)).toHaveLength(2);
  expect(stairs(demolished(narrow), demolished(low))).toEqual([]);
});

it("still checks the width and stated tread of a stair with nowhere to climb to", () => {
  const stub = stair("st", [0, 0], [8, 0], 30 * IN, 12, { ...DWELLING, "architecture.tread_depth_mm": 230 });
  const { topLevelId, ...open } = stub;
  expect(topLevelId).toBe(LV2.id);
  const [finding] = findingsOf(ENERGY_REMODEL_LINT.ircStairAndGuard, [LV1, open]);
  expect(finding?.message).toContain("tread");
  expect(finding?.message).toContain("width");
  expect(finding?.message).not.toContain("riser");
});

it("skips a demolished cut-in opening but still counts it as demolition", () => {
  const bearing = wall("w_bear", 0, 0, 24 * FT, 0, { phaseCreated: "phase-existing", values: { "architecture.load_bearing": true } });
  const cut = opening("d_cut", bearing, "door", 12 * FT, 36 * IN, 80 * IN, { phaseCreated: "phase-new" });
  expect(findingsOf(ENERGY_REMODEL_LINT.remodelBearingCutIn, [LV1, bearing, cut])).toHaveLength(1);
  expect(findingsOf(ENERGY_REMODEL_LINT.remodelBearingCutIn, [LV1, bearing, demolished(cut)])).toEqual([]);
  expect(computeRemodelScope(modelOf([LV1, bearing, demolished(cut)])).demolition.openingCount).toBe(1);
});

it("does not treat a bedroom's closet as a sleeping room behind a garage door", () => {
  const garage = room("gar", "Garage", 0, 0, 20, 20, { values: GARAGE });
  const sep = wall("w_sep", 20 * FT, 0, 20 * FT, 20 * FT, { values: { [ENERGY_REMODEL_PARAM.garageSeparationGypsumMm]: 12.7 } });
  const door = opening("d_gar", sep, "door", 6 * FT, 32 * IN, 80 * IN, { values: {
    "arch.fire_rating": "20 min", [ENERGY_REMODEL_PARAM.doorSelfClosing]: true, [ENERGY_REMODEL_PARAM.doorSelfLatching]: true,
  } });
  const beyond = (name: string) =>
    findingsOf(ENERGY_REMODEL_LINT.garageDwellingSeparation, [LV1, garage, room("rm", name, 20, 0, 34, 20, { values: DWELLING }), sep, door])
      .map((f) => f.message);

  expect(beyond("Bedroom 1 Closet")).toEqual([]);
  expect(beyond("Bedroom 1")).toEqual([expect.stringContaining("sleeping room")]);
});

const energyAmendment = (id: string, windowU: number, base: string = ENERGY_SCREENING_PROVISION_SET_ID): ProvisionSetRow["set"] => ({
  schema: 1,
  id,
  base,
  label: id,
  instrument: "ORSC",
  edition: "2023",
  jurisdiction: "US-OR",
  changes: [{ change: "parameter", name: "ref_window_u_factor", value: windowU, unit: "Btu/h.ft2.degF", reason: "Test amendment" }],
});

const withEnergySets = (...sets: readonly ProvisionSetRow["set"][]): PackSet =>
  PackSet.create([
    ...installedFirstPartyPacks(),
    testEnergyRemodelPack,
    definePack({ id: "test_energy", name: "Test energy", version: "0.1.0", kernel: "^1.45.0" }, [
      contribute(PROVISION_SET_POINT, sets.map((set) => ({ vocabulary: ENERGY_ENVELOPE_VOCABULARY_ID, set }))),
    ]),
  ]);

const OREGON = determination("det_or", "jurisdiction", "US-OR");

it("applies neither of two rival energy amendments, in either load order, and says so", () => {
  const [first, second] = [energyAmendment("orsc_first", 0.27), energyAmendment("orsc_second", 0.25)];
  const host = wall("w", 0, 0, 12 * FT, 0, { values: { "architecture.is_external": true, "architecture.r_value": 6 } });
  const win = opening("win", host, "window", 6 * FT, 36 * IN, 48 * IN);
  const note = /orsc_(first|second) and orsc_(first|second) both fit this project/;

  for (const set of [withEnergySets(first, second), withEnergySets(second, first)]) {
    const thresholds = withPackSet(set, () => resolveEnergyThresholds(modelOf([LV1, OREGON])));
    expect(thresholds).toMatchObject({ provisionSetId: ENERGY_SCREENING_PROVISION_SET_ID, windowMaxU: 0.3, jurisdictionMatched: null });
    expect(thresholds.notes).toEqual([expect.stringMatching(note)]);
    expect(thresholds.notice).toMatch(note);

    const findings = findingsOf(ENERGY_REMODEL_LINT.envelopeThermalCheck, [LV1, OREGON, host, win], set);
    expect(findings.map((f) => f.message)).toEqual([expect.stringMatching(note)]);

    const ua = runPackCalc(set, { calc: ENERGY_REMODEL_CALC_ID, model: modelOf([LV1, OREGON]),
      inputs: { components: [{ id: "glass", category: "window", area_ft2: 100, u_factor: 0.29 }] } });
    if (!ua.ok) throw new Error("UA calculation failed");
    expect(ua.run.detail).toMatchObject({ notice: expect.stringMatching(note) });
  }
});

it("takes the energy amendment that extends the other, in either load order", () => {
  const state = energyAmendment("orsc", 0.27);
  const revised = energyAmendment("orsc_rev", 0.25, "orsc");
  for (const set of [withEnergySets(state, revised), withEnergySets(revised, state)]) {
    expect(withPackSet(set, () => resolveEnergyThresholds(modelOf([LV1, OREGON])))).toMatchObject({
      provisionSetId: "orsc_rev", windowMaxU: 0.25, notes: [],
    });
  }
});

it("lets the energy code of record decide the energy amendment, before the residential one", () => {
  const set = withEnergySets(energyAmendment("orsc", 0.27));
  const chosen = (...codes: readonly (readonly [discipline: string, value: string, edition: string])[]) => {
    const records = codes.map(([discipline, value, edition], i) => determination(`det_code_${i}`, `code_of_record.${discipline}`, value, edition));
    const { provisionSetId, notes } = withPackSet(set, () => resolveEnergyThresholds(modelOf([LV1, OREGON, ...records])));
    return [provisionSetId, ...notes];
  };
  const base = ENERGY_SCREENING_PROVISION_SET_ID;

  expect(chosen(["energy", "ORSC", "2023"])).toEqual(["orsc"]);
  expect(chosen(["residential", "ORSC", "2023"])).toEqual(["orsc"]);
  expect(chosen(["electrical", "NEC", "2023"])).toEqual(["orsc"]);
  expect(chosen(["energy", "IECC", "2021"], ["residential", "ORSC", "2023"])).toEqual([base]);
  expect(chosen(["energy", "IECC", "2018"], ["energy", "IECC", "2021"])).toEqual([base, expect.stringContaining("recorded more than once")]);
  expect(chosen(["energy", "OEESC", "2025"])).toEqual([base, expect.stringContaining("records OEESC 2025")]);
  // With no separate instrument, the record's own words still name the code.
  expect(chosen(["energy", "IECC 2018", "2018"])).toEqual([base, expect.stringContaining("records IECC 2018,")]);
});

it("uses the opening union on the profiled wall and distinguishes sprinkler protection at 3 to 5 feet", () => {
  const e = ENERGY_REMODEL_PARAM;
  const at = (distance: number, protectedHome: boolean, width: number) => {
    const host = wall("wall", 0, 0, 10 * FT, 0, { heightMm: 8 * FT, values: {
      [e.fireSeparationDistanceMm]: distance * FT, [e.sprinkleredDwelling]: protectedHome, "arch.fire_resistance": 1,
    } });
    const win = opening("win", host, "window", 5 * FT, width, 4 * FT);
    return findingsOf(ENERGY_REMODEL_LINT.propertyLineSeparation, [LV1, host, win, { ...win, id: asElementId("same") }]);
  };
  expect(at(3, false, 5 * FT)).toEqual([]);
  expect(at(4, false, 5 * FT + 1)[0]?.message).toContain("25%");
  expect(at(5, false, 6 * FT)).toEqual([]);
  expect(at(3, true, 6 * FT)).toEqual([]);
  expect(at(2.99, true, FT)[0]?.message).toContain("prohibited");
  const plain = wall("plain", 0, 0, 10 * FT, 0, { values: { [e.fireSeparationDistanceMm]: 3 * FT, [e.sprinkleredDwelling]: true } });
  expect(findingsOf(ENERGY_REMODEL_LINT.propertyLineSeparation, [LV1, plain])).toEqual([]);
});

it("distinguishes a flight guard, a landing guard and a guard used as a stair handrail", () => {
  const check = (role: string, h: number) => findingsOf(ENERGY_REMODEL_LINT.ircStairAndGuard, [LV1, railing("rail", h * IN, {
    [ENERGY_REMODEL_PARAM.occupancyScope]: "irc_dwelling", [ENERGY_REMODEL_PARAM.guardLocation]: role,
  })]);
  expect(check("open_stair", 34)).toEqual([]);
  expect(check("open_stair", 33)).toHaveLength(1);
  expect(check("level", 34)).toHaveLength(1);
  expect(check("open_stair_handrail", 38)).toEqual([]);
  expect(check("open_stair_handrail", 39)).toHaveLength(1);
});
