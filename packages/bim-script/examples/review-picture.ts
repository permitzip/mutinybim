// SPDX-License-Identifier: Apache-2.0
import { defineScript, markups, pullRequests } from "@permitzip/bim-script";

// npm run example -- review-picture --showcase
// First run returns the M-101 crop for a reviewer to inspect. Paste the crop
// in the model pull request, or set both strings for a second, hosted run.
// Use a pullRequests.list id on the same Showcase branch and the inspected
// PNG or JPEG data URL (160000 characters maximum). Preview before posting.
const discussion: string = "";
const picture: string = "";

export default defineScript({
  kind: "layout",
  reads: { all: true, ...(discussion ? { pullRequests: discussion } : {}) },
  parameters: {},
  run(ctx) {
    const body = "Verify the **310 CFM** and **630 CFM** branches at the return junction on M-101.";
    const alt = "M-101 return main at the two marked branches";
    if (!discussion || !picture) {
      markups.renderSheet(ctx, "M-101", {
        label: alt, padMm: 35, longEdgePx: 640,
        focusMarkupIds: ["markup-bccf2c3f-3c91-4cd0-9327-47b4ff4f6141", "markup-de1100bc-68c8-48a2-8866-0f5902df08d5"],
      });
      ctx.report("Suggested comment", body);
      return;
    }
    const pr = pullRequests.get(ctx);
    if (!pr?.canComment) {
      ctx.report("Review", "Select a writable Showcase pull request.");
      return;
    }
    pullRequests.finding(ctx, {
      anchor: { kind: "sheet", id: "sheet-m101", revision: pr.branchHead },
      body, image: { alt, dataUrl: picture },
    });
  },
});
