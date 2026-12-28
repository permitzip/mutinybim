// SPDX-License-Identifier: Apache-2.0
/** Lay out a structural drawing set in its reading order. */
import { compareSheetNumbers, elementsOfKind } from "@permitzip/bim-kernel";
import { planStructuralSheetSet, structureOnlyCategoryOverrides, STRUCTURAL_SHEET_MATERIALS, type StructuralSheetMaterial, type StructuralSheetPlanEntry } from "@permitzip/bim-pack-structural";
import { measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { documents } from "./kit-documents";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { onWorking } from "./working";

export type { StructuralSheetMaterial };

export interface StructuralSheetSetSpec {
  /** Detail series to include: "concrete", "cmu", "cfs", "steel", "wood". Steel, CMU and CFS when left out. */
  readonly materials?: readonly StructuralSheetMaterial[];
  /** Plan segments, such as ["Area A", "Area B"]: each plan sheet is repeated per segment. */
  readonly areas?: readonly string[];
  readonly generalNotesSheets?: number;
  /** The levels that get plans, by id or name; the lowest is the foundation. Every level when left out: name them to skip reference levels such as a top of parapet. */
  readonly levels?: readonly string[];
}

export interface StructuralSheetSetResult {
  /** The whole set in reading order. `created` is false where a sheet already had that number: it is left as it is. */
  readonly sheets: readonly (StructuralSheetPlanEntry & { readonly sheetId: string; readonly created: boolean })[];
  /** The structure-only 3D view placed on the new overall 3D sheet; null when that sheet already existed. */
  readonly view3dId: string | null;
}

const VIEW_NAME = "3D Structural View";
const OPTIONS = knownOptionKeys<StructuralSheetSetSpec>({ materials: true, areas: true, generalNotesSheets: true, levels: true });

function sheetSet(ctx: ScriptContext, spec: StructuralSheetSetSpec = {}): StructuralSheetSetResult {
  assertKnownOptions(spec, OPTIONS, "structural.sheetSet");
  const materials = spec.materials ?? ["cmu", "cfs", "steel"];
  for (const m of materials) if (!STRUCTURAL_SHEET_MATERIALS.includes(m)) throw new ScriptRunError(`structural.sheetSet: ${m} isn't a material series. Use ${STRUCTURAL_SHEET_MATERIALS.join(", ")}.`);
  const { levels, existing, hidden, views } = onWorking(ctx, "structural.sheetSet", (model) => ({
    levels: elementsOfKind(model.elements, "level").filter((l) => spec.levels === undefined || spec.levels.includes(l.id) || spec.levels.includes(l.name)).map((l) => ({ id: l.id, name: l.name, elevationMm: l.elevationMm })),
    // Site paving and architectural floors are slabs too: only the structure's own stay.
    hidden: elementsOfKind(model.elements, "slab").filter((s) => s.partition?.discipline !== "structure").map((s) => s.id),
    views: elementsOfKind(model.elements, "view").filter((v) => !v.deleted).map((v) => v.name),
    existing: elementsOfKind(model.elements, "sheet").filter((s) => !s.deleted).map((s) => ({ id: s.id, number: s.number })),
  }));
  let plan: readonly StructuralSheetPlanEntry[];
  try {
    plan = planStructuralSheetSet({ levels, materials, areas: spec.areas, generalNotesSheets: spec.generalNotesSheets });
  } catch (error) {
    throw new ScriptRunError(`structural.sheetSet: ${error instanceof Error ? error.message : String(error)}`);
  }

  let view3dId: string | null = null;
  const sheets = [...plan].sort(compareSheetNumbers).map((entry) => {
    const taken = existing.find((s) => s.number.trim().toUpperCase() === entry.number);
    if (taken) return { ...entry, sheetId: taken.id, created: false };
    const sheetId = documents.sheet(ctx, { number: entry.number, name: entry.name, discipline: "structure" });
    if (entry.kind === "overall_3d") {
      view3dId = documents.view3d(ctx, { name: views.includes(VIEW_NAME) ? `${VIEW_NAME} (${entry.number})` : VIEW_NAME, projection: "orthographic", lookFrom: "south_west" });
      documents.setView(ctx, view3dId, { discipline: "structure", categoryOverrides: structureOnlyCategoryOverrides(), ...(hidden.length ? { hideElements: hidden } : {}) });
      documents.place(ctx, sheetId, view3dId, { x: measure("length", 400, "mm"), y: measure("length", 280, "mm") });
    }
    return { ...entry, sheetId, created: true };
  });
  return { sheets, view3dId };
}

export const structuralSheetSet = Object.freeze({ sheetSet });
