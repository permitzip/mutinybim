// SPDX-License-Identifier: Apache-2.0
// Check the synthetic room scan against the model coordinates on G-928.
import { building, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { pointClouds: ["showcase-scan"] },
  parameters: {},
  run(ctx) {
    const [scan] = building.scanLinks(ctx);
    if (!scan) {
      ctx.report("3D scan overlay", "The synthetic showcase-scan link is unavailable for this run.");
      return;
    }
    const overlay = building.scanOverlay(ctx, { link: scan.link });
    // The host applied the placement. Report a small check instead of printing the full sample.
    ctx.report("3D scan overlay", {
      link: overlay.link, synthetic: overlay.synthetic, sourceUnits: overlay.units,
      sourcePoints: overlay.pointCount, samplePoints: overlay.samplePoints,
      boundsMm: overlay.boundsMm, firstPointMm: overlay.pointsMm.slice(0, 3),
    });
  },
});
