/**
 * @jest-environment node
 *
 * One polygon from a GeoJSON or WKT file in the site's projected grid, placed
 * through the saved site frame: the inverse of the IfcMapConversion an IFC
 * export writes. The file text is untrusted, so every malformed or
 * out-of-scope file is refused with a plain reason.
 */
import { DEFAULT_SITE, epsgCodeOf, gridToModel, outlineCornerGap, readSiteGridPolygon, siteMapConversion, SITE_GRID_POLYGON_MAX_BYTES, SITE_GRID_POLYGON_MAX_VERTICES, type SiteFrame, type Vec2 } from "../src";

/** US survey feet in millimetres. */
const FTUS = 1_200_000 / 3937;
const BASE_E = 1_500_000;
const BASE_N = 2_000_000;

function siteModel(over: Partial<SiteFrame> = {}, crs: Partial<NonNullable<SiteFrame["crs"]>> = {}) {
  const site = {
    ...DEFAULT_SITE,
    id: "site",
    kind: "site" as const,
    basePointShared: { eastWest: BASE_E * FTUS, northSouth: BASE_N * FTUS, elevation: 0 },
    trueNorthDeg: 30,
    crs: { crsCode: "EPSG:2283", linearUnit: "ftUS" as const, gridScaleFactor: 0.99995, ...crs },
    ...over,
  };
  return { elements: { site } as Record<string, { readonly kind: string }> };
}

/** Model points to grid positions in ftUS, the way an IFC export's IfcMapConversion places them. */
function toGridFt(site: SiteFrame, p: Vec2): readonly [number, number] {
  const m = siteMapConversion(site);
  const e = m.eastings + m.scale * (m.xAxisAbscissa * p.x - m.xAxisOrdinate * p.y) / 1000;
  const n = m.northings + m.scale * (m.xAxisOrdinate * p.x + m.xAxisAbscissa * p.y) / 1000;
  return [(e * 1000) / FTUS, (n * 1000) / FTUS];
}

const PARCEL: readonly Vec2[] = [{ x: 0, y: 0 }, { x: 30_000, y: 0 }, { x: 30_000, y: 18_000 }, { x: 0, y: 18_000 }];
const wkt = (ring: readonly (readonly [number, number])[]) => `POLYGON ((${[...ring, ring[0]!].map(([e, n]) => `${e} ${n}`).join(", ")}))`;
const geojson = (ring: readonly (readonly [number, number])[], crs: string | null = "urn:ogc:def:crs:EPSG::2283") => JSON.stringify({
  type: "FeatureCollection",
  ...(crs ? { crs: { type: "name", properties: { name: crs } } } : {}),
  features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[...ring, ring[0]!]] } }],
});

