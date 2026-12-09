/** @jest-environment node */
// Batch 16: the weathering sets whose workbook cells sit late (a review finding on #437). Values are checked under their
// headers, every record; the literal values below are the workbook's own cells, read under their corrected header.
import {
  APPLICATION_SETS,
  checkOpening,
  DIMENSION_VARIANTS,
  DOOR_TYPES,
  FINISH_SETS,
  FRAME_INSTALL_OPTIONS,
  FRAME_TYPES,
  HARDWARE_FAMILIES,
  HARDWARE_SETS,
  PERFORMANCE_SETS,
  SECURITY_OPTIONS,
  SECURITY_TYPES,
  WEATHERING_SETS,
} from "../src";

const ALL_NO = { fire: "no", egress: "no", accessible: "no", electrified: "no", securityDevices: "no", weathering: "no" } as const;
const byCode = (code: string) => WEATHERING_SETS.find((w) => w.code === code)!;

// The workbook's state words, as its other sheets use them.
const LIFECYCLE = ["DESIGN ACTIVE", "EVIDENCE PARENT", "SUSPENDED", "PROJECT SPECIFIC", "LEGACY"];
const ASSIGNMENT = ["ASSIGNABLE", "CONDITIONAL", "NON-ASSIGNABLE", "BLOCKED"];
const PROCUREMENT = ["CONDITIONAL", "BLOCKED", "READY"];
const STATE_WORDS = new Set([...LIFECYCLE, ...ASSIGNMENT, ...PROCUREMENT]);

const INTERIOR = ["WT-INT-SMOKE", "WT-INT-ACOUSTIC", "WT-INT-LIGHT"];
const WITH_EXTRA = ["WT-HM-EXT-SHELTERED", "WT-HM-EXT-NORMAL", "WT-HM-EXT-SEVERE", "WT-AL-EXT-SHELTERED", "WT-AL-EXT-NORMAL", "WT-AL-EXT-SEVERE", "WT-WASHDOWN", "WT-COLD-ROOM", "WT-FREEZER", "WT-FLOOD", "WT-PEST"];
const UNHEADED = "Unheaded workbook column (after Opening Force)";

