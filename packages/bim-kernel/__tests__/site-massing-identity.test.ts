/** @jest-environment node */
import { ingestSiteMassingGeoJson, mergeSiteMassing, prepareSiteMassingImport } from "../src/site-context-ingestion";

const origin = { latitudeDeg: 40, longitudeDeg: -74 };
const ring = (x: number) => [[x, 40], [x + 0.0001, 40], [x, 40.0001], [x, 40]];
const feature = (id: string | number | undefined, x = -74) => ({
  type: "Feature",
  id,
  geometry: { type: "Polygon", coordinates: [ring(x)] },
});
const one = (id: string | number | undefined, x?: number) => ingestSiteMassingGeoJson(feature(id, x), origin)[0]!;

const multi = (id: string | number, parts: number) => ({
  type: "Feature",
  id,
  geometry: { type: "MultiPolygon", coordinates: Array.from({ length: parts }, (_, i) => [ring(-74 + i * 0.002)]) },
});

describe("site massing identity", () => {
  it("updates existing slots, appends new footprints in source order and leaves duplicates visible for validation", () => {
    const a = one("annex");
    const b = one("hall");
    const c = one("studio");
    const d = one("garage");
    const updated = { ...a, heightMm: 12_000 };
    expect(mergeSiteMassing([a, b], [a])).toEqual([a, b]);
    expect(mergeSiteMassing([a, b], [d, updated, c])).toEqual([updated, b, d, c]);
    expect(mergeSiteMassing([a, b], [a, updated])).toEqual([a, b, updated]);
  });

  it("keeps independent anonymous imports and identifies the same WGS84 ring across reordering and reprojection", () => {
    const a = one(undefined);
    const b = one(undefined, -73.998);
    expect(mergeSiteMassing([a], [b])).toEqual([a, b]);
    const reimport = ingestSiteMassingGeoJson([feature(undefined, -73.998), feature(undefined)], {
      ...origin, trueNorthDeg: 30, basePointMm: { x: 12_000, y: 300 },
    });
    expect(reimport.map((m) => m.id)).toEqual([a.id, b.id]);
    expect(mergeSiteMassing([a, b], reimport)).toEqual(reimport);
    const [p, q, r] = ring(-74);
    const reversed = ingestSiteMassingGeoJson({ type: "Polygon", coordinates: [[q, p, r, q]] }, origin);
    expect(reversed[0]!.id).toBe(a.id);
    expect(a.id).not.toBe("ctx-mass-1");
  });

  it("separates lossy string aliases, numeric ids, anonymous ids and provider lookalikes", () => {
    const ids = ["building/a", "building:a", "building-a", 1, "1", undefined, "way/42", "way-42", "a".repeat(150)];
    const items = ids.map((id) => one(id));
    expect(new Set(items.map((m) => m.id)).size).toBe(items.length);
    expect(items.every((m) => m.id.length <= 120)).toBe(true);
    const legacy = { ...one("old"), id: "ctx-mass-1" };
    expect(mergeSiteMassing([legacy], items)).toEqual([legacy, ...items]);
    const moved = one("building/a", -73.999);
    expect(mergeSiteMassing(items, [moved])).toEqual([moved, ...items.slice(1)]);
  });

  it.each(["campus", "way/42", "building/a", 12, "x".repeat(150)])("refuses single/multipart ambiguity for %s", (id) => {
    const single = prepareSiteMassingImport(feature(id), origin);
    const pair = prepareSiteMassingImport(multi(id, 2), origin);
    const three = prepareSiteMassingImport(multi(id, 3), origin);
    expect(() => mergeSiteMassing(three.massing, pair.massing, pair.sources)).toThrow(/unmatched footprint/);
    expect(() => mergeSiteMassing(pair.massing, single.massing, single.sources)).toThrow(/unmatched footprint/);
    expect(() => mergeSiteMassing(single.massing, pair.massing, pair.sources)).toThrow(/unmatched footprint/);
    expect(mergeSiteMassing(pair.massing, pair.massing, pair.sources)).toEqual(pair.massing);
  });

  it("refuses conflicting geometry counts for the same source before the first merge", () => {
    const input = prepareSiteMassingImport([feature("campus"), multi("campus", 2)], origin);
    expect(() => mergeSiteMassing([], input.massing, input.sources)).toThrow(/conflicting part counts/);
  });

  it("keeps long single ids stable and detects even a sparse saved multipart suffix", () => {
    const id = "x".repeat(150);
    const single = prepareSiteMassingImport(feature(id), origin);
    expect(single.massing[0]!.id).toBe("ctx-mass-long:d88adf42ba18a9886ed87ce1712f0275883b3e2e5ea7ff873b430bb61617dfac");
    const partial = prepareSiteMassingImport(multi(id, 3), origin, { excludeRadiusMm: 250_000 });
    expect(partial.massing.map((m) => m.id)).toEqual([`${single.massing[0]!.id}-3`]);
    expect(() => mergeSiteMassing(partial.massing, single.massing, single.sources)).toThrow(/unmatched footprint/);
  });

  it("distinguishes a removed part from radius filtering or truncation", () => {
    const input = multi("campus", 3);
    const saved = ingestSiteMassingGeoJson(input, origin);
    const smaller = prepareSiteMassingImport(multi("campus", 2), origin);
    expect(() => mergeSiteMassing(saved, smaller.massing, smaller.sources)).toThrow(/campus-3/);
    for (const options of [{ maxFootprints: 1 }, { excludeRadiusMm: 20_000 }]) {
      const subset = prepareSiteMassingImport(input, origin, options);
      expect(subset.massing.length).toBeLessThan(3);
      expect(mergeSiteMassing(saved, subset.massing, subset.sources)).toEqual(saved);
    }
  });

  it("never groups anonymous rings, legacy numbers or provider lookalikes by suffix", () => {
    const existing = [one(undefined), { ...one("old"), id: "ctx-mass-1" }, one("way/42"), one("campus-1")];
    const addition = prepareSiteMassingImport([feature("campus"), feature("way"), feature(1)], origin);
    expect(mergeSiteMassing(existing, addition.massing, addition.sources)).toEqual([...existing, ...addition.massing]);
  });

  it("retains established OSM and multipart ids without aliasing single-feature suffixes", () => {
    expect(one("way/42").id).toBe("ctx-mass-way-42");
    expect(one("relation/42").id).toBe("ctx-mass-relation-42");
    expect(one("annex").id).toBe("ctx-mass-annex");
    const campus = ingestSiteMassingGeoJson({
      type: "Feature",
      id: "campus",
      geometry: { type: "MultiPolygon", coordinates: [[ring(-74)], [ring(-73.998)]] },
    }, origin);
    expect(campus.map((m) => m.id)).toEqual(["ctx-mass-campus-1", "ctx-mass-campus-2"]);
    expect(mergeSiteMassing(campus, [one("campus-1")])).toHaveLength(3);
  });
});
