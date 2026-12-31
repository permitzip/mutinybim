// SPDX-License-Identifier: Apache-2.0
import { defineScript, thermal } from "@permitzip/bim-script";

// Select a space in the active model. The default ID is from the disposable Showcase.
export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {
    spaceId: { type: "text", label: "Space ID", default: "sp-217" },
    maxCellM: { type: "number", label: "Maximum cell edge (m)", default: 0.5 },
    maxCells: { type: "number", label: "Cell budget", default: 50000 },
  },
  run(ctx, { spaceId, maxCellM, maxCells }) {
    if (!ctx.model.find(spaceId)) {
      ctx.report("Input", "Select a sealed space with a flat ceiling and supply its space ID.");
      return;
    }
    const result = thermal.roomVolumeMesh(ctx, { spaceId, maxCellM, maxCells });
    if ("refused" in result) {
      ctx.report("Mesh unavailable", result.refused);
      return;
    }
    ctx.report("Review the room volume mesh before assigning boundaries", result);
  },
});
