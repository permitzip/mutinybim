import { type Command, builtinPartType } from "@permitzip/bim-kernel";

const FT = 304.8;

/** Synthetic IFC proxy beside explicit equipment on Showcase G-030. */
export function showcaseGenericImportCategoryCommands(): readonly Command[] {
  const rtu = builtinPartType("builtin:rtu-5-ton@1");
  if (!rtu) throw new Error("showcase: missing built-in RTU for generic import visibility");
  const proxyType = "showcase.generic-import-steel-proxy";
  const proxyId = "g030-generic-proxy";
  const rtuId = "g030-explicit-rtu";
  const viewId = "view-g030-generic-import";
  const sheetId = "sheet-g030-generic-import";
  const origin = { x: Math.round(700 * FT), y: Math.round(120 * FT) };
  const proxy = {
    familyName: "Synthetic manufacturer geometry",
    typeName: "W12x26 bounding box proxy",
    category: "generic" as const,
    source: { kind: "ifc" as const, entity: "IfcBuildingElementProxy", typeName: "Synthetic W12x26 proxy", boundingBoxGeometry: true as const },
    typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
    geometry: [{ kind: "box" as const, center: [0, 0, 0] as [number, number, number], size: [12 * FT, 300, 300] as [number, number, number] }],
    symbol: [{ kind: "rect" as const, center: [0, 0] as [number, number], size: [12 * FT, 300] as [number, number] }],
    tagFields: ["mark"],
  };
  return [
    { type: "save_part_types", label: "Synthetic generic import visibility", types: [{ typeId: proxyType, definition: proxy }] },
    { type: "place_part", partId: proxyId, typeId: proxyType, levelId: "L1", discipline: "structure", position: origin, offsetMm: 10 * FT, mark: "GEN-1" },
    { type: "place_part", partId: rtuId, typeId: rtu.id, partType: rtu.definition, levelId: "L1", discipline: "mechanical", position: { x: origin.x + 18 * FT, y: origin.y }, offsetMm: 10 * FT, mark: "EQ-1" },
    { type: "create_3d_view", viewId, name: "G-030 generic import category demo", fit: { elementIds: [proxyId, rtuId] }, projection: "orthographic" },
    { type: "set_view_properties", viewId, props: { discipline: "structure", hiddenCategories: ["equipment"] } },
    { type: "create_sheet", sheetId, number: "G-030", name: "GENERIC IMPORT VISIBILITY", discipline: "general", group: "Coordination", sortOrder: 817 },
    { type: "place_viewport", viewportId: "vp-g030-generic-import", sheetId, viewId, center: { x: 230, y: 145 } },
    {
      type: "create_text_note", itemId: "note-g030-generic-import", ownerId: sheetId,
      at: { x: 30, y: 24 }, width: 540, textSize: 3.1,
      paragraphs: [
        { runs: [{ text: "GENERIC IMPORTS STAY OUT OF THE EQUIPMENT CATEGORY  /  SYNTHETIC ONLY", bold: true }] },
        { runs: [{ text: "This Structural 3D view hides Equipment. The generic IFC bounding-box proxy remains visible; the explicitly categorized RTU is hidden." }] },
        { runs: [{ text: "The proxy is not a classified beam and carries no section, material, connectivity, or design properties. Use the Generic models class row to hide generic geometry explicitly." }] },
      ],
    },
  ];
}
