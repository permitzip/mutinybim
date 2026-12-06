// SPDX-License-Identifier: Apache-2.0
import { building, defineScript, units } from "@permitzip/bim-script";

const point = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });

export default defineScript({
  kind: "layout",
  reads: { ids: ["L1", "sp-102", "sp-105"] },
  parameters: {
    family_capsule: { type: "text", label: "Previously exported family, or blank for the example", default: "" },
    option_id: { type: "text", label: "Option to stage from the target review", default: "" },
    application_digest: { type: "text", label: "Digest of that target review", default: "" },
  },
  run(ctx, values) {
    ctx.label("Reuse a neutral room-placement family on the saved target layout");
    const prepared = building.packSpaceFamily({ version: 1, engine: "rectangular-anchors-v1", anchorPattern: "corners-only", minimumRetainedSpaces: 1 });
    if (prepared.state === "refused") {
      ctx.report("Portable room-placement family", prepared);
      return;
    }
    const serialized = values.family_capsule || prepared.serialized;
    ctx.report("Portable room-placement family", values.family_capsule ? building.readSpaceFamily(serialized) : prepared);
    const outcome = building.layoutSpaceFamily(ctx, { serialized, target: { levelId: "L1", moveSpaceId: "sp-105", keepSpaceIds: ["sp-102"],
      region: { min: point(14200, 6200), max: point(17200, 8800) } },
      ...(values.option_id ? { stage: { id: values.option_id, applicationDigest: values.application_digest } } : {}) });
    if (outcome.state === "staged") ctx.note({ publicNote: "Stage only the room-placement option independently reviewed on this saved model." });
    ctx.report("Target-specific layout", outcome);
  },
});
