import type { RunSegment } from "../routing/types";
import type { Vec2 } from "../types";
import { END_INVERT_KEY, segmentOuterDiameterMm, segmentVerticalOffsetMm, START_INVERT_KEY } from "./regimes/from-model";

/**
 * Surface cover-depth and trench-depth evaluation along a run segment.
 *
 * Samples the segment against any surface-elevation callback `surfaceElevationAt(xMm, yMm)`
 * so callers can verify minimum cover above the outer crown and compute excavation depths
 * along sloped or vertically-offset segments without coupling the kernel to a terrain pack.
 */

export type SurfaceElevationFn = (xMm: number, yMm: number) => number | null;

export interface CoverDepthOptions {
  /** Horizontal sampling step along the segment, in mm (default: 1000 mm). */
  readonly sampleStepMm?: number;
  /** Explicit outer diameter (vertical envelope) in mm. Absent: reads `values["geometry.outer_diameter_mm"]` or `segment.size`. */
  readonly outerDiameterMm?: number;
  /** Minimum required cover above the outer crown, in mm. When omitted, `meetsMinCover` is `null`. */
  readonly minCoverMm?: number;
  /** Custom invert elevation function `invertAt(t)` for `t` in [0, 1], in mm. */
  readonly invertAt?: (t: number) => number;
  /** Elevation of the segment's host level in mm, when `start.z`/`end.z` are relative to a non-zero level (default: 0). */
  readonly levelElevationMm?: number;
  /** Additional bedding allowance below the invert included in trench depth, in mm (default: 0). */
  readonly beddingDepthMm?: number;
}

export interface CoverDepthSample {
  /** Normalized parameter along the segment, in [0, 1]. */
  readonly t: number;
  /** Horizontal distance from `segment.start`, in mm. */
  readonly stationMm: number;
  /** Plan coordinate of the sample, in mm. */
  readonly pointMm: Vec2;
  /** Surface elevation at `pointMm` (mm), or `null` when outside surface coverage. */
  readonly surfaceElevationMm: number | null;
  /** Bottom-of-flow invert elevation at this sample, in mm. */
  readonly invertElevationMm: number;
  /** Outer crown (top of outer wall) elevation at this sample, in mm. */
  readonly crownElevationMm: number;
  /** Clear cover from surface down to outer crown (`surface - crown`), or `null` when surface is absent. */
  readonly coverMm: number | null;
  /** Trench depth from surface down to invert plus bedding (`surface - invert + bedding`), or `null` when surface is absent. */
  readonly trenchDepthMm: number | null;
}

export interface RunCoverDepthResult {
  readonly segmentId: string;
  readonly lengthMm: number;
  readonly outerDiameterMm: number;
  readonly minCoverMm: number | null;
  readonly maxCoverMm: number | null;
  readonly minCoverPointMm: Vec2 | null;
  readonly minCoverStationMm: number | null;
  readonly minTrenchDepthMm: number | null;
  readonly maxTrenchDepthMm: number | null;
  readonly minRequiredCoverMm: number | null;
  /** `true` if `minCoverMm >= minCoverMm` threshold, `false` if below, or `null` if no threshold or no surface samples. */
  readonly meetsMinCover: boolean | null;
  readonly samples: readonly CoverDepthSample[];
}

const DEFAULT_SAMPLE_STEP_MM = 1_000;
const EPS = 1e-6;

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Evaluate cover depth (surface to outer crown) and trench depth (surface to invert + bedding)
 * along `segment` against `surfaceElevationAt`.
 */
