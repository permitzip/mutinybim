// SPDX-License-Identifier: Apache-2.0
import { elementLevel, elementTypeValue, fineLengthText, hostLineOf, isLiveElement, openingFillOffsetMm, openingSillMm, organizationOf, phasesCoexist, unitSystemOf, wallBaseAtMm, type ModelState } from "@permitzip/bim-kernel";
import { solveGraph } from "./geometry/joint-graph";
import { sectionalEnvelope } from "./geometry/sectional-envelope";
import { auditGraph, type Body3 } from "./geometry/joint-graph-witness";
import { sectionalGraphRequest, sectionalPhases } from "./geometry/sectional-motion";

export interface SectionalDuctCheck {
  readonly search: "quick" | "detailed";
  readonly evidence: "none" | "height_bound" | "point" | "interval";
  readonly hypotheticalRaiseMm: number;
  readonly doorId: string;
  readonly ductId: string;
  readonly revision: number;
  readonly scope: string;
  readonly state: "blocked" | "separated" | "not_proven";
  readonly envelope: { continuous: true; panelTopBoundMm: number; ductBottomMm: number; verticalGapLowerBoundMm: number } | null;
  readonly reason: string;
  /** Intervals covered by the height bound or queried. Partial intervals also appear in unresolvedPhases. */
  readonly phasesChecked: number;
  readonly phasesTotal: number;
  readonly unresolvedPhases: readonly number[];
  readonly contact: { phase: number; panel: string; travelBand: readonly [number, number] } | null;
}

/** Supplied by the owner of the fixed geometry. Moves stays independent of
 * the authoring pack and does not assume a particular track section. */
interface SectionalTrack {
  readonly depthMm: number;
  readonly rollerInsetMm: number;
  readonly panelGapMm: number;
  readonly minimumReturnMm: (heightMm: number, radiusMm: number) => number;
}

/** Read-only, illustrative coordination check. A hit is local to one phase.
 * Separate seed boxes cannot establish continuity through the phase joins. */
