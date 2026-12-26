// SPDX-License-Identifier: Apache-2.0
/**
 * Concealed spaces the model doesn't draw, by IRC 2021 R302.11
 * (structural.fireBlocking with spaces): a soffit, a stair's stringers, a
 * chimney, a chase, and the line between two dwelling units.
 *
 * 1. The IRC Code of Record. A model with none gets a SAMPLE IRC 2021 record.
 * 2. A 24 ft x 16 ft two-family house: two framed walls, a framed floor with a
 *    28 in. opening and another 24 in. one, a stair and a framed roof.
 * 3. The spaces stated, with no decision yet: what the set asks.
 * 4. Decisions: blocks behind the soffit, material over the chase, a note at
 *    each cornice. The stringer blocks join the cut list. The chimney takes
 *    sheet steel, never lumber.
 * 5. The chimney drawn 26 in. square, not 24: the framing is then 1 in. away
 *    where R1003.18 asks for 2. It is reported, and nothing is moved.
 *
 * Fireblocking, draftstopping, a chimney's noncombustible closure and a rated
 * shaft are four different things here. No fire rating is stated or worked out.
 *
 * Run it: `npm run example -- residential-concealed-spaces`.
 */
import { building, defineScript, structural, units, type FireBlockingSpec } from "@permitzip/bim-script";

const { ft, in: inch } = units;
const SAMPLE = "SAMPLE: stated by the engineer for this example";
const [X0, Y0] = [1560, -420];
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });
const box = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
/** A square of this many inches about a point. */
const square = (x: number, y: number, sideIn: number) => box(x - sideIn / 24, y - sideIn / 24, x + sideIn / 24, y + sideIn / 24);

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening", "slab", "ceiling", "architecture.roof", "architecture.stair", "component", "part", "determination"] },
  parameters: {},
  notes: { publicNote: "Close the concealed spaces a small wood house's model doesn't draw, by IRC 2021 R302.11: a soffit, stair stringers, a chimney, a chase and two cornices, on SAMPLE statements." },
  run(ctx) {
    const isIrc = (d: unknown) => typeof d === "object" && d !== null && "determination" in d && (d.determination as { readonly key?: unknown }).key === "code_of_record.structural.irc";
    if (!ctx.model.ofKind("determination").some(isIrc)) {
      ctx.edit({
        type: "record_determination", determinationId: "det-code-structural-irc-sample", subject: { kind: "model" }, key: "code_of_record.structural.irc",
        title: "Structural Code of Record: IRC 2021 (SAMPLE)", value: "IRC 2021",
        inputs: [{ key: "instrument", value: "IRC" }, { key: "edition", value: "2021" }, { key: "source_reference", value: "SAMPLE record for the concealed space example; replace with the project's adoption record" }],
        reasoning: "SAMPLE record so the example runs on a model with no IRC Code of Record. Not an adoption finding.",
        decidedBy: "Example script", decidedAt: "2026-12-26T00:00:00Z", edition: "2021", confidence: "low",
      });
    }
    const l1 = building.level(ctx, { name: "CS Level 1", elevation: ft(0) });
    const l2 = building.level(ctx, { name: "CS Level 2", elevation: ft(9) });
    const wall = (y: number) => building.wall(ctx, { level: l1, from: at(0, y), to: at(24, y), thickness: inch(5.5), height: inch(98) });
    const [south, north] = [wall(0), wall(16)];
    const deck = building.floor(ctx, { level: l2, thickness: inch(0.75), points: box(0, 0, 24, 16), holes: [square(16, 8, 28), square(20.5, 8, 24)] });
    const floor = structural.frameFloor(ctx, { floor: deck, joistSize: "2x10", spacing: inch(16), direction: 90, supports: [south, north], headerPlies: 2, trimmerPlies: 2 });
    const studs = { studSize: "2x6", studSpacing: inch(16), topPlates: 2, bearing: "bearing", headerSize: "2-2x10", jacksPerSide: 1 } as const;
    const walls = [south, north].map((w) => structural.frameWall(ctx, { wall: w, ...studs }));
    const stair = building.stair(ctx, { level: l1, from: at(2, 11), to: at(12, 11), width: ft(3) });
    const top = building.roof(ctx, { level: l2, points: [at(0, -1), at(24, -1), at(24, 17), at(0, 17)], form: "gable", slopeDirectionDeg: 90, slopeRise: 0.5, thickness: inch(1), baseOffset: inch(12) });
    const roof = structural.frameRoof(ctx, { roof: top, rafterSize: "2x8", spacing: inch(16), supports: [south, north], ridge: { kind: "beam", size: "3-2x12", posts: [inch(2.75), inch(285)], postSize: "6x6", postBase: ft(9) } });

    const spaces = (chimneyIn: number): NonNullable<FireBlockingSpec["spaces"]> => [
      { kind: "soffit", id: "K1", level: l1, what: "soffit", outline: box(2, 0.23, 10, 2.23), underside: ft(7), source: SAMPLE },
      { kind: "stringers", stair, count: 3, size: "2x12", underside: "closed", source: SAMPLE },
      { kind: "under_stair", stair, space: "accessed", board: { gypsumIn: 0.5, covers: ["walls", "underside", "soffits"] }, source: SAMPLE },
      {
        kind: "chimney", id: "CH1", level: l1, build: "masonry", stands: "interior", outline: square(16, 8, chimneyIn), top: ft(9.1), source: SAMPLE,
        closure: { material: "26 gauge sheet steel", noncombustible: true, fastened: true, support: "metal_strips", source: SAMPLE },
      },
      { kind: "chase", id: "V1", level: l1, outline: square(20.5, 8, 24), top: ft(9.1), source: SAMPLE },
      { kind: "unit_separation", from: at(12, -3), to: at(12, 19), source: SAMPLE },
    ];
    const base = { framing: [...walls, floor, roof], dwelling: { kind: "two_family", source: SAMPLE }, material: { kind: "lumber_2x", source: SAMPLE }, amendments: { text: "none", source: SAMPLE } } as const;
    const id = structural.fireBlocking(ctx, { ...base, spaces: spaces(24) });
    const asked = structural.fireBlockingOf(ctx, id);
    const openPlaces = asked.places.filter((p) => p.status === "input");
    ctx.report("3. What the set asks", openPlaces.map((p) => ({ at: p.at, section: p.section, closedBy: p.closure, text: p.text })));

    const decisions = openPlaces.map((p) => p.kind === "cornice"
      ? { at: p.at, do: "noted" as const, note: "2x blocking in the cornice on the units' line", source: SAMPLE }
      : { at: p.at, do: "block" as const, source: SAMPLE });
    const state = (chimneyIn: number) => { structural.fireBlocking(ctx, { ...base, spaces: spaces(chimneyIn), decisions, id }); return structural.fireBlockingOf(ctx, id); };
    const inches = (m: { readonly value: number }) => `${Math.round((m.value / 0.0254) * 100) / 100} in`;
    const done = state(24);
    ctx.report("4. Decided", {
      complete: done.complete, places: done.places.map((p) => `${p.section} ${p.closure} ${p.status}: ${p.text}`),
      cutList: done.cutList.map((c) => `${c.count} ${c.size} at ${inches(c.length)}`),
      chimney: done.chimneyRings.map((c) => ({ squareInches: Math.round(c.area.value / 0.0254 ** 2), material: c.material })),
    });
    ctx.report("5. A 26 in. chimney in the same opening", state(26).findings.filter((f) => f.severity !== "info").map((f) => f.message));
    state(24);
    ctx.label("Concealed spaces by IRC 2021 R302.11. SAMPLE statements, not for construction.");
  },
});
