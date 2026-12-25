// SPDX-License-Identifier: Apache-2.0
/**
 * Check the stairs against the building code, and list the linked stairs the
 * checks could not measure. Read only.
 *
 * Only a stair in this model can pass or fail. A stair in a linked IFC file
 * is reported once per linked model as not checked. Bring it in with Propose
 * changes to have it measured. If the link is updated after that, its stairs
 * are listed here again, because our copy still has the old shape.
 */
import { checks, defineScript } from "@permitzip/bim-script";

const STAIR_RULES = [
  "architecture.stair_riser_tread", "architecture.stair_width", "architecture.stair_landing",
  "architecture.stair_flight_rise", "architecture.stair_headroom",
];

export default defineScript({
  kind: "layout",
  reads: { all: true, linked: true },
  parameters: {},
  run(ctx) {
    // The report lists 200 items unless asked for more, so passes are only counted. A linked stair never passes or fails.
    const { items, summary } = checks.buildingCode(ctx, { rules: STAIR_RULES, status: ["fail", "unverified"], maxItems: 1000 });
    const cut = items.length < summary.fail + summary.unverified;
    const linked = items.flatMap((item) => (item.linked ? [{ status: item.status, message: item.message, at: item.at, globalIds: item.linked.map((stair) => stair.globalId) }] : []));
    ctx.report("Our stairs", { pass: summary.pass, fail: summary.fail, unverified: summary.unverified - linked.length });
    ctx.report("Linked stairs not checked", linked.length > 0 ? linked : cut ? "Unknown: more results than one run can list." : "None in the linked models this run read. linked_note says if any could not be read.");
    // Last, because a long list can fill the report and push out what comes after it.
    ctx.report("Our stairs that fail", items.filter((item) => item.status === "fail").map((item) => `${item.section} ${item.subject}: ${item.message}`));
  },
});
