// SPDX-License-Identifier: Apache-2.0
import { meetsWallEndAttachment } from "@permitzip/bim-kernel";
import { feet } from "../format";
import type { RuleDef } from "../registry";

export const wallEndJunctionRule: RuleDef = {
  id: "wall-end-junction", title: "A wall end no longer joins its intended wall", version: 1,
  pack: "coordination", severity: "warning", scope: "element", kinds: ["wall"], reads: ["level"],
  readersOf: (index, changedIds) => index.wallsAttachedTo(changedIds),
  run(ctx, wall) {
    if (wall.kind !== "wall" || !wall.endAttachments) return;
    for (const end of ["start", "end"] as const) {
      const target = wall.endAttachments[end];
      if (!target || meetsWallEndAttachment(ctx.model.elements, wall, end, target) !== false) continue;
      const level = ctx.levelNameOf(wall);
      const point = wall[end];
      const offset = wall.placement?.kind === "line" ? wall.placement[end === "start" ? "startOffsetMm" : "endOffsetMm"] : 0;
      const message = ctx.model.elements[target.wallId]?.kind === "wall"
        ? `The ${end} of this wall does not join the ${target.part} of its intended wall.`
        : `The ${end} of this wall refers to a missing target wall. Choose its intended wall.`;
      ctx.emit({
        rule: "wall-end-junction", severity: "warning", elementIds: [wall.id, target.wallId], message,
        subject: `${wall.id}/${end}/${target.part}`,
        at: { level, x_ft: feet(point.x, 5), y_ft: feet(point.y, 5), z_ft: feet((ctx.elevationOfLevel(level) ?? 0) + (offset ?? 0), 5) },
      });
    }
  },
};
