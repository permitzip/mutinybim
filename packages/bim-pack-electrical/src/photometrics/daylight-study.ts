// SPDX-License-Identifier: Apache-2.0
import {
  computeSolarPosition,
  elementsOfKind,
  normalizeLevelName,
  pointInPolygon2D,
  siteOf,
  spaceRoleOf,
  type Level,
  type ModelState,
  type Vec2,
} from "@permitzip/bim-kernel";
import { collectModelSpaces, evaluateNormalPhotometrics, type SpacePhotometricSummary } from "./calc";
import { occlusionIndexOf, type OcclusionIndex } from "./occlusion";

/**
 * A daylight study of rooms as a typed read: the CIE sky dome and sun solver
 * (`daylight.ts`) run through the normal photometrics engine with electric
 * light off, then summed per room as daylight factor and illuminance on a
 * workplane grid. The sun comes from the site's location and a local date and
 * time, never a default. A room the solver cannot speak for (no glazing, no
 * workplane, open to the sky, not found) is listed as not checked with the
 * reason, never dropped. No threshold is built in: the caller supplies one.
 *
 * Plain JSON (lux, mm, degrees, fractions), so it crosses the script runner;
 * `building.daylight` turns it into measures.
 */

const MM_PER_FT = 304.8;
const MM_PER_IN = 25.4;
/** The solver's numbers are footcandles; a footcandle is one lumen per square foot. */
export const LUX_PER_FC = 10.763910416709722;
/** The solver's default unobstructed sky, 1,000 fc. */
export const DEFAULT_OUTDOOR_LUX = 1000 * LUX_PER_FC;
export const DEFAULT_WORKPLANE_MM = 30 * MM_PER_IN;
export const DEFAULT_GRID_MM = 2 * MM_PER_FT;
/** The solver works between these sky illuminances (fc) and sun altitudes (degrees). */
const OUTDOOR_FC_RANGE = [50, 20_000] as const;
const MIN_SUN_ALTITUDE_DEG = 1;
const SKY_RAY_MM = 120_000;
/** How far either side of a wall's centreline a window is looked for inside a room. */
const WALL_PROBES_MM = [100, 200, 350, 500] as const;
const CURTAIN_STEP_MM = 300;

export type DaylightSkyRequest = { readonly kind: "overcast" } | { readonly kind: "sunny"; readonly at: string };

export interface DaylightStudyOptions {
  /** Room or space ids or numbers. Omitted: every room on `level` (or the model). Empty: none. */
  readonly rooms?: readonly string[];
  /** A level id or name. */
  readonly level?: string;
  readonly sky?: DaylightSkyRequest;
  /** Workplane height above each room's floor, mm (default 762, 30 in.). */
  readonly workplaneMm?: number;
  /** Grid spacing, mm (default 609.6, 2 ft). */
  readonly gridMm?: number;
  /** Unobstructed outdoor horizontal sky illuminance, lux (default 10,764, 1,000 fc). */
  readonly outdoorLux?: number;
  /** What `shareAboveThreshold` counts: a daylight factor (a fraction, overcast only) or an illuminance in lux. */
  readonly threshold?: { readonly daylightFactor: number } | { readonly lux: number };
}

export type DaylightStudyNoteCode = "no_site_location" | "sun_below_horizon" | "time_zone_assumed";
export type DaylightRoomReasonCode =
  | "not_found"
  | "ambiguous"
  | "not_a_room"
  | "other_level"
  | "plenum"
  | "no_outline"
  | "covered_by_space"
  | "no_workplane"
  | "no_glazing"
  | "open_to_sky";

export interface DaylightStudyPoint {
  readonly x: number;
  readonly y: number;
  readonly lux: number;
  /** Overcast sky only; null under a sunny sky. */
  readonly daylightFactor: number | null;
}

