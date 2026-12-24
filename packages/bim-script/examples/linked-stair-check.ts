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
    const { items } = checks.buildingCode(ctx, { rules: STAIR_RULES });
    const ours = items.filter((item) => !item.linked);
    const count = (status: string) => ours.filter((item) => item.status === status).length;
    ctx.report("Our stairs", { pass: count("pass"), fail: count("fail"), unverified: count("unverified") });
    ctx.report("Our stairs that fail", ours.filter((item) => item.status === "fail").map((item) => `${item.section} ${item.subject}: ${item.message}`));

    const linked = items.flatMap((item) => (item.linked ? [{ status: item.status, message: item.message, at: item.at, globalIds: item.linked.map((stair) => stair.globalId) }] : []));
    ctx.report("Linked stairs not checked", linked.length > 0 ? linked : "None in the linked models this run read. linked_note says if any could not be read.");
  },
});
