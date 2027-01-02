/**
 * Hide doors and windows in one plan, swings included, for our own openings
 * and for those of a linked IFC file.
 *
 * This makes two plans of the same level. The second hides the "Doors and
 * windows" category: the leaves, swings and window lines go, and the walls
 * keep their openings. The first plan is unchanged. To keep one IFC class of a
 * linked model on show, set that class on the link itself; it wins.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- hide-doors-and-windows`.
 */
import { building, defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening"], linked: true },
  parameters: {},
  run(ctx) {
    const walls = ctx.model.ofKind("wall");
    const openings = ctx.model.ofKind("opening");
    // The level whose walls hold the most doors and windows.
    const hosted = new Map<string, number>();
    for (const opening of openings) {
      const named = walls.find((w) => w.id === opening.hostId)?.partition?.level;
      const level = ctx.model.levels().find((l) => l.id === named || l.name === named)?.id;
      if (level) hosted.set(level, (hosted.get(level) ?? 0) + 1);
    }
    let level = [...hosted].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    if (!level) {
      // Nothing to hide here yet: draw one sample wall with a door and a window.
      level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
      const wall = building.wall(ctx, { level, from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(16), y: units.ft(0) }, thickness: units.in(6), height: units.ft(10) });
      building.door(ctx, { wall, along: units.ft(4), width: units.ft(3), height: units.ft(7) });
      building.window(ctx, { wall, along: units.ft(11), width: units.ft(4), height: units.ft(4), sill: units.ft(3) });
      hosted.set(level, 2);
    }
    const shown = documents.planView(ctx, { level, name: "Doors and windows shown", discipline: "architecture" });
    const hidden = documents.planView(ctx, { level, name: "Doors and windows hidden", discipline: "architecture" });
    documents.setView(ctx, hidden, { hide: ["doors_windows"] });
    documents.renderView(ctx, hidden, { label: "Doors and windows hidden", maxPx: 1400 });

    const linked = ctx.model.linkedElements().filter((el) => /^IFC(DOOR|WINDOW)/i.test(el.ifcClass));
    ctx.report("Doors and windows hidden", { level, shown, hidden, ours: hosted.get(level) ?? 0, linked: linked.length });
    ctx.note({ publicNote: "Two plans of one level, the second without its doors and windows." });
    ctx.label("Hide doors and windows in a plan");
  },
});
