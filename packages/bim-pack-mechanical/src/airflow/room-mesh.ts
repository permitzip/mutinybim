// SPDX-License-Identifier: Apache-2.0
import { activeClassRegistry, classSolidsOf, asElementId, computeAnalysisInputFingerprint, type ModelState } from "@permitzip/bim-kernel";
import { extractRoomShell } from "./room-shell";
export interface RoomMeshSpec {
  readonly spaceId: string;
  readonly maxCellM: number;
  readonly maxCells: number;
}
export interface RoomMeshResult {
  readonly openingMotion?: readonly { elementId: string; operation: string | null }[];
  readonly refused?: string;
  readonly mesh?: {
    readonly spaceId: string;
    readonly originM: readonly number[];
    readonly dimensionsM: readonly number[];
    readonly counts: readonly number[];
    readonly cells: number;
    readonly blockMeshDict: string;
  };
}

/** Use the active pack's actual display body, including instance and type
 * overrides. A travel interval cannot supply its own hinge or moving body. */
function motions(model: ModelState, id: string) {
  const el = model.elements[id];
  if (el?.kind !== "opening") return [];
  const parts = classSolidsOf(el, { elements: model.elements, floorMm: 0 }, activeClassRegistry());
  return parts?.flatMap(p => p.openMotion ? [p.openMotion] : []) ?? [];
}

export function roomMesh(model: ModelState, spec: RoomMeshSpec): RoomMeshResult {
  const { shell, usable, issues } = extractRoomShell(model, spec.spaceId);
  if (!shell || !usable || !shell.watertight || !shell.isConvex || shell.excludedVoidAreaM2 ||
      shell.surfaces.some(s => s.subSurfaces.some(f => f.role === "open") || s.roofedOpenings?.length)) {
    return { refused: "Select a sealed convex space. " + issues.map(i => i.message).join(" ") };
  }
  const points = shell.surfaces.flatMap(s => s.verticesM);
  const low = shell.originM.map((_,i) => Math.min(...points.map(p => p[i] ?? NaN)));
  const dimensions = low.map((v,i) => Math.max(...points.map(p => p[i] ?? NaN)) - v);
  // Closed convex solid contained in its AABB with equal volume. Filled glazing remains a wall.
  const volume = dimensions.reduce((a,b) => a * b, 1);
  if (Math.abs(volume - shell.volumeM3) > 1e-8 * volume ||
      shell.surfaces.some(s => !s.normal.some(n => Math.abs(n) > 1 - 1e-10))) {
    return { refused: "Select an axis-aligned rectangular room. The bounding box would change the air volume." };
  }
  const result = boxMesh(spec, shell.originM.map((v,i) => v + (low[i] ?? NaN)), dimensions);
  const openingMotion = shell.surfaces.flatMap(s => s.subSurfaces.map(({elementId}) => {
    const kinds = new Set(motions(model,elementId).map(m => "shiftMm" in m ? (m.shiftMm.z ? "lift" : "slide")
      : m.foldTowardMm ? "fold" : "swing"));
    return { elementId, operation: [...kinds].join("/") || null };
  }));
  return openingMotion.length ? { ...result, openingMotion } : result;
}

/** OpenFOAM Foundation v14 User Guide, blockMesh. xMin/xMax are whole-face test patches. */
export function boxMesh(spec: RoomMeshSpec, originM: number[], dimensionsM: number[]): RoomMeshResult {
  const { spaceId, maxCellM, maxCells } = spec;
  if (dimensionsM.length !== 3 || !dimensionsM.every(n => Number.isFinite(n) && n > 0) ||
      originM.length !== 3 || !originM.every(Number.isFinite) || !Number.isFinite(maxCellM) || maxCellM <= 0 ||
      !Number.isInteger(maxCells) || maxCells < 8 || maxCells > 2000000) return { refused: "Check dimensions and a budget of 8 to 2 million cells." };
  const counts = dimensionsM.map(d => Math.max(2, Math.ceil(d / maxCellM)));
  const cells = counts.reduce((a,b) => a * b, 1);
  if (cells > maxCells) return { refused: "Increase cell width or review the mesh budget." };
  const [x,y,z] = dimensionsM;
  const vertices = [[0,0,0],[x,0,0],[x,y,0],[0,y,0],[0,0,z],[x,0,z],[x,y,z],[0,y,z]];
  const faces = ["0 4 7 3","1 2 6 5","0 1 5 4","3 7 6 2","0 3 2 1","4 5 6 7"];
  const blockMeshDict = [
    "FoamFile { version 2.0; format ascii; class dictionary; object blockMeshDict; }",
    "scale 1;", "vertices (", ...vertices.map(v => "(" + v.join(" ") + ")"), ");",
    "blocks (hex (0 1 2 3 4 5 6 7) (" + counts.join(" ") + ") simpleGrading (1 1 1));",
    "boundary (",
    ...["xMin","xMax","yMin","yMax","zMin","zMax"].map((name,i) =>
      name + " { type " + (i < 2 ? "patch" : "wall") + "; faces ((" + faces[i] + ")); }"),
    ");", "",
  ].join("\n");
  return { mesh: { spaceId, originM, dimensionsM, counts, cells, blockMeshDict } };
}
import type { MechanicalPackRead } from "../agent-tools";