export interface DaylightStudyRoom {
  /** The id asked for, else the room's id. */
  readonly ask: string;
  /** The space or room studied; null when nothing matched. */
  readonly roomId: string | null;
  readonly kind: "space" | "room" | null;
  readonly number: string;
  readonly name: string;
  readonly levelId: string | null;
  readonly levelName: string | null;
  readonly state: "checked" | "not_checked";
  readonly reasons: readonly { readonly code: DaylightRoomReasonCode; readonly message: string }[];
  readonly areaMm2: number | null;
  readonly workplaneElevationMm: number | null;
  /** Walls with a window or glazing that opens into the room. */
  readonly glazedWallIds: readonly string[];
  /** Light reaches the workplane straight down from above (a roof light, or no roof). */
  readonly roofLight: boolean;
  readonly meanLux: number | null;
  readonly minLux: number | null;
  readonly maxLux: number | null;
  /** Mean and minimum daylight factor (fractions, 0.02 = 2 %), overcast sky only. */
  readonly meanDaylightFactor: number | null;
  readonly minDaylightFactor: number | null;
  /** Share of grid points at or above the threshold; null with no threshold. */
  readonly shareAboveThreshold: number | null;
  readonly points: readonly DaylightStudyPoint[];
}

export interface DaylightStudyResult {
  readonly sky: {
    readonly requested: "overcast" | "sunny";
    readonly used: "overcast" | "sunny";
    /** The local standard date and time asked for. */
    readonly at: string | null;
    /** The sun at that time from the site: present whenever the site has a location and a time was asked. */
    readonly sun: { readonly altitudeDeg: number; readonly azimuthTrueDeg: number; readonly azimuthModelDeg: number } | null;
    readonly outdoorLux: number;
  };
  readonly notes: readonly { readonly code: DaylightStudyNoteCode; readonly message: string }[];
  readonly workplaneMm: number;
  readonly gridMm: number;
  readonly threshold: { readonly daylightFactor: number } | { readonly lux: number } | null;
  readonly rooms: readonly DaylightStudyRoom[];
  readonly summary: { readonly checked: number; readonly notChecked: number };
}

export class DaylightStudyError extends Error {}

const AT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** Day of year and local clock hours from "YYYY-MM-DDTHH:MM" (local standard time at the site). */
export function parseStudyTime(at: string): { dayOfYear: number; hours: number } {
  const m = AT_RE.exec(at);
  if (!m) throw new DaylightStudyError(`sky.at "${at}" must be a local date and time like "2027-03-21T12:00".`);
  const [year, month, day, hour, minute] = m.slice(1).map(Number) as [number, number, number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59) {
    throw new DaylightStudyError(`sky.at "${at}" is not a real date and time.`);
  }
  const dayOfYear = Math.round((date.getTime() - Date.UTC(year, 0, 1)) / 86_400_000) + 1;
  return { dayOfYear, hours: hour + minute / 60 };
}

function levelMatches(level: Level | undefined, filter: string): boolean {
  return !!level && (level.id === filter || normalizeLevelName(level.name) === normalizeLevelName(filter));
}

interface Candidate {
  readonly ask: string;
  readonly id: string | null;
  readonly reason?: { code: DaylightRoomReasonCode; message: string };
}

/** Each asked id or number resolved to the space or room the photometrics engine studies, or the reason it can't be. */
function resolveAsks(model: ModelState, asks: readonly string[]): Candidate[] {
  const covered = new Map<string, string>();
  for (const space of elementsOfKind(model.elements, "space")) {
    if (space.bounds.kind === "rooms") for (const rid of space.bounds.roomIds) covered.set(rid, space.id);
    if (space.origin.kind === "from_room") covered.set(space.origin.roomId, space.id);
  }
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const ask of asks) {
    const key = ask.trim();
    let id: string | null = null;
    const direct = model.elements[key];
    if (direct) {
      if (direct.kind !== "space" && direct.kind !== "room") {
        out.push({ ask, id: null, reason: { code: "not_a_room", message: `${key} is a ${direct.kind}, not a room or space.` } });
        continue;
      }
      id = direct.id;
    } else {
      const n = key.toLowerCase();
      const hits = [...elementsOfKind(model.elements, "space"), ...elementsOfKind(model.elements, "room")]
        .filter((el) => el.number.trim().toLowerCase() === n && n !== "")
        // A room a space wraps is studied as that space.
        .filter((el, _i, all) => !(el.kind === "room" && all.some((s) => s.kind === "space" && covered.get(el.id) === s.id)));
      if (hits.length === 0) {
        out.push({ ask, id: null, reason: { code: "not_found", message: `No room or space with id or number "${key}".` } });
        continue;
      }
      if (hits.length > 1) {
        out.push({ ask, id: null, reason: { code: "ambiguous", message: `"${key}" is the number of ${hits.map((h) => h.id).join(", ")}; ask by id.` } });
        continue;
      }
      const [only] = hits;
      if (!only) continue;
      id = only.id;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ ask, id });
  }
  return out;
}