export function evaluateRunCoverDepth(
  segment: RunSegment,
  surfaceElevationAt: SurfaceElevationFn,
  opts: CoverDepthOptions = {},
): RunCoverDepthResult {
  const dx = segment.end.x - segment.start.x;
  const dy = segment.end.y - segment.start.y;
  const lengthMm = Math.hypot(dx, dy);
  const odMm =
    opts.outerDiameterMm !== undefined && Number.isFinite(opts.outerDiameterMm) && opts.outerDiameterMm >= 0
      ? opts.outerDiameterMm
      : segmentOuterDiameterMm(segment);
  const beddingMm = opts.beddingDepthMm ?? 0;
  const levelZ = opts.levelElevationMm ?? 0;
  const vOff = segmentVerticalOffsetMm(segment);

  const explicitStartInv = finiteNumber(segment.values?.[START_INVERT_KEY]);
  const explicitEndInv = finiteNumber(segment.values?.[END_INVERT_KEY]);
  const hasExplicitInverts = explicitStartInv !== undefined && explicitEndInv !== undefined;

  const invertAt = (t: number): number => {
    if (opts.invertAt) return opts.invertAt(t);
    if (hasExplicitInverts) return explicitStartInv + t * (explicitEndInv - explicitStartInv);
    const centerline = levelZ + vOff + segment.start.z + t * (segment.end.z - segment.start.z);
    return centerline - odMm / 2;
  };

  const stepMm = opts.sampleStepMm !== undefined && opts.sampleStepMm > 0 ? opts.sampleStepMm : DEFAULT_SAMPLE_STEP_MM;
  const intervals = lengthMm <= EPS ? 0 : Math.max(1, Math.ceil(lengthMm / stepMm));

  const samples: CoverDepthSample[] = [];
  let minCoverMm: number | null = null;
  let maxCoverMm: number | null = null;
  let minCoverPointMm: Vec2 | null = null;
  let minCoverStationMm: number | null = null;
  let minTrenchDepthMm: number | null = null;
  let maxTrenchDepthMm: number | null = null;

  for (let i = 0; i <= intervals; i++) {
    const t = intervals === 0 ? 0 : i / intervals;
    const stationMm = t * lengthMm;
    const pointMm: Vec2 = { x: segment.start.x + t * dx, y: segment.start.y + t * dy };
    const invertElevationMm = invertAt(t);
    const crownElevationMm = invertElevationMm + odMm;
    const rawSurface = surfaceElevationAt(pointMm.x, pointMm.y);
    const surfaceElevationMm = rawSurface !== null && Number.isFinite(rawSurface) ? rawSurface : null;
    const coverMm = surfaceElevationMm !== null ? surfaceElevationMm - crownElevationMm : null;
    const trenchDepthMm = surfaceElevationMm !== null ? surfaceElevationMm - invertElevationMm + beddingMm : null;

    samples.push({
      t,
      stationMm,
      pointMm,
      surfaceElevationMm,
      invertElevationMm,
      crownElevationMm,
      coverMm,
      trenchDepthMm,
    });

    if (coverMm !== null && trenchDepthMm !== null) {
      if (minCoverMm === null || coverMm < minCoverMm) {
        minCoverMm = coverMm;
        minCoverPointMm = pointMm;
        minCoverStationMm = stationMm;
      }
      if (maxCoverMm === null || coverMm > maxCoverMm) maxCoverMm = coverMm;
      if (minTrenchDepthMm === null || trenchDepthMm < minTrenchDepthMm) minTrenchDepthMm = trenchDepthMm;
      if (maxTrenchDepthMm === null || trenchDepthMm > maxTrenchDepthMm) maxTrenchDepthMm = trenchDepthMm;
    }
  }

  const minRequiredCoverMm = opts.minCoverMm !== undefined && Number.isFinite(opts.minCoverMm) ? opts.minCoverMm : null;
  const meetsMinCover = minRequiredCoverMm !== null && minCoverMm !== null ? minCoverMm + EPS >= minRequiredCoverMm : null;

  return {
    segmentId: segment.id,
    lengthMm,
    outerDiameterMm: odMm,
    minCoverMm,
    maxCoverMm,
    minCoverPointMm,
    minCoverStationMm,
    minTrenchDepthMm,
    maxTrenchDepthMm,
    minRequiredCoverMm,
    meetsMinCover,
    samples,
  };
}
