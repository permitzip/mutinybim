// SPDX-License-Identifier: Apache-2.0
import { canonicalJson, commandIssueMessage, commandSchema, elementLevel, executeCommand, lockedRefusal, lockRefusal, round, roundVec, type Command, type GeneratedAssetBasis } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import { units } from "./define";
import { parts } from "./kit-parts";
import { chunkEdits } from "./output";
import { markScriptRefusal } from "./refusal";
import { onWorking, sliceOf } from "./working";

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

const placeable = (member: Member) => member.reference.state === "specified" && member.geometry !== null && member.section !== null;

/**
 * Regenerate only the changed members of an already placed basis, in place and under their
 * stable IDs. Each changed member's part type is redefined and its part moved or turned to
 * the new insertion; every unchanged member and datum line gets no command at all.
 */
export function regenerateAssetMembers(
  ctx: ScriptContext, before: GeneratedAssetBasis, after: GeneratedAssetBasis, levelId: string, changed: ReadonlySet<string>,
): { regenerated: string[]; retained: string[]; referenceOnly: string[] } {
  ctx.model.get(levelId);
  const slice = sliceOf(ctx);
  if (!slice?.complete && !["grid", "part", "part_type", "organization"].every((kind) => slice?.reads.kinds?.includes(kind))) {
    throw new ScriptRunError('Read all "grid", "part", "part_type" and "organization" records before regenerating a saved candidate.');
  }
  const old = new Map(before.members.map((member) => [member.id, member]));
  const must = <T>(value: T | undefined, id: string): T => {
    if (value === undefined) throw new ScriptRunError(`Member ${id} is not in the previous basis. Place the whole revision as a fresh candidate instead.`);
    return value;
  };
  const redo = after.members.filter((member) => changed.has(member.id));
  const flipped = redo.find((member) => placeable(member) !== placeable(must(old.get(member.id), member.id)));
  if (flipped) throw new ScriptRunError(`Member ${flipped.id} would change between a placed body and a reference line. Place the whole revision as a fresh candidate instead.`);
  const bodies = redo.filter(placeable);
  const regenerated = new Set<string>();
  const commands = onWorking(ctx, "placeAssetBasis", (model) => {
    const level = model.elements[levelId];
    if (level?.kind !== "level") throw new ScriptRunError("Choose the level the earlier candidate was placed on.");
    const verifyOld = (member: Member) => {
      const expected = placement(member, levelId, level.elevationMm);
      const part = model.elements[expected.partId], type = model.elements[expected.typeId];
      if (part?.kind !== "part" || part.typeId !== expected.typeId || part.levelId !== levelId || type?.kind !== "part_type") {
        throw new ScriptRunError(`Candidate ${member.id} is not placed on this level. Regenerate only a basis that was placed here before.`);
      }
      if (part.host || part.planeId || part.mount || part.positionId || part.planned || part.position.x !== expected.position.x ||
          part.position.y !== expected.position.y || part.offsetMm !== expected.offsetMm || part.rotationDeg !== expected.rotationDeg ||
          canonicalJson(type.definition) !== canonicalJson(expected.partType)) {
        throw new ScriptRunError(`Candidate ${member.id} no longer matches the previous basis on this level. Keep the saved work and review the current candidate before regenerating.`);
      }
      return part;
    };
    const prior = new Map(before.members.filter(placeable).map((member) => [member.id, verifyOld(member)]));
    for (const row of before.grids) {
      const grid = model.elements[row.id];
      if (grid?.kind !== "grid" || elementLevel(model.elements, grid)?.id !== levelId || grid.label !== row.label ||
          grid.start.x !== row.a.x || grid.start.y !== row.a.y || grid.end.x !== row.b.x || grid.end.y !== row.b.y) {
        throw new ScriptRunError(`Saved datum line ${row.id} no longer matches the previous basis. Review the current datum before regenerating.`);
      }
    }
    const partsByType = new Map<string, number>();
    for (const part of Object.values(model.elements)) if (part.kind === "part") {
      partsByType.set(part.typeId, 1 + (partsByType.get(part.typeId) ?? 0));
    }
    return bodies.flatMap((member): Command[] => {
      const part = must(prior.get(member.id), member.id);
      const next = placement(member, levelId, level.elevationMm);
      const previous = placement(must(old.get(member.id), member.id), levelId, level.elevationMm);
      const out: Command[] = canonicalJson(next.partType) === canonicalJson(previous.partType) ? []
        : [{ type: "save_part_types", label: `Regenerate ${member.label}`, types: [{ typeId: next.typeId, definition: next.partType }] }];
      const turn = round(((next.rotationDeg - part.rotationDeg) % 360 + 540) % 360 - 180, 6);
      if (turn !== 0) out.push({ type: "rotate_elements", ids: [next.partId], angleDeg: turn });
      const dx = round(next.position.x - part.position.x), dy = round(next.position.y - part.position.y), dz = round(next.offsetMm - part.offsetMm);
      if (dx !== 0 || dy !== 0 || dz !== 0) out.push({ type: "move_elements", ids: [next.partId], delta: { x: dx, y: dy }, ...(dz !== 0 ? { dzMm: dz } : {}) });
      if (!out.length) return out;
      if (partsByType.get(part.typeId) !== 1) throw new ScriptRunError(`The type for ${member.id} is shared by other instances. Regeneration would change more than the chosen body.`);
      const locked = lockedRefusal(part) ?? lockRefusal(model, {}, [part.id])?.message;
      if (locked) throw new ScriptRunError(locked);
      if (Object.keys(part.links ?? {}).length || Object.keys(part.served ?? {}).length || part.feeds?.length) {
        throw new ScriptRunError(`Candidate ${member.id} now has connections. Review the attached work separately before regenerating.`);
      }
      regenerated.add(next.partId);
      return out;
    });
  });
  for (const command of commands) ctx.edit(command);
  return {
    regenerated: [...regenerated],
    retained: after.members.filter((member) => !regenerated.has(partIdFor(member.id)) && placeable(member)).map(({ id }) => partIdFor(id)),
    referenceOnly: after.members.filter((member) => !placeable(member)).map(({ id }) => id),
  };
}

