// SPDX-License-Identifier: Apache-2.0
import { siteMapConversion, siteOf, SITE_ID, type SiteFrame, type SiteLinearUnit } from "./site";
import { selfIntersects } from "./spaces/space-geometry";
import type { Vec2 } from "./types";

/**
 * One polygon from a GeoJSON or WKT file in the site's projected grid, placed
 * in the model through the saved site frame. It is the inverse of the
 * `IfcMapConversion` an IFC export writes (`siteMapConversion`): the file's
 * eastings and northings, less the grid position of the internal origin,
 * divided by the grid scale factor, turned back by true north.
 *
 * The text is untrusted: the reader is strict and bounded. It reads one
 * polygon with one ring and no holes, in the CRS the saved site uses. It
 * never reprojects and never looks anything up. Nothing is written to the
 * model: the caller decides whether to keep the outline, as a normal edit.
 */

export const SITE_GRID_POLYGON_MAX_BYTES = 1024 * 1024;
export const SITE_GRID_POLYGON_MAX_VERTICES = 1000;

/** A file the reader turns away, with the reason in plain words. */
export class SiteGridPolygonRefusal extends Error {
  override readonly name = "SiteGridPolygonRefusal";
}

/** Millimetres per one of the site CRS's linear units. */
const MM_PER_UNIT: Readonly<Record<SiteLinearUnit, number>> = { m: 1000, ft: 304.8, ftUS: 1_200_000 / 3937 };

export interface SiteGridPolygonOptions {
  /** The file's name. Its ending says the format: `.geojson`, `.json` or `.wkt`. */
  readonly fileName: string;
  /** The file's projected CRS as an EPSG code (`EPSG:2283`, its URN or OGC URI). It must be the saved site's CRS. */
  readonly crsCode: string;
  /** An outlined zone to measure the polygon against. */
  readonly compareZoneId?: string;
  /** How far apart the outlines may be and still agree, mm. Default 10. */
  readonly toleranceMm?: number;
}

export interface SiteGridPolygon {
  readonly format: "geojson" | "wkt";
  readonly crsCode: string;
  readonly linearUnit: SiteLinearUnit;
  readonly gridScaleFactor: number;
  /** Corners, closing corner dropped, in the file's order. */
  readonly vertices: number;
  /** Ground area and perimeter in the model (grid distances divided by the scale factor). */
  readonly areaM2: number;
  readonly perimeterM: number;
  /** The file's grid positions, mm (eastings and northings in the site CRS, before the scale factor is undone). */
  readonly grid: readonly { readonly easting: number; readonly northing: number }[];
  /** The same corners in model plan coordinates, mm. */
  readonly model: readonly Vec2[];
  readonly comparison?: {
    readonly zoneId: string;
    readonly toleranceMm: number;
    /** The farthest a corner of either outline lies from the other outline, mm. */
    readonly maxGapMm: number;
    readonly class: "within_tolerance" | "outside_tolerance";
  };
}

type Ring = readonly (readonly [number, number])[];

function refuse(message: string): never {
  throw new SiteGridPolygonRefusal(message);
}

/** `EPSG:2283`, `urn:ogc:def:crs:EPSG::2283` or `http://www.opengis.net/def/crs/EPSG/0/2283`, as `EPSG:2283`. Null for anything else. */
export function epsgCodeOf(name: unknown): string | null {
  if (typeof name !== "string" || name.length > 200) return null;
  const code = /^(?:EPSG:|urn:ogc:def:crs:EPSG:[\d.]*:|https?:\/\/www\.opengis\.net\/def\/crs\/EPSG\/[\d.]+\/)(\d{4,6})$/i.exec(name.trim())?.[1];
  return code ? `EPSG:${code}` : null;
}

/** The model plan point at a grid position (mm in the site CRS): the inverse of `siteMapConversion`. */
export function gridToModel(site: SiteFrame, grid: { readonly easting: number; readonly northing: number }): Vec2 {
  const map = siteMapConversion(site);
  const dx = (grid.easting - map.eastings * 1000) / map.scale;
  const dy = (grid.northing - map.northings * 1000) / map.scale;
  return { x: map.xAxisAbscissa * dx + map.xAxisOrdinate * dy, y: -map.xAxisOrdinate * dx + map.xAxisAbscissa * dy };
}

const isPosition = (value: unknown): value is readonly [number, number] =>
  Array.isArray(value) && value.length === 2 && typeof value[0] === "number" && typeof value[1] === "number" && Number.isFinite(value[0]) && Number.isFinite(value[1]);