export function checkSectionalDuct(model: ModelState, doorId: string, ductId: string, track: SectionalTrack, hypotheticalRaiseMm = 0, search: SectionalDuctCheck["search"] = "quick"): SectionalDuctCheck {
  if (search !== "quick" && search !== "detailed") throw new Error("Choose quick or detailed panel travel.");
  const unresolvedPhases: number[] = [];
  if (![track.depthMm, track.rollerInsetMm, track.panelGapMm].every(Number.isFinite)
    || track.depthMm <= 0 || track.rollerInsetMm < 0 || track.rollerInsetMm > track.depthMm || track.panelGapMm < 0)
    throw new RangeError("Check the track depth, roller inset and panel gap.");
  const dimension = (mm: number) => fineLengthText(mm, unitSystemOf(model));
  const panelThicknessMm = 51, rollerToPanelFaceMm = 25;
  const basis = {
    doorId, ductId, hypotheticalRaiseMm, search, evidence: "none" as SectionalDuctCheck["evidence"], revision: Number(model.revision), phasesChecked: 0, phasesTotal: 0, unresolvedPhases,
    envelope: null as ReturnType<typeof sectionalEnvelope>,
    scope: `Ideal track, panels against one bare duct only. Assumed ${dimension(panelThicknessMm)} panels, ${dimension(track.panelGapMm)} gaps, ${dimension(rollerToPanelFaceMm)} roller offset, ${dimension(track.depthMm)} track depth and a return as long as the door height. Excludes hardware, self-contact and other obstacles.`,
  };
  const unknown = (reason: string): SectionalDuctCheck => ({ ...basis, state: "not_proven", reason, contact: null });
  const e = model.elements, door = e[doorId], duct = e[ductId];
  if (!isLiveElement(door) || door.kind !== "opening" || door.openingType !== "door" || door.classId !== "arch.sectional_door")
    return unknown("Select a sectional door. In Showcase use OH-1 on A-109.");
  if (!isLiveElement(duct) || duct.kind !== "run_segment" || duct.domain !== "duct" || duct.size.shape !== "rect" || duct.insulation || duct.flex)
    return unknown("Select a bare rectangular duct segment.");
  const wall = e[door.hostId];
  if (!isLiveElement(wall) || wall.kind !== "wall") return unknown("The opening needs a straight wall.");
  const org = organizationOf(model);
  if (!phasesCoexist(org, door, duct) || !phasesCoexist(org, wall, door) || !phasesCoexist(org, wall, duct))
    return unknown("The door, host wall and duct must exist in the same construction phase.");
  const line = hostLineOf(wall, e), level = elementLevel(e, wall);
  if (!line || !level || level.id !== duct.levelId) return unknown("Use a wall and duct on the same level.");
  const value = (key: string) => elementTypeValue(e, door, "architecture.sectional_" + key);
  const sections = value("section_count"), radius = value("track_radius_mm"), lift = value("high_lift_mm");
  if (value("lift_type") !== "high_lift" || typeof sections !== "number" || !Number.isInteger(sections)
    || sections < 1 || sections > 6 || typeof radius !== "number" || typeof lift !== "number"
    || ![radius, lift, door.width, door.height, line.widthMm].every(v => Number.isFinite(v) && v > 0)
    || door.height / sections <= track.panelGapMm) return unknown("Supply a high-lift track radius, lift and one to six sections.");
  const backroom = elementTypeValue(e, door, "architecture.keep_out_backroom_mm");
  const requiredReturn = track.minimumReturnMm(door.height, radius);
  if (typeof backroom !== "number" || !Number.isFinite(backroom) || !Number.isFinite(requiredReturn)
    || requiredReturn <= 0 || backroom < requiredReturn)
    return unknown("Verify the modeled backroom covers the track bend and full horizontal return.");
  const dx = line.end.x - line.start.x, dy = line.end.y - line.start.y, length = Math.hypot(dx, dy);
  const across = openingFillOffsetMm(door) ?? 0;
  const side = door.values?.["host.side"] === -1 ? -1 : 1;
  const { start: a, end: b, size } = duct;
  if (!(length > 0) || a.z !== b.z || (b.x - a.x) * dy !== (b.y - a.y) * dx)
    return unknown("Use a horizontal segment parallel to the door wall.");
  const x = (a.x + b.x) / 2 - line.start.x, y = (a.y + b.y) / 2 - line.start.y;
  const base = wallBaseAtMm(wall, door.offset), sill = openingSillMm(door, e);
  if (!Number.isFinite(hypotheticalRaiseMm) || hypotheticalRaiseMm < 0 || hypotheticalRaiseMm > 100_000_000)
    return unknown("Supply a finite duct rise from 0 to 100,000,000 mm.");
  const center = a.z + hypotheticalRaiseMm;
  const z = center - base - sill;
  const span = Math.hypot(b.x - a.x, b.y - a.y);
  if (![span, size.width, size.height].every(v => Number.isFinite(v) && v > 0)
    || ![x, y, z, length, door.offset].every(Number.isFinite)) return unknown("Check the duct dimensions and wall placement.");
  const obstacle: Body3 = { id: "duct", frame: -1, shape: { kind: "box",
    center: [((x * dx + y * dy) / length - door.offset) / 1000, side * ((y * dx - x * dy) / length - across) / 1000, z / 1000],
    half: [span / 2000, size.width / 2000, size.height / 2000] } };
  const spec = { openingWidthMm: door.width, openingHeightMm: door.height, sections, trackRadiusMm: radius,
    highLiftMm: lift, horizontalRunMm: door.height, trackLineYMm: line.widthMm / 2 + track.rollerInsetMm,
    panelThicknessMm, rollerToPanelFaceMm, panelGapMm: track.panelGapMm };
  basis.envelope = sectionalEnvelope(spec, a.z, size.height, base, sill, hypotheticalRaiseMm);
  const phases = sectionalPhases(spec);
  basis.phasesTotal = phases.length;
  // This is a sufficient bound for every interval, including all joins. A zero
  // gap rules out penetration but cannot certify strict separation.
  if (basis.envelope && basis.envelope.verticalGapLowerBoundMm >= 0) {
    basis.evidence = "height_bound";
    basis.phasesChecked = phases.length;
    if (basis.envelope.verticalGapLowerBoundMm > 0) return { ...basis, state: "separated", contact: null,
      reason: "The continuous height bound covers every phase. The duct stays strictly above the ideal panel sweep." };
    unresolvedPhases.push(...phases.map((_, i) => i + 1));
    return unknown("The height bound reaches the duct. A zero gap cannot prove separation.");
  }
  // A point can witness a collision, never a clear interval. Replay against all
  // panels at each phase midpoint before attempting the full interval search.
  // If it hits, keep every partially visited phase unresolved in the receipt.
  for (const probe of search === "quick" ? [true, false] : [false]) {
    basis.evidence = probe ? "point" : "interval";
    basis.phasesChecked = 0;
    unresolvedPhases.length = 0;
    for (const [i, phase] of phases.entries()) {
      const mid = (phase.sTop[0] + phase.sTop[1]) / 2;
      const request = sectionalGraphRequest(spec, phase, { ...(probe ? { range: [mid, mid] as const } : {}), fromSection: 1, obstacles: [obstacle], maxDepth: 18, maxLeaves: 400 });
      // Replay plain wire data in the receiving realm, against the original question.
      const result = auditGraph(JSON.parse(JSON.stringify(solveGraph(request))), request);
      basis.phasesChecked++;
      if (result.status !== "ok" || result.unpaired.length || request.graph.pairs.length !== sections)
        return unknown("Could not replay the complete panel and duct comparison.");
      const hit = result.hit === null ? undefined : result.cells[result.hit];
      if (probe || result.open.length || (hit && hit.outcome !== "contact")) unresolvedPhases.push(i + 1);
      if (hit?.outcome === "contact" && hit.pair !== null) {
        const pair = request.graph.pairs[hit.pair];
        const panel = pair && request.graph.bodies[pair[0]]?.id;
        const band = hit.drivers[0];
        if (!panel || !band) return unknown("The contact has no matching panel or travel band.");
        const [lo, hi] = phase.sTop, [start, end] = phase.travel;
        const travel = (s: number) => start + (s - lo) * (end - start) / (hi - lo);
        return { ...basis, state: "blocked", reason: probe
            ? "Contact at one replayed midpoint. Earlier motion remains unresolved. Choose detailed search for interval checks."
            : "Contact within this interval. Earlier travel may be unresolved.",
          contact: { phase: i + 1, panel, travelBand: [travel(band[0]), travel(band[1])] } };
      }
    }
  }
  return unknown(unresolvedPhases.length ? "Some phase checks remain unresolved."
    : "No witnessed contact. The height bound does not establish separation over the entire motion.");
}
