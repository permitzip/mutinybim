// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import {
  asElementId, draftElements, finish, guard, refuse, TrackedReader, wallFaceFrame,
  type BimElement, type ElementKindItem, type Wall,
} from "@permitzip/bim-kernel";
import type { PackCommandDef } from "@permitzip/bim-pack/runtime";
import { decodeFeatureLineRecord, type FeatureLine } from "./feature-lines";
import { GRADING_SURFACE_KIND } from "./surfaces";

export const TERRAIN_WALL_CONTACT_KIND = "civil.terrain_wall_contact";
export const CREATE_TERRAIN_WALL_CONTACT = "civil.create_terrain_wall_contact";

const id = z.string().trim().min(1).max(200);
const contactFields = {
  id, wallId: id, wallSide: z.enum(["left", "right"]), terrainId: id,
  fromMm: z.number().finite().nonnegative(), toMm: z.number().finite().positive(),
  gradeLineId: id.optional(),
};
const recordSchema = z.object({ kind: z.literal(TERRAIN_WALL_CONTACT_KIND), ...contactFields });
const commandSchema = z.object({ type: z.literal(CREATE_TERRAIN_WALL_CONTACT), ...contactFields }).strict();

export type TerrainWallContact = Omit<z.output<typeof recordSchema>, "kind">;

export function readTerrainWallContact(record: object): TerrainWallContact | null {
  const result = recordSchema.safeParse(record);
  return result.success && result.data.toMm > result.data.fromMm ? result.data : null;
}

/** Stations along the wall axis with model elevations on its selected face. */
export function terrainWallGradeProfile(line: FeatureLine, wall: Wall, contact: TerrainWallContact):
    readonly { stationMm: number; elevationMm: number }[] | null {
  // Offsets and daylight lines can store sampled terrain elevations as plain numbers.
  if (line.closed || line.vertices.length < 2 || line.parentFeatureLineId || line.targetSurfaceId) return null;
  const { position, normal, tangent } = wallFaceFrame(wall, 0, contact.wallSide === "left" ? 1 : -1);
  // Wall-face plan coordinates are rounded to 0.001 mm by the kernel.
  const epsilonMm = 0.002;
  const profile: { stationMm: number; elevationMm: number }[] = [];
  for (const vertex of line.vertices) {
    if (vertex.elevationMm === undefined || vertex.relativeToSurfaceId !== undefined) return null;
    const dx = vertex.xMm - position.x;
    const dy = vertex.yMm - position.y;
    if (Math.abs(dx * normal.x + dy * normal.y) > epsilonMm) return null;
    profile.push({ stationMm: dx * tangent.x + dy * tangent.y, elevationMm: vertex.elevationMm });
  }
  if (profile[0]!.stationMm > profile[profile.length - 1]!.stationMm) profile.reverse();
  if (profile.some((p, i) => i > 0 && p.stationMm <= profile[i - 1]!.stationMm)) return null;
  const first = profile[0]!, last = profile[profile.length - 1]!;
  if (first.stationMm > contact.fromMm + epsilonMm || last.stationMm < contact.toMm - epsilonMm) return null;
  first.stationMm = Math.min(first.stationMm, contact.fromMm);
  last.stationMm = Math.max(last.stationMm, contact.toMm);
  return profile;
}

export const TERRAIN_WALL_CONTACT_KIND_ROW: ElementKindItem = {
  kind: TERRAIN_WALL_CONTACT_KIND,
  label: "Terrain contact at a wall face",
  nature: "intent",
  upgrade: { newForOlderPeers: true },
  read: record => readTerrainWallContact(record)
    ? { ok: true }
    : { ok: false, reason: "A terrain contact needs a wall face, a terrain surface and an ordered stretch along the wall." },
};

export const CREATE_TERRAIN_WALL_CONTACT_COMMAND: PackCommandDef = {
  type: CREATE_TERRAIN_WALL_CONTACT,
  schema: commandSchema,
  execute(model, command) {
    return guard(() => {
      const parsed = commandSchema.safeParse(command);
      if (!parsed.success) refuse("invalid_value", "Give a wall face, terrain surface and start and end stations in millimetres.");
      const { type: _type, ...contact } = parsed.data;
      const reader = new TrackedReader(model);
      const contactId = asElementId(contact.id);
      if (reader.find(contactId)) refuse("already_exists", `Element ${contactId} already exists. Choose another contact ID.`, [contactId]);
      const wall = reader.get(asElementId(contact.wallId));
      if (wall.kind !== "wall") refuse("wrong_kind", "Choose a wall for this terrain contact.", [wall.id]);
      if (wall.placement?.kind === "path") refuse("unsupported_geometry", "Choose a straight wall for this terrain contact.", [wall.id]);
      const terrain = reader.get(asElementId(contact.terrainId));
      if (String(terrain.kind) !== GRADING_SURFACE_KIND) refuse("wrong_kind", "Choose a civil grading surface for this wall.", [terrain.id]);
      const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
      if (!(length > 0 && wall.thickness > 0 && contact.fromMm < contact.toMm && contact.toMm <= length)) {
        refuse("invalid_value", "Choose start and end stations in order, within the length of the wall.", [wall.id]);
      }
      if (contact.gradeLineId !== undefined) {
        const grade = reader.get(asElementId(contact.gradeLineId));
        const decoded = decodeFeatureLineRecord(grade);
        if (!decoded.ok || !terrainWallGradeProfile(decoded.featureLine, wall, contact)) {
          refuse("invalid_value", "Choose an open design line with independent elevations along the selected wall face, covering the whole contact stretch.", [grade.id, wall.id]);
        }
      }

      const working = draftElements(model.elements);
      const record = {
        ...contact, kind: TERRAIN_WALL_CONTACT_KIND, id: contactId, version: 0, authoredRev: {},
        ...(wall.partition && { partition: wall.partition }),
      };
      working[contactId] = record as unknown as BimElement;
      return finish(reader, working, [contactId], [], () => [], {
        summary: [`Marked a stretch of the ${contact.wallSide} face of wall ${wall.id} for contact with terrain ${terrain.id}.`],
      });
    });
  },
};
