// SPDX-License-Identifier: Apache-2.0
import { defineScript, thermal } from "@permitzip/bim-script";

// Synthetic example. Replace the inputs with the project data before relying on the report.
export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.report("Rectangular domain preflight", thermal.roomMesh(ctx, {
      spaceId: "sp-217", maxCellM: 0.25, maxCells: 120000,
    }));
  },
});
