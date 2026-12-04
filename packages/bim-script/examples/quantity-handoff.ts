/**
 * Quantity handoff: a wall, the takeoff schedule and three separate drawing
 * measurements. The drawing id and digest below belong to a synthetic
 * example, not a way for a script to read or verify a host's PDF.
 */
import { building, defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const levelId = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const underlayId = ctx.id("reference");
    const sourceDigest = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    ctx.label("Quantity handoff: measure a synthetic PDF separately from the wall takeoff");
    ctx.note({ publicNote: "Worked example for verifying and reviewing quantities taken from a reference page." });
    building.walls(ctx, { level: levelId, points: [{ x: units.mm(0), y: units.mm(0) }, { x: units.mm(5000), y: units.mm(0) }], thickness: units.mm(200), height: units.mm(3000) });
    ctx.edit({
      type: "place_underlay", underlayId, levelId, opacityPct: 0,
      source: { format: "pdf", provider: "example.synthetic", ref: "reference-quantity", name: "Synthetic quantity plan", page: 1, sourceDigest },
    });
    ctx.edit({
      type: "calibrate_underlay", underlayId, expectedDigest: sourceDigest,
      calibration: { method: "two_points", a: { x: 20, y: 20 }, b: { x: 120, y: 20 }, distanceMm: 5000 },
    });
    const evidence = { underlayId, expectedDigest: sourceDigest, expectedMmPerUnit: 50, pageSize: { x: 250, y: 150 } };
    const length = documents.recordReferenceMeasurement(ctx, {
      ...evidence, kind: "length", label: "Reference wall length", points: [{ x: 20, y: 20 }, { x: 120, y: 20 }],
    });
    documents.recordReferenceMeasurement(ctx, {
      ...evidence, kind: "count", label: "Reference fixture count", points: [{ x: 40, y: 40 }, { x: 60, y: 40 }],
    });
    documents.recordReferenceMeasurement(ctx, {
      ...evidence, kind: "area", label: "Reference floor area", points: [{ x: 20, y: 20 }, { x: 120, y: 20 }, { x: 120, y: 80 }, { x: 20, y: 80 }],
    });
    documents.reviewReferenceMeasurement(ctx, { underlayId, measurementId: length, review: "accepted", observedDigest: sourceDigest, note: "The synthetic fixture's page and scale are known." });
    documents.takeoffSchedule(ctx, { name: "Quantity handoff example" });
  },
});
