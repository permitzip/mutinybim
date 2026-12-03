/**
 * Check whether the named roof exists and covers the wall top on Showcase
 * sheet A-203. The check reports findings without editing the model.
 * Run it on showcase-demo through bim_run_script, or locally with
 * `npm run example -- wall-junctions --showcase`.
 */
import { checks, defineScript } from "@permitzip/bim-script";

const wallId = "wall-junction-demo";

export default defineScript({
  kind: "layout",
  reads: { levels: true, ids: ["wall-junction-demo", "roof-junction-demo"] },
  parameters: {},
  run(ctx) {
    if (!ctx.model.find(wallId)) {
      ctx.report("Wall-to-roof junctions", "Run this example on the Showcase model to check the wall on sheet A-203.");
      return;
    }

    ctx.report("Wall-to-roof junctions", checks.clashReport(ctx, {
      ids: [wallId],
      types: ["junctions"],
      detail: "full",
    }));
  },
});