export const roomMeshRead: MechanicalPackRead = {
  id: "mechanical.room-mesh", label: "Generate a structured mesh for a rectangular room",
  run(model, input, scope) {
    if (!scope?.complete) return { refused: "Use reads.all on the complete model." };
    try {
      return roomMesh(model, input as RoomMeshSpec);
    } catch (error) {
      return { refused: error instanceof Error ? error.message : "Check the room case inputs." };
    }
  },
};

/** Tie a released field to this model's actual room. Reuse the solver's box
 * eligibility checks, including missing boundaries and concavity refusals.
 * A coarse preflight here only checks extents, never resamples the field. */
export function roomFieldBinding(model: ModelState, field: {
  modelId: string; revision: number; spaceId: string;
  frames?: readonly { terminals?: readonly {
    openingId?: string; travel?: number; patch: string; fromM: readonly number[]; toM: readonly number[]; band?: string;
  }[] }[];
  originM: readonly number[]; widths: readonly (readonly number[])[];
}): string {
  const { spaceId, originM, widths } = field;
  if (field.modelId !== model.modelId || field.revision !== model.revision) {
    throw Error("Select the model and revision used for this run.");
  }
  const { mesh } = roomMesh(model, { spaceId, maxCellM: 100, maxCells: 50000 });
  if (!mesh || widths.length !== 3 || originM.length !== 3 ||
    mesh.originM.some((x,i) => !(Math.abs(x - (originM[i] ?? NaN)) <= 1e-7)) ||
    mesh.dimensionsM.some((x,i) => !(Math.abs(x - (widths[i]?.reduce((s,v) => s+v,0) ?? NaN)) <= 1e-7))) {
    throw Error("The solved region does not fit this room. Check its location and dimensions.");
  }
  const { shell } = extractRoomShell(model, spaceId);
  const moving = field.frames?.[0]?.terminals?.filter(p => p.travel !== undefined && p.band === "low") ?? [];
  const ids = [asElementId(spaceId)];
  const hardware = moving.map(p => {
    const surface = shell?.surfaces.find(s => s.subSurfaces.some(f => f.elementId === p.openingId));
    const fill = surface?.subSurfaces.find(f => f.elementId === p.openingId);
    if (!shell || !surface || !fill) throw Error("Moving opening is outside the selected room.");
    const axis = surface.normal.findIndex(n => Math.abs(n) > 1 - 1e-10);
    const patch = (axis === 0 ? "x" : "y") + ((surface.normal[axis] ?? 0) > 0 ? "Max" : "Min");
    const extent = [1-axis,2].map(d => {
      const values = fill.verticesM.map(v => (v[d] ?? NaN) + (shell.originM[d] ?? NaN) - (originM[d] ?? NaN));
      return [Math.min(...values),Math.max(...values)] as const;
    });
    const body = motions(model,fill.elementId);
    if (!body.length || patch !== p.patch || extent.some(([lo,hi],i) =>
      !(Math.abs((p.fromM[i] ?? NaN) - lo) <= 1e-7 && Math.abs((p.toM[i] ?? NaN) - (i ? (lo+hi)/2 : hi)) <= 1e-7))) {
      throw Error("Check opening motion and location against the model.");
    }
    ids.push(asElementId(fill.elementId));
    return body;
  });
  return computeAnalysisInputFingerprint(model, ids, { shell, ...(moving.length && { hardware }) });
}
