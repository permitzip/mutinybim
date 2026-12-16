/**
 * Edit the shared F225 type on Showcase E-101. The feeder count comes from
 * the links. An explicit set of conductors on an individual link stays put.
 * Run with: npm run example -- feeder-schedule --showcase
 */
import { defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["service_catalog", "service_link"] },
  notes: { publicNote: "Update the remarks on the shared Showcase feeder type." },
  parameters: {},
  run(ctx) {
    const mark = "F225";
    const type = ctx.model.ofKind("service_catalog").find((record) => record.entry.type === "feeder_type" && record.entry.mark === mark);
    if (!type) throw new Error("Open Showcase or choose a mark in the project's feeder catalog.");
    const feeders = ctx.model.ofKind("service_link").filter((link) => link.role === "feeder" && link.electrical?.feederType === mark);
    ctx.report("Feeders using " + mark, feeders.map((link) => link.id));
    // Change only the description. Keep both raceways and the sizing basis.
    ctx.edit({ type: "save_catalog_entry", entry: { ...type.entry, description: "Panel feeders to HP-1 and LP-1" } });
  },
});
