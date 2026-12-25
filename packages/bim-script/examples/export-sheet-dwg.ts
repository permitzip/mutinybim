// SPDX-License-Identifier: Apache-2.0
/** One sheet as a DWG: a layout to plot, with its views at full size in model space. */
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const saved = ctx.model.ofKind("sheet");
    const sheet = saved.find(s => s.number === "P-501") ?? saved[0];
    if (!sheet) {
      ctx.report("DWG sheet", "Save a sheet to try this example.");
      return;
    }
    documents.exportModel(ctx, { format: "dwg", scope: { sheet: sheet.id }, unit: "in", fileName: `${sheet.number}.dwg` });
  },
});
