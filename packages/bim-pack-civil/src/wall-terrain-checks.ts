// SPDX-License-Identifier: Apache-2.0
import {
  elementLevel, fineLengthText, hostVoidsOf, lengthText, unitSystemOf, wallBaseAtMm, wallBodyProfile,
  wallFaceFrame, type BimElement, type ModelState, type UnitSystem, type Wall,
} from "@permitzip/bim-kernel";
import { activePackSet, HOST_VOID_POINT, type RuleDef } from "@permitzip/bim-pack/runtime";
import { qty, to } from "@permitzip/bim-units";
import { decodeFeatureLineRecord, FEATURE_LINE_KIND } from "./feature-lines";
import { CIVIL_PACK_ID } from "./ids";
import { decodeGradingRecord, GRADING_SURFACE_KIND, type DecodedSurface } from "./surfaces";
import { readTerrainWallContact, TERRAIN_WALL_CONTACT_KIND, terrainWallGradeProfile, type TerrainWallContact } from "./terrain-wall-intent";
import { measureWallTerrain, type WallTerrainSpan } from "./wall-terrain-measure";

export const TERRAIN_WALL_CONTACT_RULE = "civil.terrain_wall_contact";
export const TERRAIN_WALL_GRADE_RULE = "civil.terrain_wall_grade";
type Rule = typeof TERRAIN_WALL_CONTACT_RULE | typeof TERRAIN_WALL_GRADE_RULE;
type CheckModel = Pick<ModelState, "elements" | "settings">;

export interface TerrainWallFinding {
  readonly rule: Rule;
  readonly severity: "warning";
  readonly elementIds: readonly string[];
  readonly subject: string;
  readonly message: string;
  /** Model coordinates in mm. A plan-only marker has no measured elevation. */
  readonly atMm: { readonly x: number; readonly y: number; readonly z: number | null } | null;
  readonly span?: WallTerrainSpan;
}

// Decoding a TIN converts every vertex to a quantity. Share that work between contacts on the same immutable surface.
const decodedSurfaces = new WeakMap<BimElement, DecodedSurface>();
function surfaceOf(record: BimElement): DecodedSurface {
  let cached = decodedSurfaces.get(record);
  if (!cached) {
    cached = decodeGradingRecord(record);
    decodedSurfaces.set(record, cached);
  }
  return cached;
}

function measuredLength(mm: number, units: UnitSystem): string {
  const text = lengthText(mm, units);
  if (mm === 0 || text !== lengthText(0, units)) return text;
  const fine = fineLengthText(mm, units);
  if (fine !== fineLengthText(0, units)) return fine;
  return units === "metric" ? "less than 0.1 mm" : 'less than 0.001"';
}

function spanMessage(span: WallTerrainSpan, units: UnitSystem): string {
  const from = measuredLength(span.fromMm, units), end = measuredLength(span.toMm, units);
  const position = `stations ${from}–${end}`;
  if (span.kind === "grade-unavailable") return `No terrain elevation on the wall face at ${position}. Check terrain coverage before comparing the design grade.`;
  if (span.kind === "uncovered" || span.distanceMm === null) return `No terrain coverage along the wall face at ${position}. Check the surface extent.`;
  const width = measuredLength(span.distanceMm, units);
  const at = measuredLength(span.stationMm, units);
  switch (span.kind) {
    case "gap": return `Terrain stops short of the wall face at ${position}. Gap ${width} at station ${at}.`;
    case "above-wall": return `Terrain is above the wall top at ${position}, by ${width} at station ${at}.`;
    case "below-wall": return `Terrain is below the wall base at ${position}, by ${width} at station ${at}.`;
    case "grade-high": return `Terrain is ${width} above the design line at station ${at}. Check the grade at ${position}.`;
    case "grade-low": return `Terrain is ${width} below the design line at station ${at}. Check the grade at ${position}.`;
  }
}

function overlapsOpening(model: CheckModel, wall: Wall, contact: TerrainWallContact): boolean {
  return hostVoidsOf(model.elements, wall.id).some(({ profile }) => {
    let start = Infinity, end = -Infinity;
    for (const { x } of profile) { start = Math.min(start, x); end = Math.max(end, x); }
    return start < contact.toMm && end > contact.fromMm;
  });
}

