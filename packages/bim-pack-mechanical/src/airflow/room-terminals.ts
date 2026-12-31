// SPDX-License-Identifier: Apache-2.0
import {
  spaceMeasure, spacesOnLevel, clipPolygonToConvex, elementsOfKind, isLiveElement, isPlaced, pointInPolygon,
  signedPolygonArea, spaceOutlines, type ModelState,
} from "@permitzip/bim-kernel";
import { to } from "@permitzip/bim-units";
import type { MechanicalPackRead } from "../agent-tools";
import { resolveAirTerminalFlow } from "../air-terminal-flow";
import { carriesAir } from "../kinds";
import { deriveRoomHVAC, type RoomHVACResult } from "./room-hvac";
import { extractRoomShell, roomLocalMToModelMm } from "./room-shell";
import { matchCeilingTerminalFace } from "./terminal-face";

export type { RoomHVACResult } from "./room-hvac";

export interface RoomTerminalFace {
  readonly id: string;
  readonly connectorId: string;
  readonly typeId: string;
  readonly surfaceId: string;
  readonly kind: "supply" | "return" | "exhaust";
  readonly patch: "zMax";
  readonly flowM3s: number;
  readonly flowSource: string;
  /** Nominal contact in metres from the minimum corner of the room, in model X,Y order. */
  readonly fromM: readonly [number, number];
  readonly toM: readonly [number, number];
}
export interface RoomTerminalsResult {
  readonly refused?: string;
  readonly mapping?: {
    readonly spaceId: string;
    readonly revision: number;
    readonly faces: readonly RoomTerminalFace[];
    readonly issues: readonly string[];
    readonly supplyM3s: number;
    readonly outletM3s: number;
  };
}

