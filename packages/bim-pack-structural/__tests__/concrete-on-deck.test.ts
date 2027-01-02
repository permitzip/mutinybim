// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Concrete on a composite deck that no stated weight includes, a stated weight with no span to send it along, and two
 * floors on one spot. Each is said in `problems`. No load changes.
 *
 * Hand check (fixture in two-bay-frame.ts), B2, a W16X26 with a 25 ft tributary width:
 *   bare 3VL deck 2.2 psf + 15 psf           26 + 17.2 × 25   =   456.0 plf
 *   5 in average of 145 pcf concrete          145 × 5/12       =    60.42 psf
 *   one slab, 2.2 + 60.42 + 15 = 77.62 psf    26 + 77.62 × 25  = 1,966.4 plf
 */
import { asElementId, type ElementId, type ElementTypeElement, type ModelState, type ParamValue, type Slab, type Vec2 } from "@permitzip/bim-kernel/types";
import { leastConcretePsf } from "../src/floor-weight-gaps";
import { METAL_DECK_CLASS, steelDeckSdi, steelDeckSdiInputSchema, structuralLoadPath } from "../src";
import { STEEL_DECK_SDI_PROFILES } from "../src/steel-deck-sdi";
import { withShafts } from "./fixtures/floor-shaft-pack";
import { FT, GROUND, twoBayFrame } from "./two-bay-frame";

const WEIGHT = "struct.deck_self_weight";
const SDL = "struct.deck_superimposed_dead";
const PROFILE = "struct.deck_profile";
const CONCRETE = (145 * 5) / 12;
const N_PER_M_PER_PLF = 4.4482216152605 / 0.3048;
type Values = Readonly<Record<string, ParamValue>>;
interface Floor { readonly id?: string; readonly classId?: string; readonly values: Values; readonly span?: boolean; readonly type?: Values; readonly levelId?: ElementId; readonly shiftMm?: number; readonly offsetMm?: number; readonly slope?: { readonly rise: number; readonly directionDeg: number }; readonly holes?: readonly (readonly Vec2[])[]; readonly outline?: readonly Vec2[]; readonly phases?: Partial<Pick<Slab, "phaseCreated" | "phaseDemolished">> }

/** The two-bay frame with these floors in place of its roof deck. */
function floors(...list: readonly Floor[]): ModelState {
  const model = twoBayFrame();
  const { "DECK-1": deck, ...rest } = model.elements as Record<string, ModelState["elements"][string]>;
  if (deck?.kind !== "slab" || deck.placement?.kind !== "area") throw new Error("DECK-1 is not a slab");
  const elements: Record<string, ModelState["elements"][string]> = { ...rest };
  for (const { id = "DECK-1", classId = METAL_DECK_CLASS, values, span = true, type, levelId, shiftMm = 0, offsetMm = 0, slope, holes, outline: drawn = deck.outline, phases } of list) {
    const outline = drawn.map((p) => ({ x: p.x + shiftMm, y: p.y }));
    const { spanDirectionDeg, ...flat } = deck.placement;
    const typeId = asElementId(`type-${id}`);
    if (type) elements[typeId] = { id: typeId, version: 1, authoredRev: {}, kind: "element_type", name: id, classId, values: type, forKinds: ["slab"] } satisfies ElementTypeElement;
    elements[id] = {
      ...deck, id: asElementId(id), classId, outline, values: { mark: id, ...values }, ...(type ? { typeId } : {}), ...phases,
      placement: { ...flat, outline, offsetMm, ...(slope ? { slope } : {}), ...(holes ? { holes } : {}), ...(levelId ? { levelId } : {}), ...(span && spanDirectionDeg !== undefined ? { spanDirectionDeg } : {}) },
    };
  }
  return { ...model, elements };
}

function read(model: ModelState) {
  const path = structuralLoadPath(model);
  const beam = path.beams.find((b) => b.id === "B2");
  if (!beam) throw new Error("no B2");
  return { problems: path.problems, dead: beam.uniformDead / N_PER_M_PER_PLF, live: beam.uniformLive / N_PER_M_PER_PLF };
}