/** Read the explicit wall/terrain targets. A missing target or a grade line moved off the face remains visible. */
export function evaluateTerrainWallContact(
  model: CheckModel, contact: TerrainWallContact, toleranceMm: number,
): readonly TerrainWallFinding[] {
  const wall = model.elements[contact.wallId];
  const side = contact.wallSide === "left" ? 1 : -1;
  const contactIds = [contact.wallId, contact.terrainId, contact.id];
  const gradeIds = contact.gradeLineId ? [...contactIds, contact.gradeLineId] : contactIds;
  const planPoint = wall?.kind === "wall" ? wallFaceFrame(wall, contact.fromMm, side).position : null;
  const problem = (subject: string, message: string, rule: Rule = TERRAIN_WALL_CONTACT_RULE): TerrainWallFinding => ({
    rule, severity: "warning", subject, elementIds: rule === TERRAIN_WALL_CONTACT_RULE ? contactIds : gradeIds, message,
    atMm: planPoint ? { ...planPoint, z: null } : null,
  });
  if (wall?.kind !== "wall") return [problem("wall", "The named wall is unavailable. Check the wall selected for this terrain contact.")];
  if (wall.placement?.kind === "path") return [problem("path", "The named wall now follows a path. Choose a straight wall for this terrain contact.")];
  const level = elementLevel(model.elements, wall);
  if (!level || (wall.placement?.kind === "line" && level.id !== wall.placement.levelId)) return [problem("level", "The wall level is unavailable. Check its elevation before measuring terrain contact.")];
  const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  if (!(length > 0 && wall.thickness > 0 && wall.height > 0)) return [problem("wall-size", "The named wall has no measurable face. Check its length, height and thickness.")];
  if (contact.toMm > length + 1e-6) return [problem("extent", "The designated stretch extends beyond this wall. Choose stations on the wall.")];
  const terrainRecord = model.elements[contact.terrainId];
  if (!terrainRecord || String(terrainRecord.kind) !== GRADING_SURFACE_KIND) {
    return [problem("terrain", "The named terrain surface is unavailable. Check the surface selected for this wall.")];
  }
  const terrain = surfaceOf(terrainRecord);
  if (!terrain.ok) return [problem("terrain", "The named terrain mesh cannot be read. Check the surface geometry.")];

  const findings: TerrainWallFinding[] = [];
  let grade: ReturnType<typeof terrainWallGradeProfile> = null;
  if (contact.gradeLineId) {
    const record = model.elements[contact.gradeLineId];
    const decoded = record && decodeFeatureLineRecord(record);
    grade = decoded?.ok ? terrainWallGradeProfile(decoded.featureLine, wall, contact) : null;
    if (!grade) findings.push(problem("grade-line", "Check the named design line. Its own elevations must cover the designated wall face.", TERRAIN_WALL_GRADE_RULE));
  }

  const opening = overlapsOpening(model, wall, contact);
  if (opening) {
    findings.push(problem("opening", "An opening crosses the designated stretch. Select a wall stretch clear of openings to check contact."));
    if (!grade) return findings;
  }
  const body = wallBodyProfile(wall) ?? [
    { atMm: 0, baseMm: 0, topMm: wall.height }, { atMm: length, baseMm: 0, topMm: wall.height },
  ];
  const profile = body.map(p => ({ stationMm: p.atMm, baseMm: p.baseMm + level.elevationMm, topMm: p.topMm + level.elevationMm }));
  // The drawing profile rounds the wall length to a whole mm. Carry the last straight segment to the exact end.
  const penultimate = profile[profile.length - 2]!, last = profile[profile.length - 1]!;
  if (last.stationMm < length && last.stationMm > penultimate.stationMm) {
    const fraction = (length - last.stationMm) / (last.stationMm - penultimate.stationMm);
    profile.push({ stationMm: length, baseMm: last.baseMm + fraction * (last.baseMm - penultimate.baseMm),
      topMm: last.topMm + fraction * (last.topMm - penultimate.topMm) });
  }
  // Marker positions round to 0.001 mm. Keep the exact translated axis for face/triangle intersections.
  const { normal } = wallFaceFrame(wall, 0, side);
  const x = normal.x * wall.thickness / 2, y = normal.y * wall.thickness / 2;
  const spans = measureWallTerrain(terrain.surface, {
    start: { x: wall.start.x + x, y: wall.start.y + y }, end: { x: wall.end.x + x, y: wall.end.y + y },
    side: contact.wallSide, fromMm: contact.fromMm, toMm: contact.toMm, profile, ...(grade ? { grade } : {}),
  }, toleranceMm);
  const units = unitSystemOf(model);
  for (const span of spans) {
    const isGrade = span.kind === "grade-high" || span.kind === "grade-low" || span.kind === "grade-unavailable";
    if (opening && !isGrade) continue;
    const point = wallFaceFrame(wall, span.stationMm, side).position;
    findings.push({
      rule: isGrade ? TERRAIN_WALL_GRADE_RULE : TERRAIN_WALL_CONTACT_RULE, severity: "warning",
      subject: `${span.kind}/${span.fromMm}`, elementIds: isGrade ? gradeIds : contactIds,
      atMm: { ...point, z: span.elevationMm }, span, message: spanMessage(span, units),
    });
  }
  return findings;
}

