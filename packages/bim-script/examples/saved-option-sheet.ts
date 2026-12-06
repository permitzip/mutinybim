// SPDX-License-Identifier: Apache-2.0
import { defineScript, documents, units } from "@permitzip/bim-script";

const pt = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });

export default defineScript({
  kind: "layout",
  // Copy this example with the exact IDs and crop of the saved option under review.
  reads: { levels: true, kinds: ["view", "sheet", "viewport", "slab", "wall", "space"] },
  parameters: {
    revision: { type: "text", label: "Reviewed native option revision", default: "", maxLength: 16 },
    option: { type: "text", label: "Drawing label for the option", default: "", maxLength: 48 },
    number: { type: "text", label: "New review-sheet number", default: "O-101", maxLength: 16 },
  },
  run(ctx, values) {
    const level = ctx.model.find("L1");
    const basis = ctx.model.find("option-floor");
    if (!/^\d+$/.test(values.revision) || Number(values.revision) !== ctx.model.revision || !values.option.trim() ||
      level?.kind !== "level" || basis?.kind !== "slab" || basis.placement?.kind !== "area" || basis.placement.levelId !== level.id) {
      ctx.report("Option sheet", { state: "not_staged", reason: "Open the reviewed option, supply its exact revision, and read its selected floor." });
      return;
    }
    const label = values.option.trim();
    const baseRevision = ctx.model.revision;
    ctx.label(`Document ${label} with editable native views`);
    const sheetId = documents.sheet(ctx, { number: values.number, name: `${label} - design review` });
    const plan = documents.planView(ctx, { level: level.id, name: `${label} - Plan`, scale: 75,
      crop: { from: pt(0, 0), to: pt(8000, 6000) } });
    const elevation = documents.elevationView(ctx, { level: level.id, name: `${label} - South elevation`,
      from: pt(0, -500), to: pt(8000, -500), depth: units.mm(6500), scale: 75,
      crop: { from: pt(0, -300), to: pt(8000, 4000) } });
    const oblique = documents.view3d(ctx, { name: `${label} - 3D`, lookFrom: "south_east", projection: "orthographic",
      cropView: true, fitRegion: { min: { ...pt(0, 0), z: units.mm(-300) }, max: { ...pt(8000, 6000), z: units.mm(4000) } } });
    const schedule = documents.schedule(ctx, { name: `${label} - Areas`, classes: ["gen.space"], levels: [level.name],
      columns: ["number", "name", "area"] });
    const rows = [[plan, 150, 125], [elevation, 400, 125], [oblique, 150, 350], [schedule, 400, 350]] as const;
    const views = rows.map(([viewId, x, y]) => ({ viewId, viewportId: documents.place(ctx, sheetId, viewId, pt(x, y), viewId === schedule ? undefined : 75) }));
    ctx.report("Option sheet", { state: "staged", baseRevision, sheetId, views });
  },
});
