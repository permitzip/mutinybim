import { building, defineScript, parts, units, workcells, type StraightSliderAttachment } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  notes: { publicNote: "Saved a synthetic shuttle's named poses and checked its travel past a mid-stroke post." },
  run(ctx) {
    const levelId = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const box = (type: string, widthMm: number, depth: number, height: number) => {
      const b = parts.part("Synthetic transfer cell", { type, category: "generic" });
      b.param("width", { label: "Width along travel", value: units.mm(widthMm) });
      const width = { param: "width" };
      b.planSymbol([{ kind: "rect", center: [0, 0], size: [width, depth] }]);
      const draft = (): ReturnType<typeof b.draft> => ({
        ...b.draft(), geometry: [{ kind: "box", center: [0, 0, 0], size: [width, depth, height] }],
      });
      return { b, draft };
    };
    const guide = box("Guide", 4000, 200, 100);
    guide.b.datumFrame({ name: "Rail", at: [100, 0, 300], yawDeg: 0 });
    const shuttle = box("Shuttle", 400, 100, 100);
    shuttle.b.datumFrame({ name: "Shoe", at: [{ formula: "-width / 2" }, 0, 0], yawDeg: 0 });
    const post = box("Movable post", 120, 80, 200);
    const position = (x: number) => ({ x: units.in_(units.mm(x), "mm"), y: 0 });
    ctx.edit({ type: "place_part", partId: "slider-guide", typeId: "slider-guide-type", partType: guide.draft(), position: position(0), levelId, mark: "RAIL-1" });
    ctx.edit({ type: "place_part", partId: "slider-shuttle", typeId: "slider-shuttle-type", partType: shuttle.draft(), position: position(300), offsetMm: 300, levelId, mark: "SHUTTLE-1" });
    ctx.edit({ type: "place_part", partId: "slider-post", typeId: "slider-post-type", partType: post.draft(), position: position(1700), offsetMm: 300, levelId, mark: "POST-1" });
    const attachment = {
      format: "mutiny.straight-slider.v1", parent: { partId: "slider-guide", frame: "Rail" }, childFrame: "Shoe",
      from: { name: "Home", travelMm: 0 }, to: { name: "Transfer", travelMm: units.in_(units.m(2), "mm") }, parked: "Home",
    } satisfies StraightSliderAttachment;
    ctx.edit({ type: "set_straight_slider", childId: "slider-shuttle", attachment });
    ctx.edit({ type: "park_straight_slider", childId: "slider-shuttle" });
    ctx.label("Save and check one straight slide");
    ctx.report("Travel of the saved slider", workcells.checkSavedSlide(ctx, "slider-shuttle"));
  },
});
