import type { Mat4Tuple, Vec3Tuple } from "@permitzip/bim-geometry";
import type { PartTypeDefinition } from "../parts";
import type { ParamValue } from "../types";
import { partBodyPoses } from "./engine";
import { gripFromShape } from "./grip-shape";
import type { PartGrip } from "./grips";
import type { PartInteraction } from "./interactions";
import { applyMat4, mulMat4 } from "./mat4";

/** What a hand takes hold of when a person uses a part: a body, and the grip in the part's frame as drawn. It moves with the body. */
export interface InteractionGrip {
  readonly body: string;
  readonly grip: PartGrip;
}

/** Undo a rigid move. */
function undo(m: Mat4Tuple): Mat4Tuple {
  const at = (row: number) => -((m[row * 4] ?? 0) * m[12] + (m[row * 4 + 1] ?? 0) * m[13] + (m[row * 4 + 2] ?? 0) * m[14]);
  return [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, at(0), at(1), at(2), 1];
}

/**
 * How a hand uses an interaction that takes the part from the values it has to
 * `next`: as the part says, or as the shape of what moves suggests. `eye` and
 * `facing` are the person's, in the part's own frame (millimetres). No solid
 * is built for it. Null when nothing it moves can be held.
 */
export function interactionGrip(
  def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>>, interaction: PartInteraction, next: Readonly<Record<string, ParamValue>>,
  eye: Vec3Tuple, facing?: Vec3Tuple,
): InteractionGrip | null {
  const now = partBodyPoses(def, values);
  const after = new Map(partBodyPoses(def, { ...values, ...next }).map((body) => [body.id, body.transform]));
  let found: { readonly body: (typeof now)[number]; readonly back: Mat4Tuple; readonly travel: Mat4Tuple } | null = null;
  let furthest = -1;
  for (const body of now) {
    const to = after.get(body.id);
    const [box] = body.drawnBounds;
    if (!to || !box || (interaction.body !== undefined && body.id !== interaction.body)) continue;
    const back = undo(body.transform);
    const travel = mulMat4(back, to);
    const far = Math.max(...body.drawnBounds.map(({ min, max }) => {
      const middle: Vec3Tuple = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
      const gone = applyMat4(travel, middle);
      return Math.hypot(gone[0] - middle[0], gone[1] - middle[1], gone[2] - middle[2]);
    }));
    if (far <= furthest) continue;
    furthest = far;
    found = { body, back, travel };
  }
  if (!found) return null;
  const { body, back, travel } = found;
  const inBody = (p: Vec3Tuple) => applyMat4(back, p);
  const grip = interaction.grip ?? gripFromShape({ pieces: body.drawnBounds, travel, eye: inBody(eye), ...(facing ? { facing: inBody(facing) } : {}) });
  return grip && { body: body.id, grip };
}