function geojsonRing(text: string): { readonly ring: Ring; readonly crs: string | null } {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return refuse("The file isn't valid JSON.");
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return refuse("The file must be one GeoJSON object.");
  const root = doc as { readonly type?: unknown; readonly crs?: unknown; readonly features?: unknown };
  let crs: string | null = null;
  if (root.crs !== undefined) {
    const named = root.crs as { readonly type?: unknown; readonly properties?: { readonly name?: unknown } } | null;
    crs = named?.type === "name" ? epsgCodeOf(named.properties?.name) : null;
    if (crs === null) refuse("The file's crs member doesn't name an EPSG code.");
  }
  const geometries: unknown[] =
    root.type === "FeatureCollection" ? (Array.isArray(root.features) ? root.features : refuse("The FeatureCollection has no features list."))
      .map((f) => (f !== null && typeof f === "object" ? (f as { readonly geometry?: unknown }).geometry : undefined))
      : root.type === "Feature" ? [(root as { readonly geometry?: unknown }).geometry]
        : root.type === "Polygon" ? [root]
          : refuse("Give one Polygon, one Feature or a FeatureCollection with one feature.");
  if (geometries.length !== 1) refuse(`The file holds ${geometries.length} features. This reads one parcel.`);
  const geometry = geometries[0] as { readonly type?: unknown; readonly coordinates?: unknown } | null | undefined;
  if (!geometry || geometry.type !== "Polygon") return refuse("The parcel must be one Polygon (not a MultiPolygon, line or point).");
  const rings = geometry.coordinates;
  if (!Array.isArray(rings) || rings.length === 0) refuse("The Polygon has no ring.");
  if ((rings as unknown[]).length !== 1) refuse("The parcel must be one outer ring with no holes.");
  const ring = (rings as unknown[])[0];
  if (!Array.isArray(ring)) return refuse("The ring must be a list of positions.");
  if (ring.length > SITE_GRID_POLYGON_MAX_VERTICES + 1) refuse(`The ring has more than ${SITE_GRID_POLYGON_MAX_VERTICES} corners.`);
  if (!ring.every(isPosition)) refuse("Every position must be two finite numbers: easting and northing.");
  return { ring: (ring as (readonly [number, number])[]).map((p) => [p[0], p[1]] as const), crs };
}

const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function wktRing(text: string): Ring {
  const body = /^\s*POLYGON\s*\(\s*\(([^()]*)\)\s*\)\s*$/i.exec(text)?.[1];
  if (body === undefined) return refuse("Give one WKT POLYGON with one ring and no holes.");
  const pairs = body.split(",");
  if (pairs.length > SITE_GRID_POLYGON_MAX_VERTICES + 1) refuse(`The ring has more than ${SITE_GRID_POLYGON_MAX_VERTICES} corners.`);
  return pairs.map((pair) => {
    const values = pair.trim().split(/\s+/);
    if (values.length !== 2 || !values.every((v) => DECIMAL.test(v))) refuse("Every position must be two decimal numbers: easting and northing.");
    const e = Number(values[0]);
    const n = Number(values[1]);
    if (!Number.isFinite(e) || !Number.isFinite(n)) refuse("Every position must be two finite numbers.");
    return [e, n] as const;
  });
}