/** Why the photometrics engine leaves out a space or room it was given. */
function dropReason(model: ModelState, id: string, elsewhere: { readonly levelName: string } | undefined, level: string | undefined): { code: DaylightRoomReasonCode; message: string } {
  const el = model.elements[id];
  if (el?.kind === "room") {
    for (const space of elementsOfKind(model.elements, "space")) {
      const wraps = (space.bounds.kind === "rooms" && space.bounds.roomIds.some((rid) => rid === id)) || (space.origin.kind === "from_room" && space.origin.roomId === id);
      if (wraps) return { code: "covered_by_space", message: `Space ${space.number || space.id} (${space.id}) wraps this room; it is studied as that space.` };
    }
  }
  if (el?.kind === "space" && spaceRoleOf(el) === "plenum") return { code: "plenum", message: "A ceiling plenum is not a room to light." };
  if (elsewhere) return { code: "other_level", message: `On ${elsewhere.levelName}, not ${level}.` };
  return { code: "no_outline", message: "It has no closed outline of at least 0.01 m² to put a workplane in." };
}

/** Walls whose window or glazing opens into a room, between its floor and ceiling. */
function glazedWallsInto(occlusion: OcclusionIndex, outline: readonly Vec2[], floorZ: number, topZ: number): string[] {
  const out: string[] = [];
  for (const w of occlusion.walls) {
    if (w.zMax <= floorZ || w.zMin >= topZ) continue;
    const ux = w.dx / w.lengthMm;
    const uy = w.dy / w.lengthMm;
    const opensInto = (s: number): boolean => {
      const px = w.x0 + ux * s;
      const py = w.y0 + uy * s;
      return WALL_PROBES_MM.some((d) => pointInPolygon2D(px - uy * d, py + ux * d, outline) || pointInPolygon2D(px + uy * d, py - ux * d, outline));
    };
    let hit = false;
    // Windows and glazed openings: cased openings (transmittance 1) are open doorways, not glazing.
    for (const op of w.openings) {
      if (op.transmittance >= 0.999 || op.z1 <= floorZ || op.z0 >= topZ) continue;
      if (opensInto((op.s0 + op.s1) / 2)) { hit = true; break; }
    }
    if (!hit && w.transmittance > 0.01) {
      for (let s = CURTAIN_STEP_MM / 2; s < w.lengthMm; s += CURTAIN_STEP_MM) {
        if (opensInto(s)) { hit = true; break; }
      }
    }
    if (hit) out.push(w.id);
  }
  return out.sort();
}

