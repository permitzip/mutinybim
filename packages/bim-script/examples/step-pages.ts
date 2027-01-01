// SPDX-License-Identifier: Apache-2.0
/** Run with npm run example -- step-pages. Three full-page views of a display stand. */
import { building, defineScript, documents, equipment, parts, units } from "@permitzip/bim-script";

const { mm } = units;
export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  notes: { publicNote: "Worked example of one sheet per installation step, with a different viewing corner on the last page." },
  run(ctx) {
    const level = ctx.model.levels().find((l) => l.name === "Level 1")?.id ?? building.level(ctx, { name: "Level 1", elevation: mm(0) });
    const panel = (name: string, length: number, height: number) => {
      const p = parts.part(name, { category: "generic", type: "Display stand" });
      p.box({ length: mm(length), width: mm(600), height: mm(height) });
      return p.build();
    };
    ctx.edit({ type: "save_part_types", types: [
      { typeId: "example.stand.shelf", definition: panel("Shelf", 1800, 50) },
      { typeId: "example.stand.upright", definition: panel("Upright", 50, 900) },
    ] });
    const put = (type: string, x: number, z: number, mark: string) => equipment.place(ctx, {
      level, type: "example.stand." + type, at: { x: mm(750000 + x), y: mm(600000) }, height: mm(z), mark,
    }).id;
    const base = put("shelf", 0, 0, "B1");
    const pair = [put("upright", -875, 50, "U1"), put("upright", 875, 50, "U2")];
    const top = put("shelf", 0, 950, "T1");
    const guide = documents.installStepSheets(ctx, {
      assembly: "Display stand",
      members: [base, ...pair, top],
      titleBlock: "ansi_b_mutinybim",
      numbers: ["G-861", "G-862", "G-863"],
      lookFrom: ["south_east", "south_east", "north_east"],
      steps: [
        { title: "Set the base", elements: [base], note: "Place B1 with the slots facing up." },
        { title: "Seat the uprights", elements: pair, note: "Fit U1 at the left and U2 at the right. Check both ends are flush.", checkpoint: { label: "Both uprights seated" } },
        { title: "Fit the top", elements: [top], note: "Lower T1 over the two uprights. Check the rear edge from the opposite side." },
      ],
    });
    ctx.report("Pages", guide.pages);
    ctx.label("Display stand guide G-861 to G-863");
  },
});
