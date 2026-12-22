// SPDX-License-Identifier: Apache-2.0
import { feet, type RuleDef } from "@permitzip/bim-lint";
import { FIRE_RESISTANCE_KEY, FIRE_RESISTANCE_RATING } from "./ratings";

const RULE = "architecture.wall_rating_metadata";

// Names are evidence for review only. Never derive a code rating from prose.
function claimsRating(label: string): boolean {
  const words = label.replace(/[-‐‑–_]+/g, " ");
  if (/\b(?:non|not|un)\s*(?:fire\s*)?rated\b|\bno fire rating\b/i.test(words)) return false;
  return /\bfire\s*(?:rated|resistance rated)\b/i.test(words)
    || /\b(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*)\s*(?:h|hrs?|hours?|min|minutes?)\b/i.test(words);
}

export const wallRatingRule: RuleDef = {
  id: RULE, version: 1, title: "Wall rating in name only",
  severity: "warning", pack: "architecture", coordinationGroup: "junctions", rank: 1295,
  scope: "element", kinds: ["wall"], reads: ["element_type"],
  dependencyIds: (_, wall) => wall.kind === "wall" && wall.typeId ? [wall.typeId] : [],
  run(ctx, wall) {
    if (wall.kind !== "wall") return;
    const { elements } = ctx.model;
    const type = wall.typeId ? elements[wall.typeId] : undefined;
    if (!claimsRating(wall.wallType) && !(type?.kind === "element_type" && !type.deleted && claimsRating(type.name))) return;
    if (FIRE_RESISTANCE_RATING.read(wall, elements) !== null) return;
    ctx.emit({
      rule: RULE, severity: "warning", elementIds: [wall.id],
      ...(wall.typeId ? { dependencyIds: [wall.typeId] } : {}),
      message: `Wall name suggests a fire rating. Verify the assembly and set ${FIRE_RESISTANCE_KEY} in hours on the wall or its type for crossing checks.`,
      at: { level: ctx.levelNameOf(wall), x_ft: feet((wall.start.x + wall.end.x) / 2), y_ft: feet((wall.start.y + wall.end.y) / 2), z_ft: 0 },
    });
  },
};
