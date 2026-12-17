import { INTERNAL_ORIGIN, modelToShared, siteOf, type BimElement } from "@permitzip/bim-kernel";

/**
 * Which elevations civil drawings print: the site's vertical datum (NAVD88,
 * NGVD29…) or project elevations (model z, project zero = 0).
 *
 * The datum reading of a model point is its shared elevation
 * (`modelToShared`): the project base point's datum elevation plus the
 * point's height above the base point. That is the same transform survey
 * benchmarks and underlay controls are checked against, so a contour, a spot
 * grade and a benchmark on one sheet agree. A site with no `verticalDatum`
 * prints project elevations whatever the view asks for: there is no datum to
 * name.
 */
export const CIVIL_ELEVATION_REFERENCES = ["datum", "project"] as const;
export type CivilElevationReference = (typeof CIVIL_ELEVATION_REFERENCES)[number];

export interface CivilElevationFrame {
  /** Add to a model z (mm) to get the printed elevation (mm). 0 for project elevations. */
  readonly offsetMm: number;
  /** The vertical datum printed elevations are in ("NAVD88"); null when they are project elevations. */
  readonly datum: string | null;
  /** The site's vertical datum, set or not, and project zero's reading in it (for a "PROJECT ZERO =" note). */
  readonly site: { readonly datum: string; readonly projectZeroMm: number } | null;
}

/** The elevations a civil drawing prints for `reference` (default: the datum when the site names one). */
export function civilElevationFrame(
  elements: Readonly<Record<string, BimElement>>,
  reference: CivilElevationReference = "datum",
): CivilElevationFrame {
  const site = siteOf({ elements });
  const datum = site.crs?.verticalDatum?.trim();
  if (!datum) return { offsetMm: 0, datum: null, site: null };
  const projectZeroMm = modelToShared(site, INTERNAL_ORIGIN).elevation;
  const siteDatum = { datum, projectZeroMm };
  return reference === "project" ? { offsetMm: 0, datum: null, site: siteDatum } : { offsetMm: projectZeroMm, datum, site: siteDatum };
}

/** A stored view setting read as a reference; anything else is the default. */
export function civilElevationReferenceOf(value: unknown): CivilElevationReference {
  return value === "project" ? "project" : "datum";
}
