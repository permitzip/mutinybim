/**
 * Export 3D objects and models: build a detailed piece of equipment, place it
 * in a room, and export both the isolated object (GLB + OBJ for SketchUp,
 * Blender, Rhino, or CAD) and the full model (GLB) at fine solid detail.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- export-3d-object`.
 * On the tool server, check the export manifest in the preview and approve the
 * edit. Download links or local paths arrive with the successful apply.
 */
import { defineScript, units, parts, building, equipment, documents } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    building.walls(ctx, {
      level,
      points: [at(0, 0), at(24, 0), at(24, 18), at(0, 18)],
      closed: true,
      thickness: inch(6),
      height: ft(12),
    });

    // Build a detailed vertical packaged air handler with cabinet, supply collar,
    // and top exhaust fan shroud using solid features.
    const ahu = parts.part("Packaged Air Handler", {
      type: "5 ton vertical",
      category: "mechanical_equipment",
    });
    ahu.box({ length: inch(48), width: inch(30), height: inch(72) });
    ahu.box(
      { length: inch(28), width: inch(18), height: inch(10) },
      { x: inch(0), y: inch(0), base: inch(72) },
    );
    ahu.cylinder(
      { diameter: inch(16), length: inch(8), axis: "z" },
      { x: inch(14), y: inch(0), z: inch(72) },
    );
    ahu.connector("top", {
      id: "supply",
      label: "Supply",
      domain: "duct",
      systemKind: "supply_air",
      shape: "rect",
      width: inch(24),
      height: inch(16),
    });
    ctx.edit({
      type: "save_part_types",
      label: "Packaged air handler 5 ton",
      types: [{ typeId: "example.ahu.5t", definition: ahu.build() }],
    });

    const unit = equipment.place(ctx, {
      level,
      type: "example.ahu.5t",
      at: at(12, 9),
      mark: "AHU-1",
    });

    // Export the isolated object centered at (0, 0, 0) in fine-detail GLB and OBJ (inches).
    documents.exportModel(ctx, {
      format: "glb",
      scope: { elements: [unit.id] },
      detail: "fine",
      centerAtOrigin: true,
      fileName: "AHU-1.glb",
      label: "AHU-1 (GLB for SketchUp / Blender)",
    });
    documents.exportModel(ctx, {
      format: "obj",
      scope: { elements: [unit.id] },
      detail: "fine",
      centerAtOrigin: true,
      unit: "in",
      fileName: "AHU-1.obj",
      label: "AHU-1 (Wavefront OBJ, inches)",
    });

    // Also export the full room + equipment scene as a single GLB.
    documents.exportModel(ctx, {
      format: "glb",
      scope: "model",
      detail: "fine",
      fileName: "mechanical-room.glb",
      label: "Mechanical room (GLB)",
    });

    ctx.note({
      publicNote: "Built AHU-1 in the mechanical room for external 3D coordination. Fine-detail GLB and OBJ exports were requested.",
    });
    ctx.label("Built AHU-1 and queued fine-detail GLB and OBJ exports");
  },
});
