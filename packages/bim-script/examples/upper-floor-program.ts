// SPDX-License-Identifier: Apache-2.0
import { building, defineScript, units } from "@permitzip/bim-script";

const point = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });

export default defineScript({
  kind: "layout",
  reads: { ids: ["lower", "upper", "lower-slab", "upper-slab", "core", "riser-s1"], kinds: ["space", "room"] },
  parameters: { stage_digest: { type: "text", label: "Digest of reviewed upper program", default: "" } },
  run(ctx, values) {
    ctx.label("Review a partial program on the saved upper floor");
    const result = building.upperFloorProgram(ctx, {
      lowerLevelId: "lower", upperLevelId: "upper", upperSlabId: "upper-slab", lowerProtectedIds: ["lower-slab"], coreSpaceIds: ["core"],
      verticalRuns: [{ segmentId: "riser-s1", shaftSpaceId: "core" }],
      spaces: [{ spaceId: "upper-workspace", number: "201", name: "Upper workspace", min: point(4000, 1000), max: point(7000, 3500) }],
      ...(values.stage_digest ? { stageDigest: values.stage_digest } : {}),
    });
    if (result.state === "staged") ctx.note({ publicNote: "Add only the reviewed upper workspace while preserving each existing record." });
    ctx.report("Upper floor program", result);
  },
});