/** Check all datum lines and reviewed member bodies before staging any of them. */
export function placeAssetMembers(ctx: ScriptContext, proof: GeneratedAssetBasis, levelId: string,
  grids: readonly Extract<Command, { type: "create_element" }>[] = []): { placed: string[]; referenceOnly: string[] } {
  ctx.model.get(levelId);
  const candidates = proof.members.filter((member) => member.reference.state === "specified" && member.geometry !== null && member.section !== null);
  const candidateIds = new Set(candidates.map(({ id }) => id));
  const referenceOnly = proof.members.filter(({ id }) => !candidateIds.has(id)).map(({ id }) => id);
  const commands = onWorking(ctx, "placeAssetMembers", (model) => {
    const level = model.elements[levelId];
    if (level?.kind !== "level") throw new ScriptRunError("Choose one existing level for the candidate members.");
    const occupied = candidates.find(({ id }) => model.elements[partIdFor(id)] !== undefined || model.elements[typeIdFor(id)] !== undefined);
    if (occupied) throw new ScriptRunError(`Candidate ${occupied.id} already has a placement or part type. This only creates fresh candidates.`);
    const bodies = candidates.map((member) => placement(member, levelId, level.elevationMm));
    // A script may catch a refusal and report it. Keep ctx.edit untouched until
    // the kernel has checked the entire plan, including conflicts between grids.
    let trial = model;
    for (const batch of chunkEdits("Place asset basis", [...grids, ...bodies])) {
      const parsed = commandSchema.safeParse(batch);
      if (!parsed.success) throw new ScriptRunError(commandIssueMessage(parsed.error, batch));
      const result = executeCommand(trial, parsed.data, { actorId: "script-runner", actor: { id: "script-runner", name: "Script", kind: "human" } });
      if (!result.ok) throw markScriptRefusal(new ScriptRunError(result.error.message), result.error);
      trial = result.model;
    }
    return bodies;
  });
  for (const grid of grids) ctx.edit(grid);
  for (const command of commands) ctx.edit(command);
  return { placed: commands.map(({ partId }) => partId), referenceOnly };
}