const ft = (mm: number): number => to(qty("length", mm, "mm"), "ft");
type CachedFindings = { toleranceMm: number; findings: readonly TerrainWallFinding[] };

/** Installed hosted kinds whose cuts can interrupt the selected face. */
export function registeredWallVoidKinds(): readonly string[] {
  const set = activePackSet();
  return set.memo("civil.wallTerrain.voidKinds", () =>
    set.items(HOST_VOID_POINT).filter(row => row.hostKinds.includes("wall")).map(row => row.kind));
}

function terrainRule(id: Rule, title: string): RuleDef {
  return {
    id, title, version: 1, pack: CIVIL_PACK_ID, coordinationGroup: "junctions", severity: "warning", scope: "element", kinds: [TERRAIN_WALL_CONTACT_KIND],
    get reads() {
      const set = activePackSet();
      return set.memo("civil.wallTerrain.reads", () => [
        "wall", "level", FEATURE_LINE_KIND, GRADING_SURFACE_KIND,
        ...registeredWallVoidKinds(),
      ] as NonNullable<RuleDef["reads"]>);
    },
    run(ctx, el) {
      const contact = readTerrainWallContact(el);
      if (!contact) return;
      const toleranceMm = to(qty("length", ctx.config.tolerance_in, "in"), "mm");
      // Different installed add-ons can cut different voids in the same immutable model.
      const cache = activePackSet().memo("civil.wallTerrain.findings", () => new WeakMap<CheckModel, WeakMap<BimElement, CachedFindings>>());
      let byContact = cache.get(ctx.model);
      if (!byContact) { byContact = new WeakMap(); cache.set(ctx.model, byContact); }
      let hit = byContact.get(el);
      if (!hit || hit.toleranceMm !== toleranceMm) {
        hit = { toleranceMm, findings: evaluateTerrainWallContact(ctx.model, contact, toleranceMm) };
        byContact.set(el, hit);
      }
      const wall = ctx.model.elements[contact.wallId];
      const levelName = ctx.levelNameOf(wall ?? el);
      for (const finding of hit.findings) {
        if (finding.rule !== id) continue;
        // The lint wire marker always has z. A plan-only location sits on the wall base, never a made-up terrain elevation.
        const z = finding.atMm?.z ?? (ctx.elevationOfLevel(levelName) ?? 0) +
          (wall?.kind === "wall" ? wallBaseAtMm(wall, finding.span?.stationMm ?? contact.fromMm) : 0);
        ctx.emit({ rule: id, severity: finding.severity, subject: finding.subject, elementIds: finding.elementIds, message: finding.message,
          at: { level: levelName, x_ft: ft(finding.atMm?.x ?? 0), y_ft: ft(finding.atMm?.y ?? 0), z_ft: ft(z) } });
      }
    },
  };
}

export const WALL_TERRAIN_RULES: readonly RuleDef[] = [
  terrainRule(TERRAIN_WALL_CONTACT_RULE, "Terrain does not meet its designated wall face"),
  terrainRule(TERRAIN_WALL_GRADE_RULE, "Terrain differs from the intended height along a wall"),
];
