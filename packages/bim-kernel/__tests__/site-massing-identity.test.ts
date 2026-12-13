/** @jest-environment node */
import { ingestSiteMassingGeoJson, mergeSiteMassing } from "../src/site-context-ingestion";

const origin = { latitudeDeg: 40, longitudeDeg: -74 };
const ring = (x: number) => [[x, 40], [x + 0.0001, 40], [x, 40.0001], [x, 40]];
const feature = (id: string | number | undefined, x = -74) => ({
  type: "Feature",
  id,
  geometry: { type: "Polygon", coordinates: [ring(x)] },
});
const one = (id: string | number | undefined, x?: number) => ingestSiteMassingGeoJson(feature(id, x), origin)[0]!;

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