const OFFICE = { "struct.occupancy": "office_space" };
const BARE: Values = { ...OFFICE, [PROFILE]: "3VL", "struct.deck_gauge": "20", [WEIGHT]: 2.2, [SDL]: 15 };
const ONE_SLAB: Values = { ...OFFICE, "struct.slab_on_deck": "yes", [PROFILE]: "3VL", [WEIGHT]: 2.2 + CONCRETE + 15 };
const TOPPING: Floor = { id: "TOP", classId: "arch.slab", values: { [WEIGHT]: CONCRETE } };

describe("concrete on a composite deck", () => {
  it("is named when the stated dead load can't include it, and no load changes", () => {
    const { problems, dead, live } = read(floors({ values: BARE }));
    expect(problems).toEqual([
      "DECK-1 is on 3VL composite deck and counts 2.2 psf self-weight and 15 psf superimposed dead load, too little to include concrete. Any concrete on it isn't in the beam, column or footing loads. To count it, replace this deck with one arch.slab: On metal deck set to yes, the same span direction and use, and the deck, concrete and other dead load together as its self-weight.",
    ]);
    expect(dead).toBeCloseTo(26 + 17.2 * 25, 6);
    expect(live).toBeCloseTo(1250, 6);
  });

  it("is counted, with nothing to say, in the one-slab form the message names", () => {
    const { problems, dead, live } = read(floors({ classId: "arch.slab", values: ONE_SLAB }));
    expect(problems).toEqual([]);
    expect(dead).toBeCloseTo(26 + (17.2 + CONCRETE) * 25, 6);
    expect(live).toBeCloseTo(1250, 6);
  });

  it("is asked for on a slab on deck that states only the sheet", () => {
    const { problems } = read(floors({ classId: "arch.slab", values: { ...ONE_SLAB, [WEIGHT]: 2.2 } }));
    expect(problems).toEqual([expect.stringMatching(/counts 2\.2 psf self-weight, too little.*State the deck and concrete together as its self-weight\.$/)]);
  });

  it.each(["1.5VL", "2VL", "3VL", "3vl", " 2 VL "])("is named for a composite profile: %s", (profile) => {
    for (const classId of [METAL_DECK_CLASS, "struct.floor_deck"]) expect(read(floors({ classId, values: { ...BARE, [PROFILE]: profile } })).problems).toHaveLength(1);
  });

  it("is read from the deck's type", () => {
    expect(read(floors({ values: { ...OFFICE, [SDL]: 15 }, type: { [PROFILE]: "3VL", [WEIGHT]: 2.2 } })).problems).toHaveLength(1);
  });

  it.each(["1.5B", "1.5WR", "1.5BAD", "3N", "3PLN", ""])("is never raised on a roof profile, or none: %s", (profile) => {
    for (const classId of [METAL_DECK_CLASS, "struct.roof_deck", "struct.floor_deck"]) expect(read(floors({ classId, values: { ...BARE, [PROFILE]: profile } })).problems).toEqual([]);
  });

  it("is never raised on a bare roof deck class, whatever its profile", () => {
    expect(read(floors({ classId: "struct.roof_deck", values: BARE })).problems).toEqual([]);
  });

  it("stays quiet once the stated dead load could hold the lightest concrete, in either value", () => {
    const least = leastConcretePsf("3VL");
    expect(least).toBeCloseTo(26.25, 9);
    expect(read(floors({ values: { ...BARE, [WEIGHT]: 2.2 + CONCRETE } })).problems).toEqual([]);
    expect(read(floors({ values: { ...BARE, [SDL]: 15 + CONCRETE } })).problems).toEqual([]);
    expect(read(floors({ values: { ...BARE, [SDL]: least - 2.2 } })).problems).toEqual([]);
    expect(read(floors({ values: { ...BARE, [SDL]: least - 2.3 } })).problems).toHaveLength(1);
  });

  it("leaves a blank self-weight to its own message", () => {
    const { [WEIGHT]: _blank, ...rest } = BARE;
    expect(read(floors({ values: rest })).problems).toEqual(["DECK-1 has no stated self-weight, so its own weight isn't counted"]);
  });

  it.each(STEEL_DECK_SDI_PROFILES)("uses the lightest floor the composite check takes: %s", (profile) => {
    const ribIn = Number.parseFloat(profile);
    const run = (input: object) => steelDeckSdi(steelDeckSdiInputSchema.parse({ deck_profile: profile, gage: 20, slab_total_depth_in: ribIn + 2, unit_weight_pcf: 90, span_ft: 8, ...input }));
    expect(run({}).wetConcretePsf).toBeCloseTo(leastConcretePsf(profile), 9);
    expect(run({}).toppingOk).toBe(true);
    expect(run({ slab_total_depth_in: ribIn + 1.99 }).toppingOk).toBe(false);
    expect(() => run({ unit_weight_pcf: 89 })).toThrow();
  });
});

