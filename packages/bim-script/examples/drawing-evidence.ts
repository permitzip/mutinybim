/** Pin competing synthetic measurements without letting the proposed OCR become a decision. */
import { defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  parameters: {},
  reads: { kinds: ["determination"] },
  run(ctx) {
    // Both originals are in packages/bim-script/examples/fixtures. A real host
    // resolves these project asset ids and checks bytes before opening a locator.
    const sheet = { assetRef: "g19-synthetic-drawing.pdf", digest: "sha256:3aa0540e0bc814c2abc5cba1f3f72d05ce1331b209602f7cffd44862d17d3b35" } as const;
    const page = { kind: "pdf_page", page: 2, region: { left: 0.1, top: 0.2, right: 0.7, bottom: 0.32 } } as const;
    const common = { subject: { kind: "model" }, key: "demo.evidence_clearance", unit: "mm", decidedBy: "Synthetic reviewer" } as const;
    ctx.decisions.record({ ...common, title: "Synthetic clearance from drawing", value: 950,
      reasoning: "Read the dimension directly on the synthetic drawing and kept the conflicting cell separately.",
      inputs: [
        { key: "drawing.clearance", value: 950, unit: "mm", evidence: { ...sheet, reading: "direct", locator: page } },
        { key: "schedule.clearance", value: 900, unit: "mm", evidence: {
          assetRef: "g19-synthetic-clearances.csv", digest: "sha256:939dc5645ced5464625ae4c908b63f5ad0a09ba10953936da8b324b1127f6c92",
          reading: "direct", locator: { kind: "worksheet_cells", sheet: "Clearances", range: "B2" },
        } },
      ],
    });
    ctx.decisions.record({ ...common, title: "Synthetic OCR reading to check", value: 905, status: "draft",
      reasoning: "The proposed scan reading has not been checked against the original.",
      inputs: [{ key: "scan.clearance", value: 905, unit: "mm", evidence: { ...sheet, reading: "ocr_pending", locator: page } }],
    });
    ctx.report("Exact drawing and cell evidence", ctx.decisions.storybook({ key: common.key, includeEvidence: true, limit: 6 }).entries);
    ctx.report("OCR awaiting review", ctx.decisions.storybook({ key: common.key, pendingEvidenceOnly: true, limit: 6 }).entries);
    ctx.label("Pin synthetic drawing evidence and queue the unchecked OCR reading");
  },
});