function round(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/**
 * Runs the daylight study. Throws `DaylightStudyError` for an input it cannot
 * study at all (an unknown level, a bad time, a daylight factor threshold under
 * a sunny sky); a room it cannot study is reported, not thrown.
 */
export function evaluateDaylightStudy(model: ModelState, options: DaylightStudyOptions = {}): DaylightStudyResult {
  const workplaneMm = options.workplaneMm ?? DEFAULT_WORKPLANE_MM;
  const gridMm = options.gridMm ?? DEFAULT_GRID_MM;
  const outdoorLux = options.outdoorLux ?? DEFAULT_OUTDOOR_LUX;
  if (!(workplaneMm >= 0 && workplaneMm <= 120 * MM_PER_IN)) throw new DaylightStudyError("workplane must be between 0 and 120 in. (3,048 mm).");
  if (!(gridMm >= 0.5 * MM_PER_FT && gridMm <= 20 * MM_PER_FT)) throw new DaylightStudyError("grid must be between 0.5 ft and 20 ft (152.4 mm to 6,096 mm).");
  const outdoorFc = outdoorLux / LUX_PER_FC;
  if (!(outdoorFc >= OUTDOOR_FC_RANGE[0] && outdoorFc <= OUTDOOR_FC_RANGE[1])) {
    throw new DaylightStudyError(`outdoorIlluminance must be between ${Math.ceil(OUTDOOR_FC_RANGE[0] * LUX_PER_FC)} lx and ${Math.floor(OUTDOOR_FC_RANGE[1] * LUX_PER_FC)} lx.`);
  }
  const requested = options.sky?.kind ?? "overcast";
  const threshold = options.threshold ?? null;
  if (threshold && "daylightFactor" in threshold && requested === "sunny") {
    throw new DaylightStudyError("A daylight factor is a ratio under an overcast sky; under a sunny sky give threshold.illuminance instead.");
  }
  const levels = new Map<string, Level>(elementsOfKind(model.elements, "level").map((l) => [l.id, l] as const));
  const levelAsk = options.level;
  if (levelAsk !== undefined && ![...levels.values()].some((l) => levelMatches(l, levelAsk))) {
    throw new DaylightStudyError(`No level "${options.level}". Levels: ${[...levels.values()].map((l) => l.name).join(", ") || "none"}.`);
  }

  // The sky: sunny only with a site location and the sun up.
  const notes: { code: DaylightStudyNoteCode; message: string }[] = [];
  let used: "overcast" | "sunny" = "overcast";
  let sun: DaylightStudyResult["sky"]["sun"] = null;
  let at: string | null = null;
  if (options.sky?.kind === "sunny") {
    at = options.sky.at;
    const time = parseStudyTime(at);
    const site = siteOf(model);
    const loc = site.location;
    if (!loc) {
      notes.push({ code: "no_site_location", message: "The site has no location, so the sun can't be placed: studied under an overcast sky only. Set the site's latitude and longitude for a sunny sky." });
    } else {
      const tzAssumed = loc.timeZoneOffsetHours === undefined;
      const tz = loc.timeZoneOffsetHours ?? Math.round(loc.longitudeDeg / 15);
      if (tzAssumed) notes.push({ code: "time_zone_assumed", message: `The site has no time zone: UTC${tz >= 0 ? "+" : ""}${tz} taken from its longitude.` });
      const pos = computeSolarPosition({ latitudeDeg: loc.latitudeDeg, longitudeDeg: loc.longitudeDeg, timeZoneOffsetHours: tz, dayOfYear: time.dayOfYear, localTimeHours: time.hours, trueNorthDeg: site.trueNorthDeg });
      sun = { altitudeDeg: pos.altitudeDeg, azimuthTrueDeg: pos.azimuthTrueDeg, azimuthModelDeg: pos.azimuthModelDeg };
      if (pos.altitudeDeg < MIN_SUN_ALTITUDE_DEG) {
        notes.push({ code: "sun_below_horizon", message: `At ${at} the sun is ${pos.altitudeDeg}° above the horizon (under ${MIN_SUN_ALTITUDE_DEG}°): studied under an overcast sky only.` });
      } else {
        used = "sunny";
      }
    }
  }

  // Which rooms: asked for, else every room the engine finds on the level.
  const anyLevel = collectModelSpaces(model);
  const all = levelAsk === undefined ? anyLevel : anyLevel.filter((p) => levelMatches(levels.get(p.levelId), levelAsk));
  const byId = new Map(all.map((p) => [p.id, p] as const));
  const elsewhere = new Map(anyLevel.filter((p) => !byId.has(p.id)).map((p) => [p.id, p] as const));
  const candidates: Candidate[] = options.rooms !== undefined ? resolveAsks(model, options.rooms) : all.map((p) => ({ ask: p.id, id: p.id }));
  const studied = candidates.flatMap((c) => (c.id !== null && byId.has(c.id) ? [c.id] : []));

  const summaries = new Map<string, SpacePhotometricSummary>();
  if (studied.length > 0) {
    const run = evaluateNormalPhotometrics(model, {
      spaceIds: studied,
      gridSpacingFt: gridMm / MM_PER_FT,
      workplaneHeightIn: workplaneMm / MM_PER_IN,
      daylight: {
        enabled: true,
        includeElectric: false,
        skyModel: used === "sunny" ? "cie_clear" : "cie_overcast",
        outdoorHorizontalFc: outdoorFc,
        ...(used === "sunny" && sun ? { sunAzimuthDeg: sun.azimuthModelDeg, sunElevationDeg: sun.altitudeDeg } : {}),
      },
    });
    for (const s of run.spaces) summaries.set(s.spaceId, s);
  }

  const occlusion = studied.length > 0 ? occlusionIndexOf(model) : null;
  const overcast = used === "overcast";
  const rooms: DaylightStudyRoom[] = candidates.map((c): DaylightStudyRoom => {
    const poly = c.id ? byId.get(c.id) : undefined;
    const el = c.id ? model.elements[c.id] : undefined;
    const base = {
      ask: c.ask,
      roomId: c.id,
      kind: el?.kind === "space" ? ("space" as const) : el?.kind === "room" ? ("room" as const) : null,
      number: poly?.number ?? (el && (el.kind === "space" || el.kind === "room") ? el.number : ""),
      name: poly?.name ?? (el && (el.kind === "space" || el.kind === "room") ? el.name : ""),
      levelId: poly?.levelId ?? null,
      levelName: poly?.levelName ?? null,
      areaMm2: poly ? round(poly.areaSqFt * MM_PER_FT * MM_PER_FT, 0) : null,
      workplaneElevationMm: poly ? round(poly.levelElevationMm + workplaneMm, 1) : null,
      meanLux: null, minLux: null, maxLux: null, meanDaylightFactor: null, minDaylightFactor: null, shareAboveThreshold: null,
      glazedWallIds: [] as string[], roofLight: false, points: [] as DaylightStudyPoint[],
    };
    const notChecked = (reasons: { code: DaylightRoomReasonCode; message: string }[], extra: Partial<DaylightStudyRoom> = {}): DaylightStudyRoom =>
      ({ ...base, ...extra, state: "not_checked", reasons });
    if (c.reason) return notChecked([c.reason]);
    const summary = c.id ? summaries.get(c.id) : undefined;
    if (!poly || !summary || !c.id || !occlusion) return notChecked([dropReason(model, c.id ?? c.ask, c.id ? elsewhere.get(c.id) : undefined, options.level)]);

    const floorZ = poly.levelElevationMm;
    const topZ = floorZ + poly.ceilingHeightMm;
    const glazedWallIds = glazedWallsInto(occlusion, poly.outline, floorZ, topZ);
    const pts = summary.gridPoints;
    let clearUp = 0;
    let anyUp = false;
    for (const p of pts) {
      const t = occlusion.rayTransmittance(p.xMm, p.yMm, p.zMm, p.xMm, p.yMm, p.zMm + SKY_RAY_MM, { includeCeilings: true, includeStairs: true, includeFurniture: false });
      if (t > 0.01) anyUp = true;
      if (t >= 0.999) clearUp++;
    }
    // Light from above through a cover (a roof light), not a room with no cover at all.
    const roofLight = anyUp && clearUp < pts.length;
    const found = { glazedWallIds, roofLight };
    const reasons: { code: DaylightRoomReasonCode; message: string }[] = [];
    if (workplaneMm >= poly.ceilingHeightMm || pts.length === 0) {
      reasons.push({ code: "no_workplane", message: workplaneMm >= poly.ceilingHeightMm ? "The workplane is at or above the ceiling." : "The grid has no point inside the outline at this spacing." });
    } else if (clearUp === pts.length) {
      reasons.push({ code: "open_to_sky", message: "Nothing covers it: no roof or ceiling above any grid point, so it reads as outdoors." });
    } else if (glazedWallIds.length === 0 && !roofLight) {
      reasons.push({ code: "no_glazing", message: "No window, glazed wall or roof light opens into it. Light borrowed through open doorways is not studied." });
    }
    if (reasons.length > 0) return notChecked(reasons, found);

    const points = pts.map((p) => {
      const lux = round(p.fc * LUX_PER_FC, 1);
      return { x: round(p.xMm, 1), y: round(p.yMm, 1), lux, daylightFactor: overcast ? round(p.fc / outdoorFc, 5) : null };
    });
    let above: number | null = null;
    if (threshold) {
      const ok = "daylightFactor" in threshold
        ? pts.filter((p) => p.fc / outdoorFc >= threshold.daylightFactor - 1e-12).length
        : pts.filter((p) => p.fc * LUX_PER_FC >= threshold.lux - 1e-9).length;
      above = round(ok / pts.length, 4);
    }
    return {
      ...base,
      ...found,
      state: "checked",
      reasons: [],
      meanLux: round(summary.avgFc * LUX_PER_FC, 1),
      minLux: round(summary.minFc * LUX_PER_FC, 1),
      maxLux: round(summary.maxFc * LUX_PER_FC, 1),
      meanDaylightFactor: overcast ? round(summary.avgFc / outdoorFc, 5) : null,
      minDaylightFactor: overcast ? round(summary.minFc / outdoorFc, 5) : null,
      shareAboveThreshold: above,
      points,
    };
  });

  const checked = rooms.filter((r) => r.state === "checked").length;
  return {
    sky: { requested, used, at, sun, outdoorLux: round(outdoorLux, 1) },
    notes,
    workplaneMm,
    gridMm,
    threshold,
    rooms,
    summary: { checked, notChecked: rooms.length - checked },
  };
}
