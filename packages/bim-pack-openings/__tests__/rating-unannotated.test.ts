/** @jest-environment node */
/**
 * Idea 229: keep "no annotation" apart from an explicit "not rated". A door marked NR and a door with no rating
 * written are both unrated, but they lead to different actions, so the state and the finding say which. And
 * the legacy vocabulary and the lint rule's severity are unchanged.
 */
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { contribute, definePack, PackSet, PACK_CONTRACT_VERSION } from "@permitzip/bim-kernel/packs";
import { RATING_KIND_POINT, type RatingKindRow } from "@permitzip/bim-kernel/rated-routes";
import { RULE_IDS, openings, openingsShowcaseCommands, ratingState } from "../src";
import { ratingAnnotationSource } from "../src/ratings";
import { saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, saveSet, setValues, wall, withElement } from "./helpers/model";

const set = openingsSet();
const R = RULE_IDS;

function stateOf(rating: unknown): ReturnType<typeof ratingState> {
  const m = apply(set, emptyModel("openings-unannotated-state"), [level, wall("W-1", 0), door("D-1", "W-1")]);
  const d = m.elements["D-1"] as BimElement & { values?: Record<string, unknown> };
  const el = (rating === undefined ? d : { ...d, values: { ...(d.values ?? {}), "arch.fire_rating": rating } }) as BimElement;
  const model = withElement(m, el);
  return withPackSet(set, () => ratingState(model.elements, el));
}

/** One door D-1 in wall W-1, with a closer-and-latch set so only rating rules can speak. */
function oneDoor(wallValues: Record<string, unknown>, rating: string | number | null): ModelState {
  return apply(set, emptyModel("openings-unannotated-rule"), [
    level,
    wall("W-1", 0, { values: wallValues }),
    door("D-1", "W-1", { ...(rating === null ? {} : { "arch.fire_rating": rating }), "architecture.door_operation": "SINGLE_SWING_LEFT", "architecture.door_handing": "LH" }),
    saveSet("HW-1"),
    setValues(["D-1"], { "openings.hardware_set": "HW-1" }),
    saveTable(),
  ]);
}

const findings = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule.startsWith("openings.") && f.elementIds.includes("D-1"));

describe("ratingState keeps an explicit not-rated apart from no rating written", () => {
  it.each([
    ["NR", "NR"],
    ["non-rated", "non-rated"],
    ["Not rated", "Not rated"],
    ["nonrated", "nonrated"],
    ["no", "no"],
    [" n/a ", "n/a"],
    ["0 min", "0 min"],
    [0, "0"],
  ])("%j is marked not rated", (value, raw) => {
    expect(stateOf(value)).toEqual({ s: "unrated", marked: { key: "arch.fire_rating", raw } });
  });

  it.each([undefined, null, false, "", "   "])("%j is unannotated", (value) => {
    expect(stateOf(value)).toEqual({ s: "unrated" });
  });
});

describe("door_rating_mismatch says which kind of unrated door it is", () => {
  it("a door with no rating written", () => {
    const [f] = findings(oneDoor({ "arch.fire_resistance": 1 }, null));
    expect(f).toMatchObject({ rule: R.doorRatingMismatch, severity: "error" });
    expect(f?.message).toBe("D-1: no fire rating written, but wall W-1 (1-hour) needs a door rated at least 36-minute (Test-only rating table).");
  });

  it("a door marked NR", () => {
    const [f] = findings(oneDoor({ "arch.fire_resistance": 1 }, "NR"));
    expect(f).toMatchObject({ rule: R.doorRatingMismatch, severity: "error" });
    expect(f?.message).toBe('D-1: marked not rated ("NR"), but wall W-1 (1-hour) needs a door rated at least 36-minute (Test-only rating table).');
  });

  it("a door marked Not rated is the same error as one marked NR", () => {
    const fs = findings(oneDoor({ "arch.fire_resistance": 1 }, "Not rated"));
    expect(fs.map((f) => [f.rule, f.severity])).toEqual([[R.doorRatingMismatch, "error"]]);
  });

  it("keeps an unreadable annotation as the existing warning, not a not-rated mismatch", () => {
    const fs = findings(oneDoor({ "arch.fire_resistance": 1 }, "B-label"));
    expect(fs.map((f) => [f.rule, f.severity])).toEqual([[R.doorRatingUnreadable, "warning"]]);
  });
});

