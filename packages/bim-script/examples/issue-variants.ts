// SPDX-License-Identifier: Apache-2.0
// Draft two review selections against one working model. The script does not print or issue.
// npm run example -- issue-variants
import { building, defineScript, documents, units, type IssueVariantSelection } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const pt = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });
    const common = building.wall(ctx, { level, from: pt(500, 700), to: pt(5000, 700), thickness: units.mm(180), height: units.mm(2700) });
    const option = building.wall(ctx, { level, from: pt(500, 3200), to: pt(5000, 3200), thickness: units.mm(180), height: units.mm(2700) });
    const plan = documents.sheet(ctx, { number: "G-993", name: "Synthetic variant source", titleBlock: "ansi_b_mutinybim" });
    const appendix = documents.sheet(ctx, { number: "G-994", name: "Synthetic owner appendix", titleBlock: "ansi_b_mutinybim" });
    const view = ctx.id("variant-view");
    const viewport = ctx.id("variant-viewport");
    ctx.edit({ type: "create_view", viewId: view, name: "Plan to review", viewType: "floor_plan",
      props: { level: "Level 1", scale: 48 }, crop: { min: { x: 0, y: 0 }, max: { x: 5800, y: 3900 } } });
    ctx.edit({ type: "place_viewport", viewportId: viewport, sheetId: plan, viewId: view, center: { x: 162, y: 142 } });
    const note = (native: string, y: number, text: string) => {
      const itemId = ctx.id("issue-note");
      ctx.edit({ type: "create_text_note", itemId, ownerId: native, at: { x: 28, y }, width: 290,
        textSize: 4.7, paragraphs: [{ runs: [{ text }] }] });
      return itemId;
    };
    const shared = note(plan, 30, "COMMON SYNTHETIC NOTE");
    const ownerOnly = note(plan, 43, "OWNER-ONLY SYNTHETIC NOTE");
    const appendixNote = note(appendix, 30, "SYNTHETIC OWNER APPENDIX");
    const variants: readonly IssueVariantSelection[] = [
      { id: "owner", name: "Owner review", projectLabel: "Sample building", monochrome: false, sheets: [
        { sheetId: plan, number: "G-993", title: "Owner plan review", views: [{ viewportId: viewport, title: "Selected walls", wallIds: [common, option] }], noteIds: [shared, ownerOnly] },
        { sheetId: appendix, number: "G-994", title: "Owner appendix", views: [], noteIds: [appendixNote] },
      ] },
      { id: "submission", name: "Submission review", projectLabel: "Sample building", monochrome: true, sheets: [
        { sheetId: plan, number: "G-993", title: "Submission plan review", views: [{ viewportId: viewport, title: "Selected walls", wallIds: [common] }], noteIds: [shared] },
      ] },
    ];
    ctx.report("Review selections, not issued", variants.map((variant) => documents.issueVariantPlan(ctx, variant)));
    ctx.report("Selections to review with the saved snapshot", variants);
    ctx.note({ publicNote: "Draft a synthetic source plan for two review variants. No PDF is issued or approved." });
    ctx.label("Build a synthetic source for two issue variants");
  },
});
