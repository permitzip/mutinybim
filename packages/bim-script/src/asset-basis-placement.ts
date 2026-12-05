// SPDX-License-Identifier: Apache-2.0
import { round, roundVec, type GeneratedAssetBasis } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import { units } from "./define";
import { parts } from "./kit-parts";
import { onWorking } from "./working";

type Member = GeneratedAssetBasis["members"][number];
const partIdFor = (id: string) => `asset-candidate:${id}`;
const typeIdFor = (id: string) => `asset-candidate-type:${id}`;

function placement(member: Member, levelId: string, levelElevationMm: number) {
  const { a, b, section } = member;
  if (!section) throw new ScriptRunError("Review the member section before placing a candidate body.");
  const vertical = member.runMm === 0;
  const dx = b.x - a.x, dy = b.y - a.y, rise = b.z - a.z;
  const run = vertical ? 0 : Math.hypot(dx, dy), length = Math.hypot(dx, dy, rise);
  const position = roundVec(a);
  const rawYaw = vertical ? 0 : Math.atan2(dy, dx) * 180 / Math.PI;
  // Match the native part command's stored orientation and insertion precision.
  const storedYaw = round(((rawYaw % 360) + 360) % 360, 6);
  const rotationDeg = storedYaw === 360 ? 0 : storedYaw;
  const rad = rotationDeg * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
  const offsetMm = round(a.z - levelElevationMm);
  const ox = a.x - position.x, oy = a.y - position.y;
  // Include the insertion residual before the builder quantizes the body to 0.001 mm.
  const u = c * ox + s * oy, across = -s * ox + c * oy, v = a.z - (levelElevationMm + offsetMm);
  const width = section.widthMm / 2, depth = section.depthMm / 2;

  // A side profile uses local X/Z. Horizontal/inclined sections use width along
  // local Y and depth normal to the axis in X/Z. Plumb sections instead use
  // width along local X and depth along local Y, matching the candidate frame.
  const deepU = -rise / length * depth, deepV = run / length * depth;
  const profile: ReadonlyArray<readonly [number, number]> = vertical ? [
    [-width, Math.min(0, rise)], [width, Math.min(0, rise)], [width, Math.max(0, rise)], [-width, Math.max(0, rise)],
  ] : [
    [-deepU, -deepV], [run - deepU, rise - deepV], [run + deepU, rise + deepV], [deepU, deepV],
  ];
  const halfExtrusion = vertical ? depth : width;
  const definition = parts.part("Asset basis candidate", { category: "generic", type: member.label })
    .extrude(parts.polygon(profile.map(([x, z]) => [units.mm(u + x), units.mm(v + z)])), {
      on: "side", from: units.mm(across - halfExtrusion), to: units.mm(across + halfExtrusion), id: "candidate",
    }).build();

  return { type: "place_part" as const, partId: partIdFor(member.id), typeId: typeIdFor(member.id), partType: definition,
    levelId, position, offsetMm, rotationDeg };
}

/** Place only reviewed nonprovisional rectangular candidates onto one existing level. */
export function placeAssetMembers(ctx: ScriptContext, proof: GeneratedAssetBasis, levelId: string): { placed: string[]; referenceOnly: string[] } {
  ctx.model.get(levelId);
  const candidates = proof.members.filter((member) => member.reference.state === "specified" && member.geometry !== null && member.section !== null);
  const candidateIds = new Set(candidates.map(({ id }) => id));
  const referenceOnly = proof.members.filter(({ id }) => !candidateIds.has(id)).map(({ id }) => id);
  const commands = onWorking(ctx, "placeAssetMembers", (model) => {
    const level = model.elements[levelId];
    if (level?.kind !== "level") throw new ScriptRunError("Choose one existing level for the candidate members.");
    const occupied = candidates.find(({ id }) => model.elements[partIdFor(id)] !== undefined || model.elements[typeIdFor(id)] !== undefined);
    if (occupied) throw new ScriptRunError(`Candidate ${occupied.id} already has a placement or part type. This only creates fresh candidates.`);
    return candidates.map((member) => placement(member, levelId, level.elevationMm));
  });
  for (const command of commands) ctx.edit(command);
  return { placed: commands.map(({ partId }) => partId), referenceOnly };
}