function segmentGap(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The farthest a corner of either closed outline lies from the other outline, mm. */
export function outlineCornerGap(a: readonly Vec2[], b: readonly Vec2[]): number {
  const far = (from: readonly Vec2[], to: readonly Vec2[]) => {
    let worst = 0;
    for (const p of from) {
      let best = Infinity;
      to.forEach((q, i) => {
        best = Math.min(best, segmentGap(p, q, to[(i + 1) % to.length] ?? q));
      });
      worst = Math.max(worst, best);
    }
    return worst;
  };
  return Math.max(far(a, b), far(b, a));
}

const round = (n: number, places = 3): number => Math.round(n * 10 ** places) / 10 ** places;

/**
 * Read one polygon from a GeoJSON or WKT file in the saved site's projected
 * CRS and place it in the model. Throws `SiteGridPolygonRefusal` with a plain
 * reason for a file it won't read. Reads only: the model is not changed.
 */
export function readSiteGridPolygon(
  model: { readonly elements: Readonly<Record<string, { readonly kind: string }>> },
  text: string,
  options: SiteGridPolygonOptions,
): SiteGridPolygon {
  if (typeof text !== "string") refuse("Give the file's text.");
  // UTF-16 code units bound the UTF-8 size from below; check the bytes too.
  if (text.length > SITE_GRID_POLYGON_MAX_BYTES || new TextEncoder().encode(text).length > SITE_GRID_POLYGON_MAX_BYTES) {
    refuse("The file is larger than 1 MiB.");
  }
  const fileName = typeof options.fileName === "string" ? options.fileName : "";
  const format = /\.wkt$/i.test(fileName) ? "wkt" : /\.(?:geo)?json$/i.test(fileName) ? "geojson" : refuse("Give a .geojson, .json or .wkt file.");
  const declared = epsgCodeOf(options.crsCode) ?? refuse("Name the file's CRS as an EPSG code, for example EPSG:2283.");

  const site = siteOf(model);
  const crs = site.crs;
  const siteCode = model.elements[SITE_ID]?.kind === "site" ? epsgCodeOf(crs?.crsCode) : null;
  if (siteCode !== declared) {
    refuse(`The saved site's CRS is ${crs?.crsCode ?? "not set"}, not ${declared}. This read doesn't reproject: set the site's CRS, or export the file in the site's CRS.`);
  }
  const linearUnit = crs?.linearUnit;
  const perUnit = linearUnit !== undefined ? MM_PER_UNIT[linearUnit] : undefined;
  if (linearUnit === undefined || perUnit === undefined) return refuse("Set the site CRS's linear unit before reading coordinates in it.");
  const map = siteMapConversion(site);
  if (!Object.values(map).every(Number.isFinite) || !(map.scale > 0)) refuse("The saved site frame needs a finite base point, true north and a positive grid scale.");

  let ring: Ring;
  if (format === "geojson") {
    const read = geojsonRing(text);
    // RFC 7946: GeoJSON without a crs member is WGS84 longitude and latitude. Never take it as a projected grid.
    if (read.crs === null) refuse("The GeoJSON names no CRS, which means WGS84 longitude and latitude. Export it with a crs member naming the site's projected CRS.");
    if (read.crs !== declared) refuse(`The GeoJSON names ${read.crs}, not ${declared}.`);
    ring = read.ring;
  } else {
    ring = wktRing(text);
  }
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (!first || !last || first[0] !== last[0] || first[1] !== last[1]) refuse("The ring isn't closed: its last position must repeat the first.");
  const open = ring.slice(0, -1);
  if (open.length < 3) refuse("The ring needs at least 3 corners.");

  const grid = open.map(([e, n]) => ({ easting: e * perUnit, northing: n * perUnit }));
  const points = grid.map((g) => {
    const p = gridToModel(site, g);
    return { x: round(p.x), y: round(p.y) };
  });
  if (points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) refuse("A corner falls outside the usable coordinate range.");
  if (new Set(points.map(({ x, y }) => `${x},${y}`)).size !== points.length) refuse("The ring repeats a corner.");
  if (selfIntersects(points)) refuse("The ring crosses itself.");

  let twice = 0;
  let perimeter = 0;
  const o = points[0] ?? { x: 0, y: 0 };
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length] ?? a;
    twice += (a.x - o.x) * (b.y - o.y) - (b.x - o.x) * (a.y - o.y);
    perimeter += Math.hypot(b.x - a.x, b.y - a.y);
  });
  if (!Number.isFinite(twice) || !Number.isFinite(perimeter)) refuse("The outline is too large to measure.");
  if (Math.abs(twice) / 2 < 1) refuse("The ring has no area.");

  let comparison: SiteGridPolygon["comparison"];
  if (options.compareZoneId !== undefined) {
    const zone = model.elements[options.compareZoneId] as { readonly kind: string; readonly bounds?: { readonly kind: string; readonly outline?: readonly Vec2[] } } | undefined;
    const outline = zone?.kind === "zone" && zone.bounds?.kind === "outline" ? zone.bounds.outline : undefined;
    if (!outline || outline.length < 3) return refuse(`${options.compareZoneId} isn't an outlined zone in this model.`);
    const toleranceMm = options.toleranceMm ?? 10;
    if (!Number.isFinite(toleranceMm) || toleranceMm <= 0) refuse("Choose a positive tolerance in millimetres.");
    const maxGapMm = round(outlineCornerGap(points, outline));
    comparison = { zoneId: options.compareZoneId, toleranceMm, maxGapMm, class: maxGapMm <= toleranceMm ? "within_tolerance" : "outside_tolerance" };
  }

  return {
    format,
    crsCode: declared,
    linearUnit,
    gridScaleFactor: map.scale,
    vertices: points.length,
    areaM2: round(Math.abs(twice) / 2 / 1e6),
    perimeterM: round(perimeter / 1000),
    grid: grid.map((g) => ({ easting: round(g.easting), northing: round(g.northing) })),
    model: points,
    ...(comparison ? { comparison } : {}),
  };
}
