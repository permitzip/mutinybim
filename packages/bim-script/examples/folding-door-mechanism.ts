import { defineScript, units, parts, building, equipment } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Defined a two-leaf folding door part with a jamb pivot and a closed-form two-link closure." },
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const b = parts.part("Folding door", { type: "900 x 2100", category: "generic" });
    b.instanceParam("fold", { label: "Fold angle", kind: "angle", min: 0, max: 90, default: 0 });
    for (const [id, x] of [["near", 450], ["far", 1350]] as const) {
      b.extrude(parts.rect(units.mm(900), units.mm(40), { center: [units.mm(x), units.mm(20)] }), { to: units.mm(2100), id });
    }
    b.mechanism({
      bodies: [{ id: "first", name: "First leaf", features: ["near"] }, { id: "second", name: "Second leaf", features: ["far"] }],
      joints: [
        { kind: "revolute", id: "pivot", name: "Jamb pivot", parent: "ground", child: "first", axis: { at: { x: 0, y: 0, z: 0 }, along: "z" }, value: { param: "fold" } },
        { kind: "revolute", id: "hinge", name: "Fold hinge", parent: "first", child: "second", axis: { at: { x: 900, y: 0, z: 0 }, along: "z" } },
      ],
      closures: [{ kind: "on_line", id: "track", name: "Head track", point: { body: "second", at: { x: 1800, y: 0, z: 2100 } }, line: { body: "ground", at: { x: 0, y: 0, z: 2100 }, along: "x" }, solve: { joints: ["hinge"], branch: 1 } }],
    });
    const type = "example.folding-door";
    ctx.edit({ type: "save_part_types", types: [{ typeId: type, definition: b.build() }] });
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    equipment.place(ctx, { level, type, mark: "FD-M", at: { x: units.mm(0), y: units.mm(0) }, values: { fold: 45 } });
    ctx.label("Place a two-leaf folding door at 45 degrees");
  },
});
