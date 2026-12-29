// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
/** Rated crossings compared with limits typed from a listing, and read round one compartment (#231). Every limit is made up. */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { ratedCrossings, type FirestopListing, type RatedCrossingOptions, type RatedCrossingReport } from "../src";

beforeAll(() => installFirstPartyAddOns());

type Raw = { readonly type: string } & Readonly<Record<string, unknown>>;
const NOTE = "fire.firestop_note";
const LISTING: FirestopListing = { id: "Sample system 1", source: "Made up for this test", hours: 2, hostKinds: ["wall"], minHostMm: 150, domains: ["pipe"], materials: ["copper"], maxSizeMm: 62, insulated: "no", minSpaceMm: 10 };
const wallType = (typeId: string, hours: number | null): Raw => ({ type: "create_element_type", typeId, name: typeId, forKinds: ["wall"], values: hours === null ? {} : { "arch.fire_resistance": hours } });
const wall = (elementId: string, a: readonly [number, number], b: readonly [number, number], typeId = "w2h", thicknessMm = 200): Raw =>
  ({ type: "create_element", kind: "wall", elementId, levelId: "L1", typeId, size: { thicknessMm, heightMm: 3000 }, placement: { kind: "line", start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] } } });
const run = (idPrefix: string, x: number, more: object = {}): Raw => ({
  type: "route_run", idPrefix, levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 50.8, material: "copper" }, elevationMm: 1500,
  system: { id: "cw", kind: "domestic_cold_water", name: "Cold water" }, points: [{ x, y: -1000 }, { x, y: 1000 }], ...more,
});
const duct = (idPrefix: string, x: number): Raw => run(idPrefix, x, { domain: "duct", size: { shape: "rect", width: 400, height: 200 }, system: { id: "sa", kind: "supply_air", name: "Supply" } });
const bore = (elementId: string, s: number, size: number, note = "sample SYSTEM 1 "): readonly Raw[] => [
  { type: "create_hosted", elementId, kind: "opening", openingType: "opening", hostId: "a", side: 1, s, size: { widthMm: size, heightMm: size }, values: { "opening.sill_mm": 1500 - size / 2, "opening.shape": "round", ...(note ? { [NOTE]: note } : {}) } },
];
const make = (...commands: readonly Raw[]): ModelState => withUpgradePolicy(() => true, () => {
  const m = twoLevels("firestop-listing");
  for (const c of [wallType("w2h", 2), wallType("w3h", 3), wallType("plain", null), ...commands]) m.ok(c);
  return m.head;
});
function read(m: ModelState, options: RatedCrossingOptions = {}): RatedCrossingReport {
  const out = ratedCrossings(m, options);
  if ("refused" in out) throw new Error(out.refused);
  return out;
}
const compared = (m: ModelState, listing: FirestopListing = LISTING) => read(m, { evidenceKey: NOTE, listings: [listing] }).hosts[0]?.crossings.map((c) => c.listing);
const A = wall("a", [0, 0], [6000, 0]);