describe("concrete entered as a floor of its own", () => {
  const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x = 0, y = 0]) => ({ x: x * FT, y: y * FT }));
  const composite = (problems: readonly string[]) => problems.filter((p) => p.includes("composite deck"));
  const PANELS: Floor[] = [{ id: "P1", values: BARE, outline: box(0, 0, 15, 50) }, { id: "P2", values: BARE, outline: box(15, 0, 30, 50) }];

  it.each<[string, Floor[], Vec2[]]>([
    ["two deck panels under one topping", PANELS, box(0, 0, 30, 50)],
    ["a topping with a point along a straight side", [{ values: BARE }], [...box(0, 0, 30, 50), { x: 0, y: 25 * FT }]],
    ["a topping run 6 in. past the deck", [{ values: BARE }], box(-0.5, -0.5, 30.5, 50.5)],
  ])("is in the loads, so no deck is named: %s", (_name, decks, outline) => {
    const { problems, dead } = read(floors(...decks, { ...TOPPING, outline }));
    expect(composite(problems)).toEqual([]);
    expect(dead).toBeCloseTo(26 + (17.2 + CONCRETE) * 25, 6);
  });

  it("names a topping that covers only part of the deck, and doesn't say to replace the deck", () => {
    const { problems } = read(floors({ values: BARE }, { ...TOPPING, outline: box(0, 0, 15, 50) }));
    expect(composite(problems)).toEqual([
      "DECK-1 is on 3VL composite deck and counts 2.2 psf self-weight and 15 psf superimposed dead load, too little to include concrete. Part of it is covered by TOP, which states enough weight to be its concrete. Any other concrete on it isn't in the beam, column or footing loads. Check what TOP includes before adding weight here, or concrete may count twice.",
    ]);
  });

  it("is in the loads when it is poured in two parts, but not when both parts lie on the same half", () => {
    const half = { ...TOPPING, outline: box(0, 0, 15, 50) };
    expect(composite(read(floors({ values: BARE }, half, { ...TOPPING, id: "TOP-2", outline: box(15, 0, 30, 50) })).problems)).toEqual([]);
    expect(composite(read(floors({ values: BARE }, half, { ...half, id: "TOP-2" })).problems)).toEqual([expect.stringContaining("covered by TOP, TOP-2, which state enough weight")]);
  });

  describe("drawn in metres", () => {
    const M = 1000;
    const at = (...points: readonly (readonly [number, number])[]): Vec2[] => points.map(([x, y]) => ({ x: x * M, y: y * M }));
    const rect = (x0: number, y0: number, x1: number, y1: number) => at([x0, y0], [x1, y0], [x1, y1], [x0, y1]);
    const DECK: Floor = { values: BARE, outline: rect(0, 0, 10, 10) };
    const tops = (...outlines: readonly Vec2[][]): Floor[] => outlines.map((outline, i) => ({ ...TOPPING, id: `T${i + 1}`, outline }));
    const said = (...list: readonly Floor[]) => composite(read(floors(...list)).problems);
    const PARTLY = [expect.stringContaining("Part of it is covered by")];
    const NONE = [expect.stringMatching(/replace this deck with one arch\.slab/)];

    it("is covered by pours that lap each other, and by pours on an L", () => {
      expect(said(DECK, ...tops(rect(0, 0, 6, 10), rect(4, 0, 10, 10), rect(4, 0, 6, 10)))).toEqual([]);
      const L = at([0, 0], [10, 0], [10, 5], [5, 5], [5, 10], [0, 10]);
      expect(said({ ...DECK, outline: L }, ...tops(rect(0, 0, 10, 6), rect(0, 5, 6, 10)))).toEqual([]);
      // Lapped as much, but a tenth of the deck is bare.
      expect(said(DECK, ...tops(rect(0, 0, 6, 10), rect(4, 0, 9, 10), rect(4, 0, 6, 10)))).toEqual(PARTLY);
    });

    it("is covered by a hundred strips of a hundredth each, but not by half of them", () => {
      const strips = tops(...Array.from({ length: 100 }, (_, i) => rect(i / 10, 0, (i + 1) / 10, 10)));
      expect(said(DECK, ...strips)).toEqual([]);
      expect(said(DECK, ...strips.slice(0, 50))).toEqual(PARTLY);
      // Narrower still, each is less than the edge of a floor alongside.
      expect(said(DECK, ...tops(...Array.from({ length: 40 }, (_, i) => rect(i / 20, 0, (i + 1) / 20, 10))))).toEqual(PARTLY);
    });

    it("says so when the cover can't be measured", () => {
      const strips = tops(...Array.from({ length: 200 }, (_, i) => rect(i / 20, 0, (i + 1) / 20, 10)));
      expect(said(DECK, ...strips)).toEqual([expect.stringMatching(/T1, T2, T3 and 197 more lie on it and state enough weight to be its concrete, but how much of it they cover couldn't be worked out/)]);
    });

    it("must lie on the deck, whatever level it is entered on", () => {
      const [top] = tops(rect(0, 0, 10, 10)) as [Floor];
      expect(said(DECK, { ...top, offsetMm: 5000 })).toEqual(NONE);
      expect(said(DECK, { ...top, offsetMm: -5000 })).toEqual(NONE);
      // The fixture's floors are 38 mm thick: on top of the deck, and a little proud of it.
      for (const offsetMm of [0, 38, 80]) expect(said(DECK, { ...top, offsetMm })).toEqual([]);
      const level = (id: string) => { const el = twoBayFrame().elements[asElementId(id)]; if (el?.kind !== "level") throw new Error(id); return el.elevationMm; };
      const roof = twoBayFrame().elements[asElementId("DECK-1")];
      if (roof?.kind !== "slab" || roof.placement?.kind !== "area") throw new Error("DECK-1");
      expect(said(DECK, { ...top, levelId: GROUND, offsetMm: level(roof.placement.levelId) - level(GROUND) + 38 })).toEqual([]);
    });

    it("leaves bare what is under an opening in it, unless the deck has the opening too", () => {
      const [top] = tops(rect(0, 0, 10, 10)) as [Floor];
      const holes = [rect(2, 2, 8, 8)];
      expect(said(DECK, { ...top, holes })).toEqual(PARTLY);
      expect(said({ ...DECK, holes }, { ...top, holes })).toEqual([]);
      expect(said({ ...DECK, holes }, top)).toEqual([]);
      expect(said(DECK, { ...top, holes }, { ...top, id: "PLUG", outline: rect(2, 2, 8, 8) })).toEqual([]);
    });

    it("measures the uncovered strip against the deck remaining after openings", () => {
      const deck = { ...DECK, holes: [rect(1, 1, 9, 9)] };
      // 0.8 m² out of 36 m² remains bare, though only 0.8% of the gross outline.
      expect(said(deck, ...tops(rect(0, 0, 9.92, 10)))).toEqual(PARTLY);
      expect(said(deck, ...tops(rect(0, 0, 9.97, 10)))).toEqual([]);
    });

    it("identifies a crossing slope even when none of its corners meets the deck", () => {
      const slope = { rise: 0.1, directionDeg: 0 };
      const [top] = tops(rect(0, 0, 10, 10)) as [Floor];
      expect(said(DECK, { ...top, slope, offsetMm: -500 })).toEqual([expect.stringContaining("couldn't be worked out")]);
      expect(said(DECK, { ...top, slope, offsetMm: -1500 })).toEqual(NONE);
    });

    describe("in phases", () => {
      const P1 = asElementId("phase-existing"), P2 = asElementId("phase-new");
      const [whole, left, right] = tops(rect(0, 0, 10, 10), rect(0, 0, 5, 10), rect(5, 0, 10, 10)) as [Floor, Floor, Floor];
      const OLD = { phaseCreated: P1 }, NEW = { phaseCreated: P2 }, GONE = { phaseCreated: P1, phaseDemolished: P2 };
      const deck = { ...DECK, phases: OLD };
      const bareIn = (phase: string) => [expect.stringContaining(`enough weight to be its concrete, but doesn't cover all of it in ${phase}. Any other concrete on it then isn't in the beam`)];

      it("must cover it in every phase the deck stands in, and names the one it doesn't", () => {
        expect(said(deck, { ...whole, phases: NEW })).toEqual(bareIn("Existing"));
        expect(said(deck, { ...whole, phases: GONE })).toEqual(bareIn("New construction"));
        expect(said(deck, { ...left, phases: OLD }, { ...right, phases: NEW })).toEqual([expect.stringContaining("T2, T3 state enough weight to be its concrete, but don't cover all of it in Existing.")]);
      });

      it("is quiet when it lasts as long as the deck, or is poured again", () => {
        for (const phases of [undefined, OLD, NEW, GONE]) expect(said({ ...DECK, phases }, { ...whole, phases })).toEqual([]);
        expect(said({ ...DECK, phases: NEW }, { ...whole, phases: OLD })).toEqual([]);
        expect(said(DECK, { ...whole, phases: NEW })).toEqual([]);
        expect(said(deck, { ...whole, phases: GONE }, { ...whole, id: "AGAIN", phases: NEW })).toEqual([]);
      });

      it("has an add-on's opening only while the opening stands", () => {
        const holes = [rect(2, 2, 8, 8)];
        const shaft = (hostId: string, phases: object) => ({ id: asElementId(`SHAFT-${hostId}`), kind: "zz.shaft", version: 1, authoredRev: {}, hostId, position: { x: 5 * M, y: 5 * M }, size: { x: 6 * M, y: 6 * M }, ...phases }) as unknown as ModelState["elements"][string];
        const cut = (list: readonly Floor[], ...shafts: readonly ModelState["elements"][string][]) => withShafts(() => {
          const model = floors(...list);
          return composite(read({ ...model, elements: { ...model.elements, ...Object.fromEntries(shafts.map((s) => [s.id, s])) } }).problems);
        });
        const top = { ...whole, phases: OLD };
        // The topping always has the hole. The deck gets its own only later, so 36 m² of it is bare until then.
        expect(cut([deck, { ...top, holes }], shaft("DECK-1", NEW))).toEqual(bareIn("Existing"));
        expect(cut([deck, { ...top, holes }], shaft("DECK-1", GONE))).toEqual(bareIn("New construction"));
        expect(cut([deck, { ...top, holes }], shaft("DECK-1", OLD))).toEqual([]);
        // An opening in the topping alone.
        expect(cut([deck, top], shaft("T1", NEW))).toEqual(bareIn("New construction"));
        expect(cut([deck, top], shaft("T1", OLD))).toEqual(PARTLY);
        // Both cut together, and a shaft that was filled before this deck was built.
        expect(cut([deck, top], shaft("DECK-1", NEW), shaft("T1", NEW))).toEqual([]);
        expect(cut([{ ...deck, phases: NEW }, top], shaft("T1", GONE))).toEqual([]);
      });

      it("isn't covered by two halves that never stand together", () => {
        expect(said(deck, { ...left, phases: GONE }, { ...right, phases: NEW })).toEqual(PARTLY);
      });

      it("measures each phase's own floors, whatever their ids", () => {
        const [a, b] = tops(rect(0, 0, 3, 10), rect(3, 0, 6, 10)) as [Floor, Floor];
        // One floor named like the two that replace it, which leave part of the deck bare.
        for (const id of ["A|B", "A+B", 'A","B']) {
          expect(said(deck, { ...whole, id, phases: GONE }, { ...a, id: "A", phases: NEW }, { ...b, id: "B", phases: NEW }))
            .toEqual([expect.stringContaining("don't cover all of it in New construction.")]);
        }
      });
    });

    it("isn't covered by a floor with another slope, wherever they touch", () => {
      const UNKNOWN = [expect.stringContaining("T1 lies on it and states enough weight to be its concrete, but how much of it it covers couldn't be worked out.")];
      const [top] = tops(rect(0, 0, 10, 10)) as [Floor];
      const slope = { rise: 0.1, directionDeg: 0 };
      // It meets the deck along one edge, and is 1 m above it at the other.
      expect(said(DECK, { ...top, offsetMm: 38, slope })).toEqual(UNKNOWN);
      // Within 50 mm of it all over, but not parallel.
      expect(said(DECK, { ...top, offsetMm: 38, slope: { ...slope, rise: 0.004 } })).toEqual(UNKNOWN);
      expect(said({ ...DECK, slope }, { ...top, offsetMm: 38, slope: { ...slope, directionDeg: 90 } })).toEqual(UNKNOWN);
      // Another floor that is flush answers for the deck.
      expect(said(DECK, { ...top, offsetMm: 38, slope }, { ...top, id: "FLAT", offsetMm: 38 })).toEqual([]);
    });

    it("is covered by floors with the deck's own slope", () => {
      const slope = { rise: 0.1, directionDeg: 0 };
      const [whole, low, high] = tops(rect(0, 0, 10, 10), rect(0, 0, 5, 10), rect(5, 0, 10, 10)) as [Floor, Floor, Floor];
      expect(said({ ...DECK, slope }, { ...whole, offsetMm: 38, slope })).toEqual([]);
      // Each pour is set from its own low edge. A slope rounded to 1 in 10,000 is the same slope.
      expect(said({ ...DECK, slope }, { ...low, offsetMm: 38, slope }, { ...high, offsetMm: 538, slope: { ...slope, rise: 0.1001 } })).toEqual([]);
      expect(said({ ...DECK, slope }, { ...whole, offsetMm: 138, slope })).toEqual(NONE);
    });

    it("keeps its 50 mm limits on a flat deck", () => {
      const [top] = tops(rect(0, 0, 10, 10)) as [Floor];
      for (const offsetMm of [-50, 88]) expect(said(DECK, { ...top, offsetMm })).toEqual([]);
      for (const offsetMm of [-50.001, 88.001]) expect(said(DECK, { ...top, offsetMm })).toEqual(NONE);
    });

    it("isn't covered by halves in two separate structures", () => {
      const [left, right] = tops(rect(0, 0, 5, 10), rect(5, 0, 10, 10)) as [Floor, Floor];
      const grouped = (floor: Floor, group: string): Floor => ({ ...floor, values: { ...floor.values, "struct.separation_group": group } });
      // The beams under both can't be added up either, so only the messages are read.
      const named = (...list: readonly Floor[]) => composite(structuralLoadPath(floors(DECK, ...list)).problems);
      expect(named(grouped(left, "A"), grouped(right, "B"))).toEqual(PARTLY);
      expect(named(grouped(left, "A"), grouped(right, "A"))).toEqual([]);
      expect(named(grouped(left, "A"), right)).toEqual([]);
    });
  });

  it("distinguishes physical cover from a topping with no beam to carry it", () => {
    // Roof is 15 ft above Ground. The topping lies on the deck, but Ground has no beams.
    const m = floors({ values: BARE }, { ...TOPPING, levelId: GROUND, offsetMm: 15 * FT + 38 });
    const { dead, problems } = read(m);
    expect(dead).toBeCloseTo(26 + 17.2 * 25, 6);
    expect(composite(problems)).toEqual([]);
    expect(problems).toContain("TOP lies on DECK-1 but no beam receives its weight. Check its level and span direction.");
  });

  it("leaves the reactions of unrelated members unchanged", () => {
    const base = structuralLoadPath(floors({ values: BARE }));
    const more = structuralLoadPath(floors({ values: BARE }, { ...TOPPING, shiftMm: 1000 * FT }));
    expect(more.beams).toEqual(base.beams);
    expect(more.columns).toEqual(base.columns);
    expect(more.footings).toEqual(base.footings);
  });

  it("gets one cure, not two, when the topping has no span direction", () => {
    const { problems } = read(floors({ values: BARE }, { ...TOPPING, span: false }));
    expect(problems).toEqual([expect.stringMatching(/^TOP states a self-weight.*Set its span direction/)]);
  });

  it("doesn't answer for a deck beside it, on another level, or under too light a topping", () => {
    const wide = floors({ values: BARE }, { id: "FAR", values: BARE, shiftMm: 3000 * FT }, { ...TOPPING, shiftMm: 30 * FT }, { ...TOPPING, id: "LOW", levelId: GROUND }, { ...TOPPING, id: "THIN", values: { [WEIGHT]: 10 } });
    const said = composite(read(wide).problems);
    expect(said).toHaveLength(2);
    for (const text of said) expect(text).toMatch(/replace this deck with one arch\.slab/);
  });
});

describe("a stated weight with no span direction", () => {
  const SAID = "TOP states a self-weight of 60.4 psf but has no span direction, so no beam, column or footing gets it. Set its span direction if beams carry it, or state that it is on grade.";

  it("is named, its own or its type's, and no load changes", () => {
    for (const top of [{ ...TOPPING, span: false }, { ...TOPPING, span: false, values: {}, type: { [WEIGHT]: CONCRETE } }]) {
      const { problems, dead } = read(floors({ values: { ...BARE, [PROFILE]: "1.5B" } }, top));
      expect(problems).toEqual([SAID]);
      expect(dead).toBeCloseTo(26 + 17.2 * 25, 6);
    }
  });

  it("stays quiet with no weight, a zero, on grade, or on a level with no beam", () => {
    const quiet: Floor[] = [
      { ...TOPPING, values: {} }, { ...TOPPING, values: { [WEIGHT]: 0 } }, { ...TOPPING, values: { [WEIGHT]: "60" } },
      { ...TOPPING, values: { [WEIGHT]: 60, "struct.slab_on_grade": "yes" } }, { ...TOPPING, levelId: GROUND },
    ];
    for (const top of quiet) expect(read(floors({ values: { ...BARE, [PROFILE]: "1.5B" } }, { ...top, span: false })).problems).toEqual([]);
  });
});

describe("two floors on one spot", () => {
  const TWICE = "DECK-1 and TOP cover the same area on one level and both state a use, so live load there may be counted twice. If they are one floor, enter it as one element.";
  const used = { ...TOPPING, values: { ...TOPPING.values, ...OFFICE } };

  it("are named when both state a use, and the live load stays as entered", () => {
    const { problems, dead, live } = read(floors({ values: BARE }, used));
    expect(problems).toEqual([TWICE]);
    expect(dead).toBeCloseTo(26 + (17.2 + CONCRETE) * 25, 6);
    expect(live).toBeCloseTo(2500, 6);
  });

  it("distinguishes separate elevations that still load the same beams by level", () => {
    const { live, problems } = read(floors({ values: BARE }, { ...used, offsetMm: 5000 }));
    expect(live).toBeCloseTo(2500, 6);
    expect(problems).not.toContain(TWICE);
    expect(problems).toContain("DECK-1 and TOP share a plan outline at different heights on one level. Check which beams receive both live loads. Use separate levels for separate storeys.");
    expect(read(floors({ values: BARE }, { ...used, offsetMm: 38 })).problems).toEqual([TWICE]);
  });

  it("are named when one outline has a point along a straight side", () => {
    const outline = [[0, 0], [30, 0], [30, 50], [0, 50], [0, 25]].map(([x = 0, y = 0]) => ({ x: x * FT, y: y * FT }));
    expect(read(floors({ values: BARE }, { ...used, outline })).problems).toEqual([TWICE]);
  });

  it("are told apart by their sides, not only their corners, and matched from any corner either way round", () => {
    const at = (...points: readonly (readonly [number, number])[]): Vec2[] => points.map(([x, y]) => ({ x: x * 1000, y: y * 1000 }));
    const A = at([0, 0], [10, 0], [10, 10], [5, 2.5], [0, 10]);
    const B = at([0, 0], [5, 2.5], [10, 0], [10, 10], [0, 10]);
    const same = (outline: Vec2[]) => read(floors({ values: BARE, outline: A }, { ...used, outline })).problems.filter((p) => p.includes("same area"));
    expect(same(B)).toEqual([]);
    for (const turned of [A, [...A.slice(2), ...A.slice(0, 2)]]) for (const ring of [turned, [...turned].reverse()]) expect(same(ring)).toEqual([TWICE]);
  });

  it("are not named when one states no use, and the topping's weight answers for the deck's concrete", () => {
    expect(read(floors({ values: BARE }, TOPPING)).problems).toEqual(["TOP has no use, so it carries no live load"]);
  });

  it("are not named on different levels, beside each other, or never standing together", () => {
    const same = (problems: readonly string[]) => problems.filter((p) => p.includes("same area"));
    for (const top of [{ ...used, levelId: GROUND }, { ...used, shiftMm: 30 * FT }]) expect(same(read(floors({ values: BARE }, top)).problems)).toEqual([]);
    const model = floors({ values: { ...BARE, "struct.separation_group": "A" } }, { ...used, values: { ...used.values, "struct.separation_group": "B" } });
    expect(same(structuralLoadPath(model).problems)).toEqual([]);
  });
});