describe("weathering sets: each value under its own header", () => {
  it.each(WEATHERING_SETS.map((w) => [w.code, w] as const))("%s: states are state words, or blank where lost", (_, w) => {
    expect(["", ...LIFECYCLE]).toContain(w.lifecycle);
    expect(["", ...ASSIGNMENT]).toContain(w.assignment);
    expect(["", ...PROCUREMENT]).toContain(w.procurement);
    expect(w.lifecycle).not.toBe("");
  });

  it.each(WEATHERING_SETS.map((w) => [w.code, w] as const))("%s: no column repeats its neighbour's seal, and threshold and bottom name no meeting seal", (_, w) => {
    if (w.details["Meeting-Stile Seals"]) expect(w.details["Meeting-Stile Seals"]).not.toBe(w.details["Head / Jamb Seals"]);
    expect(w.threshold).not.toMatch(/meeting/i);
    expect(w.bottom).not.toMatch(/meeting/i);
    expect(w.details["Pan"] ?? "").not.toMatch(/bottom/i);
    expect(w.details["Opening Force"] ?? "").not.toMatch(/drain/i);
  });

  it("lost states are exactly those pushed past the last column: procurement for 14 sets, assignment for 11", () => {
    expect(WEATHERING_SETS.filter((w) => w.procurement === "").map((w) => w.code)).toStrictEqual([...INTERIOR, ...WITH_EXTRA]);
    expect(WEATHERING_SETS.filter((w) => w.assignment === "").map((w) => w.code)).toStrictEqual(WITH_EXTRA);
    expect(WEATHERING_SETS.filter((w) => UNHEADED in w.details).map((w) => w.code)).toStrictEqual(WITH_EXTRA);
  });

  it("WT-HM-EXT-NORMAL reads as the workbook's cells under their headers", () => {
    const w = byCode("WT-HM-EXT-NORMAL");
    expect([w.threshold, w.weatherstripping, w.bottom, w.lifecycle, w.assignment, w.procurement]).toStrictEqual([
      "System bottom coordinated with threshold",
      "Continuous compatible head/jamb seals",
      "System bottom coordinated with threshold",
      "DESIGN ACTIVE",
      "",
      "",
    ]);
    expect(w.details).toStrictEqual({
      "Functional Claims": "Air/water/thermal by approved project criteria",
      "Door / Frame Compatibility": "Exterior hollow-metal door/frame system",
      "Head / Jamb Seals": "Continuous compatible head/jamb seals",
      "Meeting-Stile Seals": "Compatible meeting seal if pair",
      "Bottom Type": "System bottom coordinated with threshold",
      Pan: "Normally required unless documented otherwise",
      Flashing: "Required by envelope detail",
      "End Dams": "Where pan used",
      Weeps: "Maintain frame/sill drainage",
      "Perimeter Joint": "Compatible exterior perimeter joint",
      "Air Barrier Interface": "Continuous air-barrier tie-in",
      "Vapour-Control Interface": "Approved vapour-control interface",
      "Water Discharge": "Drain to exterior without concealed retention",
      "Opening Force": "Project criteria",
      Replaceability: "Replaceable seals and threshold inserts",
      Maintenance: "Seasonal inspection, cleaning and seal replacement",
      "Exposure Inputs": "Wind-driven rain, snow, freeze-thaw, salt, pressure and drainage",
      [UNHEADED]: "Accessible profile and operating force review",
    });
  });

  it("WT-INT-SMOKE sits one late throughout: lifecycle and assignment survive, no extra value", () => {
    const w = byCode("WT-INT-SMOKE");
    expect([w.lifecycle, w.assignment, w.procurement]).toStrictEqual(["EVIDENCE PARENT", "CONDITIONAL", ""]);
    expect([w.details["Meeting-Stile Seals"], w.details["Bottom Type"], w.details["Opening Force"], w.details["Exposure Inputs"]]).toStrictEqual([
      "Exact listed meeting-stile system where pair",
      "Listed bottom/threshold where required",
      "Project accessibility criteria",
      "Rating, pressure, smoke classification and opening configuration",
    ]);
    expect(UNHEADED in w.details).toBe(false);
  });

  it("WT-FREEZER keeps its unheaded value, and its exposure inputs under Exposure Inputs", () => {
    const w = byCode("WT-FREEZER");
    expect(w.details[UNHEADED]).toBe("Emergency release and accessible operation review");
    expect(w.details["Exposure Inputs"]).toBe("Temperature, humidity, frost, heater, floor and safety release");
    expect(w.lifecycle).toBe("EVIDENCE PARENT");
  });

  it("the two sets the shift didn't touch are unchanged", () => {
    expect([byCode("WT-EXT-01").lifecycle, byCode("WT-EXT-01").assignment, byCode("WT-EXT-01").procurement]).toStrictEqual(["LEGACY", "CONDITIONAL", "BLOCKED"]);
    expect([byCode("WT-ALGL-EXT").lifecycle, byCode("WT-ALGL-EXT").assignment, byCode("WT-ALGL-EXT").procurement]).toStrictEqual(["DESIGN ACTIVE", "ASSIGNABLE", "CONDITIONAL"]);
  });
});

describe("every record of every table: no state word outside a state or status column", () => {
  const TABLES = { DOOR_TYPES, FRAME_TYPES, HARDWARE_SETS, SECURITY_TYPES, WEATHERING_SETS, FINISH_SETS, SECURITY_OPTIONS, PERFORMANCE_SETS, APPLICATION_SETS, DIMENSION_VARIANTS, FRAME_INSTALL_OPTIONS, HARDWARE_FAMILIES };
  it.each(Object.entries(TABLES))("%s", (_, rows) => {
    const misplaced = (rows as readonly { code: string; details: Readonly<Record<string, string>> }[]).flatMap((r) =>
      Object.entries(r.details)
        .filter(([k, v]) => STATE_WORDS.has(v) && !/state|status/i.test(k))
        .map(([k]) => `${r.code} ${k}`),
    );
    expect(misplaced).toStrictEqual([]);
  });
});

describe("the check on a set whose states are lost", () => {
  it("says assignability isn't checked, as info, and doesn't hold on the lost text", () => {
    const r = checkOpening({ ...ALL_NO, weatheringSet: "WT-HM-EXT-NORMAL" }).results;
    expect(r.find((x) => x.gate === "weathering_state_unrecorded")).toMatchObject({
      level: "unknown",
      text: "WT-HM-EXT-NORMAL: the workbook row runs past its last column, so its assignment and procurement state is lost and assignability isn't checked",
    });
    expect(r.some((x) => x.gate === "not_assignable")).toBe(false);
    expect(checkOpening({ ...ALL_NO, weatheringSet: "WT-INT-SMOKE" }).results.find((x) => x.gate === "weathering_state_unrecorded")?.text).toMatch(/its procurement state is lost/);
  });

  it("stays quiet on a set with all three states", () => {
    expect(checkOpening({ ...ALL_NO, weatheringSet: "WT-ALGL-EXT" }).results.some((x) => x.gate === "weathering_state_unrecorded")).toBe(false);
  });
});