describe("firestop listings", () => {
  it("finds a pipe inside every limit typed, whatever the case of the note", () => {
    expect(compared(make(A, ...bore("h", 1000, 100), run("p", 1000)))).toEqual([{ match: "within", listingId: "Sample system 1", outside: [], notKnown: [] }]);
  });

  it.each([
    ["a wall raised to 3 hours", make(wall("a", [0, 0], [6000, 0], "w3h"), ...bore("h", 1000, 100), run("p", 1000)), ["hours"]],
    ["a thinner wall", make(wall("a", [0, 0], [6000, 0], "w2h", 120), ...bore("h", 1000, 100), run("p", 1000)), ["host_thickness"]],
    ["a bigger pipe with no room left", make(A, ...bore("h", 1000, 110), run("p", 1000, { size: { shape: "pipe", nominalMm: 101.6, material: "copper" } })), ["size", "space"]],
    ["another material", make(A, ...bore("h", 1000, 100), run("p", 1000, { size: { shape: "pipe", nominalMm: 50.8, material: "pvc" } })), ["material"]],
  ])("says %s is outside", (_, m, outside) => {
    expect(compared(m)?.[0]).toMatchObject({ match: "outside", outside });
  });

  it("says a duct is outside a pipe listing, and that its material isn't known", () => {
    expect(compared(make(A, ...bore("h", 1000, 600), duct("d", 1000)))?.[0]).toMatchObject({ match: "outside", outside: expect.arrayContaining(["run_kind", "size"]), notKnown: ["material"] });
  });

  it("doesn't know the space where no hole is modeled", () => {
    const m = make(A, run("p", 1000), { type: "set_element_values", elementIds: ["p-s1"], values: { [NOTE]: "Sample system 1" } });
    expect(compared(m)?.[0]).toMatchObject({ match: "not_known", outside: [], notKnown: ["space"] });
  });

  it("doesn't know whether an insulated pipe is covered when nobody typed it", () => {
    const { insulated: _, ...untyped } = LISTING;
    const bare = make(A, ...bore("h", 1000, 200), run("p", 1000)), pipe = bare.elements["p-s1"];
    if (pipe?.kind !== "run_segment") throw new Error("no pipe");
    const wrapped = { ...bare, elements: { ...bare.elements, [pipe.id]: { ...pipe, insulation: { thickness: 25 } } } } as ModelState;
    expect(compared(bare, untyped)?.[0]?.match).toBe("within");
    expect(compared(wrapped, untyped)?.[0]).toMatchObject({ match: "not_known", notKnown: ["insulation"] });
    expect(compared(wrapped)?.[0]).toMatchObject({ match: "outside", outside: ["insulation"] });
  });

  it("says when no listing has the note's name, and compares nothing without a note", () => {
    expect(compared(make(A, ...bore("h", 1000, 100, "Something else"), run("p", 1000)))).toEqual([{ match: "no_listing", listingId: null, outside: [], notKnown: [] }]);
    expect(compared(make(A, ...bore("h", 1000, 100, ""), run("p", 1000)))).toEqual([undefined]);
  });

  it("adds nothing to the read when no listing is given", () => {
    const [c] = read(make(A, ...bore("h", 1000, 100), run("p", 1000)), { evidenceKey: NOTE }).hosts[0]?.crossings ?? [];
    expect(c).not.toHaveProperty("listing");
  });

  it.each([
    [{ listings: [LISTING] }, /give evidenceKey too/],
    [{ evidenceKey: NOTE, listings: [LISTING, { ...LISTING, id: "sample system 1" }] }, /listed twice/],
    [{ evidenceKey: NOTE, listings: [{ ...LISTING, source: " " }] }, /say where its limits were read/],
    [{ evidenceKey: NOTE, listings: [{ ...LISTING, hours: 0 }] }, /hours must be above 0/],
    [{ evidenceKey: NOTE, listings: [{ ...LISTING, domains: [] }] }, /domains is a list/],
    [{ evidenceKey: NOTE, listings: [{ ...LISTING, minSpaceMm: -1 }] }, /can't be negative/],
    [{ hostIds: ["a"], compartmentIds: ["z"] }, /not both/],
    [{ compartmentIds: [] }, /compartmentIds is empty/],
  ] as const)("refuses %j", (options, words) => {
    const out = ratedCrossings(make(A), options as RatedCrossingOptions);
    expect("refused" in out ? out.refused : "").toMatch(words);
  });
});

describe("crossings round a compartment", () => {
  const box = (north: string | null): ModelState => make(
    A, wall("b", [6000, 0], [6000, 4000]), ...(north ? [wall("c", [6000, 4000], [0, 4000], north)] : []), wall("d", [0, 4000], [0, 0]), wall("far", [0, 9000], [6000, 9000]),
    run("p", 1000, { points: [{ x: 1000, y: -1000 }, { x: 1000, y: 10000 }] }),
    { type: "place_space_in_walls", spaceId: "room", levelId: "L1", number: "1", name: "Store", seed: { x: 3000, y: 2000 } },
    { type: "create_zone", zoneId: "z", name: "Area A", purpose: "fire_area", spaceIds: ["room"] },
  );

  it("reads the walls round it, names what each bounds, and leaves the far wall out", () => {
    const r = read(box("w2h"), { compartmentIds: ["z"] });
    expect(r.hosts.map((h) => [h.id, h.bounds])).toEqual([["a", [{ id: "z", name: "Area A" }]], ["c", [{ id: "z", name: "Area A" }]]]);
    expect(r.ratedCount).toBe(4);
  });

  it("says which boundary wall has no rating, instead of leaving the pipe through it out quietly", () => {
    const r = read(box("plain"), { compartmentIds: ["z"] });
    expect(r.hosts.map((h) => h.id)).toEqual(["a"]);
    expect(r.notRead).toEqual(expect.arrayContaining([{ id: "c", reason: expect.stringMatching(/bounds Area A and has no fire rating/) }]));
  });

  it("refuses a zone that isn't there", () => {
    expect(ratedCrossings(box("w2h"), { compartmentIds: ["nope"] })).toHaveProperty("refused");
  });
});
