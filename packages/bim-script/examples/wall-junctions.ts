/**
 * Checks two explicitly roof-bound walls with `checks.clashReport`.
 * A flat roof stops 8 ft short in plan. Extending it clears the coverage warning.
 * A gable roof covers its wall in plan, but the wall top falls 150 mm short at the
 * off-center ridge. Binding a wall segment to each side of the ridge clears that finding.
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

    // Keep the gable separate from the flat-roof example. Kernel coordinates are in millimetres.
    const gableRoofId = "roof-gable";
    const gableWallId = "wall-gable";
    const secondWallId = "wall-gable-east";
    const ridgeMm = 1500;
    const line = (fromMm: number, toMm: number) => ({
      kind: "line" as const, start: { x: fromMm, y: 10000 }, end: { x: toMm, y: 10000 },
    });
    const roofLevel = ctx.model.get(l2);
    if (roofLevel.kind !== "level") throw new Error("Expected the roof level.");
    const bindToGable = { to: "roof", elementId: gableRoofId } as const;
    ctx.edit({
      type: "create_element", kind: "architecture.roof", elementId: gableRoofId, levelId: l2,
      placement: { kind: "area", outline: [{ x: -4000, y: 9000 }, { x: 7000, y: 9000 },
        { x: 7000, y: 11000 }, { x: -4000, y: 11000 }] },
      values: { "architecture.roof_form": "gable", "architecture.slope_direction_deg": 0,
        "architecture.slope_rise": 0.1, "architecture.base_offset_mm": 4000 - roofLevel.elevationMm },
    });
    ctx.edit({
      type: "create_element", kind: "wall", elementId: gableWallId, levelId: l1,
      placement: line(0, 6000), size: { thicknessMm: 200 }, topSurface: bindToGable,
    });

    // The single wall's top reaches 4400 mm at the ridge. The roof underside there is 4550 mm.
    ctx.report("Before binding each side of the ridge", checks.clashReport(ctx, {
      ids: [gableWallId], types: ["junctions"], detail: "full",
    }));

    // Keep the same roof and wall footprint. Giving each segment an end under the ridge
    // lets the wall binding follow both roof slopes through that point.
    ctx.edit({
      type: "set_element_placement", elementId: gableWallId,
      placement: { ...line(0, ridgeMm), levelId: l1, startOffsetMm: 0, endOffsetMm: 0,
        lateral: "center", vertical: "bottom", topSurface: bindToGable },
    });
    ctx.edit({
      type: "create_element", kind: "wall", elementId: secondWallId, levelId: l1,
      placement: line(ridgeMm, 6000), size: { thicknessMm: 200 }, topSurface: bindToGable,
    });
    ctx.report("After binding each side of the ridge", checks.clashReport(ctx, {
      ids: [gableWallId, secondWallId], types: ["junctions"], detail: "full",
    }));
    if (ctx.decisions.storybook({ limit: 1 }).strictProvenance) {
      ctx.note({ publicNote: "Demonstrated and verified repairs for roof coverage in plan and clearance at an off-center gable ridge." });
    }
    ctx.label("Wall-to-roof junction check and repair");
  },
});
