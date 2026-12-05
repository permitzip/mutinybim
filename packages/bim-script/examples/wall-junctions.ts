/**
 * Demonstrates explicit wall-to-roof junction checks:
 * 1. Builds a 20 ft wall explicitly bound to a roof that stops 8 ft short in plan.
 * 2. Runs `checks.clashReport(ctx, { ids: [wallId], types: ["junctions"], detail: "full" })`
 *    and reports the uncovered 8'-0" span.
 * 3. Extends the roof footprint to cover the full wall and re-checks to confirm 0 findings.
 *
 * Run locally with `npm run example -- wall-junctions`.
 */
import { building, checks, defineScript, units } from "@permitzip/bim-script";

const { ft } = units;
const ftMm = (n: number) => n * 304.8;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "architecture.roof"] },
  parameters: {},
  run(ctx) {
    const l1 = ctx.model.levels()[0]?.id ?? building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
    const l2 =
      ctx.model.levels().find((l) => l.kind === "level" && l.name === "Level 2")?.id ??
      building.level(ctx, { id: "L2", name: "Level 2", elevation: ft(12) });

    // 1. Place a roof that stops 8 ft short of the wall's west end, and bind the wall's top to it.
    const roofId = "roof-1";
    const wallId = "wall-1";
    ctx.edit({
      type: "create_element",
      kind: "architecture.roof",
      elementId: roofId,
      levelId: l2,
      placement: {
        kind: "area",
        outline: [
          { x: ftMm(8), y: ftMm(-2) },
          { x: ftMm(22), y: ftMm(-2) },
          { x: ftMm(22), y: ftMm(4) },
          { x: ftMm(8), y: ftMm(4) },
        ],
      },
      size: { thicknessMm: 254 },
      values: { "architecture.roof_form": "flat" },
    });
    ctx.edit({
      type: "create_element",
      kind: "wall",
      elementId: wallId,
      levelId: l1,
      placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: ftMm(20), y: 0 } },
      size: { thicknessMm: 203.2 },
      topSurface: { to: "roof", elementId: roofId },
    });

    // 2. Check bound wall-to-roof junctions: reports the 8'-0" uncovered span.
    const before = checks.clashReport(ctx, { ids: [wallId], types: ["junctions"], detail: "full" });
    ctx.report("Before roof extension", before);

    // 3. Place a full-coverage roof, rebind the wall top to it, remove the short roof, and re-check (0 findings).
    const fullRoofId = "roof-full";
    ctx.edit({
      type: "create_element",
      kind: "architecture.roof",
      elementId: fullRoofId,
      levelId: l2,
      placement: {
        kind: "area",
        outline: [
          { x: ftMm(-2), y: ftMm(-2) },
          { x: ftMm(22), y: ftMm(-2) },
          { x: ftMm(22), y: ftMm(4) },
          { x: ftMm(-2), y: ftMm(4) },
        ],
      },
      size: { thicknessMm: 254 },
      values: { "architecture.roof_form": "flat" },
    });
    ctx.edit({
      type: "set_element_placement",
      elementId: wallId,
      placement: {
        kind: "line",
        levelId: l1,
        start: { x: 0, y: 0 },
        end: { x: ftMm(20), y: 0 },
        startOffsetMm: 0,
        endOffsetMm: 0,
        lateral: "center",
        vertical: "bottom",
        topSurface: { to: "roof", elementId: fullRoofId },
      },
    });
    ctx.edit({ type: "delete_elements", ids: [roofId], policy: "disconnect" });

    const after = checks.clashReport(ctx, { ids: [wallId], types: ["junctions"], detail: "full" });
    ctx.report("After roof extension", after);
    ctx.label("Wall-to-roof junction check and repair");
  },
});
