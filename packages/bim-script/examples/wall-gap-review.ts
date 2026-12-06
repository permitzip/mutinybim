/**
 * Draw an open room with a short wall-end gap and report a verified extension.
 * The script leaves the gap untouched so the person can review it on the plan.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const at = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.label("Review a short wall gap without applying");
    ctx.note({ publicNote: "Draw a sample open room with a 250 mm wall-end gap and report a verified repair preview without applying it." });
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const ox = 200_000;
    const wall = (id: string, from: ReturnType<typeof at>, to: ReturnType<typeof at>) =>
      building.wall(ctx, { id, level, from, to, thickness: units.mm(150), height: units.mm(3000) });
    wall("gap-south", at(ox, 0), at(ox + 6000, 0));
    wall("gap-east", at(ox + 6000, 0), at(ox + 6000, 3750));
    wall("gap-north", at(ox + 6000, 4000), at(ox, 4000));
    wall("gap-west", at(ox, 4000), at(ox, 0));
    const preview = building.wallGapRepairPreview(ctx, { level, inside: at(ox + 3500, 2100) });
    if (!preview.ok) throw new Error(preview.message);
    ctx.report("Verified extension, not applied", preview);
  },
});
