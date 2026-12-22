// SPDX-License-Identifier: Apache-2.0
/** Draw separate conductors from a wireway to two disconnects. Run with npm run example -- wireway. */
import { defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Show the separate conductors from a wireway to two disconnects on the service one-line." },
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const view = documents.oneLine(ctx, {
      name: "Wireway to two disconnects",
      diagram: {
        roots: [{
          id: "ct", kind: "ct_cabinet", name: "CT-1",
          children: [{
            id: "tap", kind: "tap_box", name: "WIREWAY",
            children: [
              { id: "ds1", kind: "disconnect", name: "DS-1" },
              { id: "ds2", kind: "disconnect", name: "DS-2" },
            ],
          }],
        }],
      },
    });
    const sheet = documents.sheet(ctx, { number: "E-601", name: "Service wireway", discipline: "electrical" });
    documents.place(ctx, sheet, view, { x: units.mm(300), y: units.mm(200) }, 1);
    ctx.report("Wireway one-line", documents.printedSize(ctx, view));
  },
});