describe("the Showcase sheet shows both kinds of unrated door", () => {
  it("OP-2 is marked Not rated and OP-3 has no rating written, both in the 1-hour wall", () => {
    const base = apply(set, emptyModel("openings-unannotated-showcase"), [level]);
    const m = apply(set, base, openingsShowcaseCommands({ levelId: "L1", elements: base.elements }));
    const found = runPackLint(m, set);
    const mismatch = (id: string) => found.find((f) => f.rule === R.doorRatingMismatch && f.elementIds.includes(id))?.message ?? "";
    expect(mismatch("op-door-2").startsWith('OP-2: marked not rated ("Not rated"), but wall op-wall (1-hour) needs a door rated at least 36-minute')).toBe(true);
    expect(mismatch("op-door-3").startsWith("OP-3: no fire rating written, but wall op-wall (1-hour) needs a door rated at least 36-minute")).toBe(true);
  });
});

describe("door handover records rating evidence and the supplied reading method separately", () => {
  const doorId = "op-door-2";
  const report = (m: ModelState, readings: Parameters<typeof openings.doorRatingHandover>[1]) => withPackSet(set, () => openings.doorRatingHandover(m, readings));

  it("never guesses how an annotation was read, or substitutes zero for no annotation", () => {
    const base = apply(set, emptyModel("handover"), [level]);
    const m = apply(set, base, openingsShowcaseCommands({ levelId: "L1", elements: base.elements }));
    const before = JSON.stringify(m);
    expect(report(m, [
      { elementId: "op-door-1", readBy: "geometric" },
      { elementId: doorId, readBy: "visual" },
      { elementId: "op-door-3" },
    ])).toEqual({ doors: [
      { elementId: "op-door-1", mark: "OP-1", readBy: "geometric", status: "rated", rating: { value: 1, unit: "h" }, annotation: { from: "instance", key: "arch.fire_rating", raw: "60 min" } },
      { elementId: doorId, mark: "OP-2", readBy: "visual", status: "explicit_not_rated", rating: null, annotation: { from: "instance", key: "arch.fire_rating", raw: "Not rated" } },
      { elementId: "op-door-3", mark: "OP-3", readBy: "not_recorded", status: "unannotated", rating: null, annotation: null },
    ] });
    expect(JSON.stringify(m)).toBe(before);
  });

  it("identifies an inherited numeric zero and holds if the inherited type was not read", () => {
    const m = apply(set, emptyModel("handover-type"), [
      level, wall("W-1", 0), door("D-1", "W-1"),
      { type: "create_element_type", typeId: "DT-1", name: "Synthetic inherited annotation", forKinds: ["opening"], values: { "arch.fire_resistance": 0 } },
    ]);
    const typed = withElement(m, { ...m.elements["D-1"], typeId: "DT-1" } as BimElement);
    const selection = [{ elementId: "D-1", readBy: "held" }] as const;
    expect(report(typed, selection)).toMatchObject({ doors: [{ status: "explicit_not_rated", readBy: "held", rating: null, annotation: { from: "type", key: "arch.fire_resistance", raw: "0" } }] });
    const sliced = { ...typed, elements: Object.fromEntries(Object.entries(typed.elements).filter(([id]) => id !== "DT-1")) };
    expect(report(sliced, selection)).toMatchObject({ doors: [{ status: "held", rating: null, annotation: null, reason: expect.stringContaining("DT-1") }] });
  });

  const RES = "arch.fire_resistance", RATE = "arch.fire_rating";
  it.each<[Record<string, unknown>, Record<string, unknown>, { readonly key: string; readonly raw: string; readonly from: "type" | "instance" }]>([
    // The two say the same hours, so only the field that was read can say which one counted.
    [{ [RES]: "60 min" }, { [RATE]: "1 hr" }, { key: RATE, raw: "1 hr", from: "instance" }],
    [{ [RES]: "1 HR" }, { [RATE]: "60 min" }, { key: RATE, raw: "60 min", from: "instance" }],
    [{ [RATE]: "1 hr" }, { [RES]: "60 min" }, { key: RATE, raw: "1 hr", from: "type" }],
    [{}, { [RES]: "60 min", [RATE]: "1 hr" }, { key: RATE, raw: "1 hr", from: "instance" }],
    [{ [RES]: 1 }, { [RATE]: "60 min" }, { key: RES, raw: "1", from: "type" }],
    [{ [RES]: "2 HR" }, { [RATE]: "1 hr" }, { key: RATE, raw: "1 hr", from: "instance" }],
    [{ [RES]: "60 min" }, { [RATE]: "NR" }, { key: RES, raw: "60 min", from: "type" }],
    [{ [RES]: "60 min" }, { [RATE]: " " }, { key: RES, raw: "60 min", from: "type" }],
    // Above 4 hours on both: the field that was read is the one to fix.
    [{ [RES]: "300 min" }, { [RATE]: "5 hr" }, { key: RATE, raw: "5 hr", from: "instance" }],
  ])("type %j with element %j names the field that was read", (type, own, annotation) => {
    const m = apply(set, emptyModel("handover-source"), [
      level, wall("W-1", 0), door("D-1", "W-1"),
      { type: "create_element_type", typeId: "T", name: "Synthetic type", forKinds: ["opening", "wall"], values: type },
    ]);
    const typed = (id: string) => ({ ...m.elements[id], typeId: "T", values: { ...(m.elements[id] as { values?: object }).values, ...own } }) as BimElement;
    const model = withElement(withElement(m, typed("D-1")), typed("W-1"));
    expect(report(model, [{ elementId: "D-1" }])).toMatchObject({ doors: [{ annotation }] });
    const slab = { ...typed("W-1"), id: "S-1", kind: "slab" } as unknown as BimElement, ceiling = { ...slab, id: "C-1", kind: "ceiling" } as unknown as BimElement;
    for (const el of [model.elements["W-1"]!, slab, ceiling]) {
      expect(withPackSet(set, () => ratingAnnotationSource(model.elements, el, ratingState(model.elements, el)))).toEqual(annotation);
    }
  });

  it("keeps unreadable annotations held and will not produce a partial report for a missing door", () => {
    const m = oneDoor({ "arch.fire_resistance": 1 }, "90 mn");
    expect(report(m, [{ elementId: "D-1" }])).toMatchObject({ doors: [{ status: "held", rating: null, annotation: { raw: "90 mn" } }] });
    expect(report(m, [{ elementId: "D-1" }, { elementId: "MISSING" }])).toMatchObject({ refused: expect.stringContaining("MISSING") });
    expect(report(m, [{ elementId: "D-1" }, { elementId: "D-1", readBy: "visual" }])).toMatchObject({ refused: expect.stringContaining("more than once") });
  });

  it.each([
    [2, { s: "rated", hours: 2 }],
    [5, { s: "implausible", key: "custom.fire", raw: "5", hours: 5 }],
  ])("keeps the value and the place a rating kind says it read, when it reads only the type's %d", (typeHours, state) => {
    const typeValue = (el: BimElement, elements: ModelState["elements"]) => {
      const type = "typeId" in el && el.typeId ? elements[el.typeId] : undefined;
      const value = type?.kind === "element_type" ? type.values?.["custom.fire"] : undefined;
      return typeof value === "number" ? value : null;
    };
    const row: RatingKindRow = {
      id: "fire_resistance", label: "Fire resistance", unit: "hour", levels: [1, 2, 4], parameterKeys: ["custom.fire", "custom.alt"],
      read: typeValue,
      source: (el, elements) => { const value = typeValue(el, elements); return value === null ? null : { key: "custom.fire", raw: String(value), from: "type" }; },
    };
    const custom = PackSet.create([definePack({ id: "architecture", name: "Test ratings", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}`, firstParty: true }, [contribute(RATING_KIND_POINT, [row])])]);
    const type = { id: "T", kind: "element_type", version: 1, authoredRev: {}, name: "Type", values: { "custom.fire": typeHours } } as unknown as BimElement;
    const el = { id: "D", kind: "opening", version: 1, authoredRev: {}, typeId: "T", values: { "custom.fire": "NR" } } as unknown as BimElement;
    const elements = { T: type, D: el };
    withPackSet(custom, () => {
      const read = ratingState(elements, el);
      expect(read).toEqual(state);
      expect(ratingAnnotationSource(elements, el, read)).toEqual({ key: "custom.fire", raw: String(typeHours), from: "type" });
    });
  });

  it("keeps the field an out-of-range rating was found in when the kind doesn't say what it read", () => {
    const row: RatingKindRow = {
      id: "fire_resistance", label: "Fire resistance", unit: "hour", levels: [1, 2, 4], parameterKeys: ["custom.fire", "custom.alt"],
      read: (el) => {
        const values = (el as { readonly values?: Readonly<Record<string, unknown>> }).values;
        const a = values?.["custom.fire"], b = values?.["custom.alt"];
        return a === undefined && typeof b === "number" ? b : null;
      },
    };
    const custom = PackSet.create([definePack({ id: "architecture", name: "Test ratings", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}`, firstParty: true }, [contribute(RATING_KIND_POINT, [row])])]);
    const el = { id: "D", kind: "opening", version: 1, authoredRev: {}, values: { "custom.fire": "90", "custom.alt": 90 } } as unknown as BimElement;
    withPackSet(custom, () => {
      const read = ratingState({ D: el }, el);
      expect(read).toEqual({ s: "implausible", key: "custom.fire", raw: "90", hours: 90 });
      expect(ratingAnnotationSource({ D: el }, el, read)).toEqual({ key: "custom.fire", raw: "90", from: "instance" });
    });
  });
});
