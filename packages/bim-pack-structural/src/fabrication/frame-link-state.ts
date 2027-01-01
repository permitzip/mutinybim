// SPDX-License-Identifier: Apache-2.0
import type { CoreConnection, CoreProfile } from "./core.js";
import type { ExpectedLink } from "./frame-link";
import { coreProfile } from "./frame-profile";

/** What each kind of connection is to the copied code: every setting by name, with shapes this job does not cover switched off. */
export function linkConnections(links: readonly ExpectedLink[], plates: readonly CoreConnection[]): readonly CoreConnection[] {
  const made = links.map((l): CoreConnection => {
    const { spec: s, members: [a, b] } = l, at = { id: l.key, beam: a, end: l.key.endsWith(":start") ? "start" as const : "end" as const, column: b }, bolts = { boltD: s.boltDiameter, hole: s.holeDiameter, grade: s.boltGrade, allowance: 0 };
    if (s.kind === "end_plate") return { ...at, type: "endplate", params: {
      ...bolts, tp: s.plateThickness, width: s.plateWidth, extTop: s.plateAboveBeam, extBottom: s.plateHeight - l.beamDepth - s.plateAboveBeam, rows: s.boltRows, pitch: s.boltPitch, gauge: s.boltGauge, boltL: s.boltLength, weld: s.weldSize, plateGrade: s.plateGrade, mid: 0,
      cstSides: 0, cstT: 0, cstWidth: 0, cstClip: 0, cstWeld: 0, haunchD: 0, haunchL: 0, haunchTw: 0, haunchTf: 0, haunchBf: 0, fJoint: 0,
    } };
    if (s.kind === "clip_angles") return { ...at, type: "clipangle", params: {
      ...bolts, angle: s.angle.name, sides: 2, legs: s.angle.legOnBeam >= s.angle.legOnSupport ? 0 : 1, rows: s.boltRows, pitch: s.boltPitch, edge: s.boltVerticalEdge, ev: evOf(l), gap: s.beamEndGap, gWeb: s.beamBoltsFromSupport, gCol: s.supportBoltsFromWeb, boltLw: s.beamBoltLength, boltLc: s.supportBoltLength,
      webWeld: 0, colWeld: 0, weld: 0, plateGrade: s.angleGrade, seat: 0, seatAngle: "", seatLen: 0, seatRows: 0, seatGauge: 0, seatG: 0, topAngle: "", topLen: 0, seatStiff: 0, seatStT: 0, seatStWeld: 0, slotCol: 0, slotUp: 0,
    } };
    if (s.kind === "splice_plates") return { id: l.key, type: "splice", a, aEnd: l.key.endsWith(":start:splice") ? "start" : "end", b, params: {
      ...bolts, jointGap: s.endGap, plateGrade: s.plateGrade, loose: 1, flangeT: s.flangePlateThickness, flangeW: s.flangePlateWidth, flangeRows: s.flangeBoltRows, flangePitch: s.flangeBoltPitch, flangeGauge: s.flangeBoltGauge, flangeEdge: s.flangeBoltEdge, boltLf: s.flangeBoltLength,
      webT: s.webPlateThickness, webRows: s.webBoltRows, webCols: s.webBoltColumns, webPitch: s.webBoltPitch, webPitchX: s.webBoltColumnPitch, webEdge: s.webBoltEdge, webH: s.webPlateHeight, boltLw: s.webBoltLength,
    } };
    // The plate at the web is the single plate of the same joint, so its settings go in with these.
    const web = plates.find((c) => c.id === l.key);
    return { ...at, type: "moment", params: {
      ...web?.params, fpT: s.plateThickness, fpW: s.plateWidth, fpD: s.boltDiameter, fpHole: s.holeDiameter, fpGrade: s.boltGrade, fpRows: s.boltRows, fpPitch: s.boltPitch, fpGauge: s.boltGauge, fpFirst: s.firstBoltFromBeamEnd, fpEdge: s.boltEndEdge, fpL: s.boltLength, fpWeld: s.weldSize,
      fpClip: 0, fpJoint: 0, fpBevel: 0, fpRoot: 0, fpBack: 0, fpDepth: 0, fpThroat: 0, fpDouble: 0, slotCol: 0, slotSeat: 0,
    } };
  });
  const own = new Set(links.map((l) => l.key));
  return [...plates.filter((c) => !own.has(c.id)), ...made];
}

/** The copied code places clip angles from the middle of the beam's depth. */
function evOf(l: ExpectedLink): number {
  const s = l.spec;
  return s.kind === "clip_angles" ? l.beamDepth / 2 - s.angleTopBelowBeamTop - s.angleLength / 2 : 0;
}

/** Sections of parts the connections themselves state. */
export const linkProfiles = (links: readonly ExpectedLink[]): readonly CoreProfile[] => links.flatMap((l) => l.parts.flatMap((p) => (p.section ? [coreProfile(p.section)] : [])));