/** Ceiling contact establishes location and ownership. Resolve effective openings and supply temperature separately. */
export function roomTerminals(model: ModelState, spaceId: string): RoomTerminalsResult {
  const target = extractRoomShell(model, spaceId);
  const { shell } = target;
  if (!target.usable || !shell?.levelId || !shell.watertight) {
    return { refused: "Check the room shell and level. " + target.issues.slice(0, 3).map(i => i.message).join(" ") };
  }
  const { elements } = model;
  const space = elements[spaceId], level = elements[shell.levelId];
  if (space?.kind !== "space" || level?.kind !== "level") return { refused: "Select a space on a model level." };
  const outlines = spaceOutlines(elements, space);
  // Both drawn and wall-bounded rooms may own the plate. Shortlist by indexed extents once.
  const targetBox = spaceMeasure(elements, space.id)?.box;
  if (!targetBox) return { refused: "Check the selected room outline." };
  const nearby = spacesOnLevel(elements, shell.levelId).filter(other => {
    if (other.id === spaceId || other.phaseDemolished || !isLiveElement(other)) return false;
    const box = spaceMeasure(elements, other.id)?.box;
    return box && box.minX <= targetBox.maxX && box.maxX >= targetBox.minX &&
      box.minY <= targetBox.maxY && box.maxY >= targetBox.minY;
  }).flatMap(other => spaceOutlines(elements, other));
  const points = shell.surfaces.flatMap(s => s.verticesM);
  const x0 = Math.min(...points.map(p => p[0]));
  const y0 = Math.min(...points.map(p => p[1]));
  const faces: RoomTerminalFace[] = [];
  const issues: string[] = [];
  let supplyM3s = 0, outletM3s = 0;
  for (const part of elementsOfKind(elements, "part", "terminal")) {
    if (!isLiveElement(part) || part.phaseDemolished) continue;
    if (faces.length + issues.length > 24) return { refused: "Review at most 24 air terminals in one room." };
    if (part.kind === "terminal") {
      if (carriesAir(part) && (!part.partition?.level || [level.name, level.id].includes(part.partition.level)) &&
          outlines.some(r => pointInPolygon(part.position, r))) {
        issues.push(part.id + " has no physical face. Verify its level and use a placed ceiling terminal.");
      }
      continue;
    }
    if (part.levelId !== shell.levelId || !isPlaced(part)) continue;
    const type = elements[part.typeId];
    if (type?.kind === "part_type" && isLiveElement(type) && type.definition.category !== "air_terminal") continue;
    const match = matchCeilingTerminalFace(elements, part.id, [target]);
    if (match.status !== "matched") {
      if ((match.status === "blocked" && match.issue.surfaceIds.length) || outlines.some(r => pointInPolygon(part.position, r))) {
        issues.push(part.id + " " + (match.status === "blocked" ? match.issue.message : "Check the terminal height against the room ceiling."));
      }
      continue;
    }
    const { verticesM, surfaceId, connectorId } = match.face;
    const corners = verticesM.map(p => {
      const [x, y] = roomLocalMToModelMm(shell.originM, p);
      return { x, y };
    }).reverse();
    const overlaps = nearby.some(r => Math.abs(signedPolygonArea(clipPolygonToConvex(r, corners))) > 1);
    if (overlaps) {
      issues.push(part.id + " touches more than one room. Check the ceiling and space boundaries.");
      continue;
    }
    const x = verticesM.map(p => p[0] - x0), y = verticesM.map(p => p[1] - y0);
    const fromM: [number, number] = [Math.min(...x), Math.min(...y)];
    const toM: [number, number] = [Math.max(...x), Math.max(...y)];
    if (verticesM.some(([px,py]) => Math.min(Math.abs(px - x0 - fromM[0]), Math.abs(px - x0 - toM[0])) > 1e-8 ||
        Math.min(Math.abs(py - y0 - fromM[1]), Math.abs(py - y0 - toM[1])) > 1e-8)) {
      issues.push(part.id + " is rotated. Align the plate edges to the model axes.");
      continue;
    }
    const other = faces.find(f => f.fromM[0] < toM[0]-1e-8 && f.toM[0] > fromM[0]+1e-8 &&
      f.fromM[1] < toM[1]-1e-8 && f.toM[1] > fromM[1]+1e-8);
    if (other) issues.push(part.id + " overlaps " + other.id + ". Separate the ceiling plates.");
    const resolved = resolveAirTerminalFlow(elements, part.id);
    const neck = resolved.connectors[0];
    const role = neck?.role;
    const kind = role === "supply_air" ? "supply" : role === "return_air" ? "return" : role === "exhaust_air" ? "exhaust" : null;
    if (!resolved.usable || !kind || !neck?.flowM3s || !neck.flowSource || neck.connectorId !== connectorId || resolved.connectors.length !== 1) {
      issues.push(part.id + " Check the service and positive airflow on its neck. " + (resolved.issues[0]?.message ?? ""));
      continue;
    }
    const flowM3s = to(neck.flowM3s, "m3/s");
    if (kind === "supply") supplyM3s += flowM3s;
    else outletM3s += flowM3s;
    faces.push({ id: part.id, typeId: part.typeId, connectorId, surfaceId, kind, patch: "zMax", fromM, toM,
      flowM3s, flowSource: neck.flowSource });
  }
  if (faces.length + issues.length > 24) return { refused: "Review at most 24 air terminals in one room." };
  if (!supplyM3s || !outletM3s || Math.abs(supplyM3s - outletM3s) > 1e-10) {
    issues.push("Balance supply against return and exhaust before requesting a coupled run.");
  }
  faces.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { mapping: { spaceId, revision: model.revision, faces, issues: issues.sort(), supplyM3s, outletM3s } };
}

/** Project-only CFD inputs. A partial model cannot establish ownership or service. */
export function roomHVAC(model: ModelState, spaceId: string): RoomHVACResult {
  return deriveRoomHVAC(model, roomTerminals(model, spaceId));
}

export const roomTerminalsRead: MechanicalPackRead = {
  id: "mechanical.room-terminals", label: "Review BIM air terminals for room CFD",
  run(model, input, scope) {
    if (!scope?.complete) return { refused: "Use reads.all on the complete model." };
    if (!input || typeof input !== "object" || !("spaceId" in input) || typeof input.spaceId !== "string") {
      return { refused: "Supply the space ID." };
    }
    const result = roomTerminals(model, input.spaceId);
    return { ...result, hvac: deriveRoomHVAC(model, result) };
  },
};