describe("readSiteGridPolygon", () => {
  const model = siteModel();
  const site = model.elements.site as unknown as SiteFrame;
  const ring = PARCEL.map((p) => toGridFt(site, p));

  it("undoes the export's map conversion: grid positions land back on the model corners", () => {
    for (const p of PARCEL) {
      const [e, n] = toGridFt(site, p);
      const back = gridToModel(site, { easting: e * FTUS, northing: n * FTUS });
      expect(back.x).toBeCloseTo(p.x, 3);
      expect(back.y).toBeCloseTo(p.y, 3);
    }
  });

  it("reads the same parcel from WKT and GeoJSON, measures it on the ground and leaves the model alone", () => {
    const before = JSON.stringify(model);
    const fromWkt = readSiteGridPolygon(model, wkt(ring), { fileName: "parcel.wkt", crsCode: "EPSG:2283" });
    const fromJson = readSiteGridPolygon(model, geojson(ring), { fileName: "parcel.geojson", crsCode: "http://www.opengis.net/def/crs/EPSG/0/2283" });
    expect(JSON.stringify(model)).toBe(before);
    expect(fromWkt).toMatchObject({ format: "wkt", crsCode: "EPSG:2283", linearUnit: "ftUS", gridScaleFactor: 0.99995, vertices: 4, areaM2: 540, perimeterM: 96 });
    expect(fromJson.format).toBe("geojson");
    expect(fromJson.model).toEqual(fromWkt.model);
    fromWkt.model.forEach((p, i) => {
      expect(p.x).toBeCloseTo(PARCEL[i]!.x, 2);
      expect(p.y).toBeCloseTo(PARCEL[i]!.y, 2);
    });
    // Grid positions are the file's, in mm: the scale factor is undone only for the model points.
    expect(fromWkt.grid[0]!.easting).toBeCloseTo(ring[0]![0] * FTUS, 2);
  });

  it("measures the gap to a parcel already drawn against the tolerance", () => {
    const zone = (dx: number) => ({ kind: "zone", bounds: { kind: "outline", levelId: "L1", outline: PARCEL.map((p) => ({ x: p.x + dx, y: p.y })) } });
    const withZones = { elements: { ...model.elements, close: zone(4), off: zone(60) } };
    expect(readSiteGridPolygon(withZones, wkt(ring), { fileName: "p.wkt", crsCode: "EPSG:2283", compareZoneId: "close" }).comparison)
      .toEqual({ zoneId: "close", toleranceMm: 10, maxGapMm: 4, class: "within_tolerance" });
    expect(readSiteGridPolygon(withZones, wkt(ring), { fileName: "p.wkt", crsCode: "EPSG:2283", compareZoneId: "off", toleranceMm: 100 }).comparison)
      .toMatchObject({ maxGapMm: 60, class: "within_tolerance" });
    expect(readSiteGridPolygon(withZones, wkt(ring), { fileName: "p.wkt", crsCode: "EPSG:2283", compareZoneId: "off" }).comparison)
      .toMatchObject({ class: "outside_tolerance" });
    expect(() => readSiteGridPolygon(withZones, wkt(ring), { fileName: "p.wkt", crsCode: "EPSG:2283", compareZoneId: "nope" })).toThrow(/isn't an outlined zone/);
    expect(() => readSiteGridPolygon(withZones, wkt(ring), { fileName: "p.wkt", crsCode: "EPSG:2283", compareZoneId: "close", toleranceMm: 0 })).toThrow(/positive tolerance/);
    expect(outlineCornerGap(PARCEL, PARCEL)).toBe(0);
  });

  it("reads the CRS names a file may carry, and nothing else", () => {
    expect(["EPSG:2283", "epsg:2283", "urn:ogc:def:crs:EPSG::2283", "urn:ogc:def:crs:EPSG:9.9:2283", "http://www.opengis.net/def/crs/EPSG/0/2283"].map(epsgCodeOf))
      .toEqual(Array(5).fill("EPSG:2283"));
    expect(["2283", "ESRI:102719", "urn:ogc:def:crs:OGC:1.3:CRS84", "EPSG:22", 2283, null].map(epsgCodeOf)).toEqual(Array(6).fill(null));
  });

  it("refuses another CRS, an unset site and a GeoJSON that names none", () => {
    const read = (text: string, crsCode = "EPSG:2283", fileName = "p.geojson", m = model) => () => readSiteGridPolygon(m, text, { fileName, crsCode });
    expect(read(geojson(ring), "EPSG:2284")).toThrow(/CRS is EPSG:2283, not EPSG:2284. This read doesn't reproject/);
    expect(read(geojson(ring, "EPSG:2284"))).toThrow(/names EPSG:2284, not EPSG:2283/);
    expect(read(geojson(ring, null))).toThrow(/WGS84 longitude and latitude/);
    expect(read(JSON.stringify({ type: "Polygon", crs: { type: "link", properties: {} }, coordinates: [[...ring, ring[0]]] }))).toThrow(/doesn't name an EPSG code/);
    expect(read(wkt(ring), "the site one", "p.wkt")).toThrow(/as an EPSG code/);
    expect(read(wkt(ring), "EPSG:2283", "p.wkt", { elements: {} })).toThrow(/CRS is not set/);
    expect(read(wkt(ring), "EPSG:2283", "p.wkt", siteModel({}, { linearUnit: undefined }))).toThrow(/linear unit/);
    expect(read(wkt(ring), "EPSG:2283", "p.wkt", siteModel({}, { gridScaleFactor: 0 }))).toThrow(/positive grid scale/);
  });

  it("refuses files it can't read safely: wrong type, several features, holes, open, crossing or repeated rings, odd numbers, size", () => {
    const read = (text: string, fileName = "p.geojson") => () => readSiteGridPolygon(model, text, { fileName, crsCode: "EPSG:2283" });
    const crs = { type: "name", properties: { name: "EPSG:2283" } };
    const closed = [...ring, ring[0]!];
    expect(read(wkt(ring), "parcel.kml")).toThrow(/\.geojson, \.json or \.wkt/);
    expect(read("{not json")).toThrow(/valid JSON/);
    expect(read("[1,2]")).toThrow(/one GeoJSON object/);
    expect(read(JSON.stringify({ type: "FeatureCollection", crs, features: [{ geometry: { type: "Polygon", coordinates: [closed] } }, { geometry: { type: "Polygon", coordinates: [closed] } }] }))).toThrow(/holds 2 features/);
    expect(read(JSON.stringify({ type: "FeatureCollection", crs, features: [null] }))).toThrow(/one Polygon/);
    expect(read(JSON.stringify({ type: "MultiPolygon", crs, coordinates: [[closed]] }))).toThrow(/Give one Polygon/);
    expect(read(JSON.stringify({ type: "Polygon", crs, coordinates: [closed, closed] }))).toThrow(/no holes/);
    expect(read(JSON.stringify({ type: "Polygon", crs, coordinates: [closed.map(([e, n]) => [e, n, 0])] }))).toThrow(/two finite numbers/);
    expect(read(JSON.stringify({ type: "Polygon", crs, coordinates: [ring] }))).toThrow(/isn't closed/);
    expect(read(JSON.stringify({ type: "Polygon", crs, coordinates: [[ring[0], ring[1], ring[0]]] }))).toThrow(/at least 3 corners/);
    expect(read(wkt([ring[0]!, ring[2]!, ring[1]!, ring[3]!]), "p.wkt")).toThrow(/crosses itself/);
    expect(read(wkt([ring[0]!, ring[1]!, ring[1]!, ring[2]!, ring[3]!]), "p.wkt")).toThrow(/repeats a corner/);
    expect(read(wkt([ring[0]!, ring[1]!, ring[0]!.map((v) => v + 1e-9) as unknown as readonly [number, number]]), "p.wkt")).toThrow(/no area|repeats a corner/);
    expect(read("POLYGON ((0x1 2, 3 2, 3 4, 0x1 2))", "p.wkt")).toThrow(/two decimal numbers/);
    expect(read("POLYGON ((1 2 3, 3 2 3, 3 4 3, 1 2 3))", "p.wkt")).toThrow(/two decimal numbers/);
    expect(read("POLYGON ((1e999 2, 3 2, 3 4, 1e999 2))", "p.wkt")).toThrow(/finite/);
    expect(read("POLYGON ((0 0, 1 0, 1 1, 0 0), (0 0, 1 0, 1 1, 0 0))", "p.wkt")).toThrow(/one WKT POLYGON/);
    expect(read("MULTIPOLYGON (((0 0, 1 0, 1 1, 0 0)))", "p.wkt")).toThrow(/one WKT POLYGON/);
    const many = Array.from({ length: SITE_GRID_POLYGON_MAX_VERTICES + 1 }, (_, i) => [BASE_E + Math.cos(i / 200) * 100, BASE_N + Math.sin(i / 200) * 100] as const);
    expect(read(wkt(many), "p.wkt")).toThrow(/more than 1000 corners/);
    expect(read(geojson(many))).toThrow(/more than 1000 corners/);
    expect(read(" ".repeat(SITE_GRID_POLYGON_MAX_BYTES) + wkt(ring), "p.wkt")).toThrow(/larger than 1 MiB/);
    expect(read("é".repeat(SITE_GRID_POLYGON_MAX_BYTES / 2 + 1), "p.wkt")).toThrow(/larger than 1 MiB/);
  });
});
