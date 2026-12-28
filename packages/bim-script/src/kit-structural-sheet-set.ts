// SPDX-License-Identifier: Apache-2.0
/** Lay out a structural drawing set in its reading order. */
import { compareSheetNumbers, elementsOfKind } from "@permitzip/bim-kernel";
import { planStructuralSheetSet, structureOnlyCategoryOverrides, STRUCTURAL_SHEET_MATERIALS, type StructuralSheetMaterial, type StructuralSheetPlanEntry } from "@permitzip/bim-pack-structural";
import { measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { documents } from "./kit-documents";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { ScriptReadError, sliceHoldsAll } from "./slice";
import { onWorking, sliceOf, withWorkingEdits } from "./working";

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
/** What a partial read would get wrong: taken sheet numbers, the levels, the view names, the slabs to hide. */
const READ_KINDS = ["level", "sheet", "view", "slab"] as const;
const OPTIONS = knownOptionKeys<StructuralSheetSetSpec>({ materials: true, areas: true, generalNotesSheets: true, levels: true });

/** Each requested id or name as exactly one level. A typo must not quietly shift which level is the foundation. */
function pickLevels<T extends { readonly id: string; readonly name: string }>(levels: readonly T[], wanted: readonly string[]): readonly T[] {
  const picked = new Set<T>();
  for (const ref of wanted) {
    const byId = levels.find((l) => l.id === ref);
    const matches = byId ? [byId] : levels.filter((l) => l.name === ref);
    const [level] = matches;
    if (!level) throw new ScriptRunError(`structural.sheetSet: no level has the id or name "${ref}". Use one of ${levels.map((l) => `"${l.name}"`).join(", ")}.`);
    if (matches.length > 1) throw new ScriptRunError(`structural.sheetSet: ${matches.length} levels are named "${ref}". Give the id of the one you mean: ${matches.map((l) => l.id).join(", ")}.`);
    picked.add(level);
  }
  return [...picked];
}

function sheetSet(ctx: ScriptContext, spec: StructuralSheetSetSpec = {}): StructuralSheetSetResult {
  assertKnownOptions(spec, OPTIONS, "structural.sheetSet");
  const materials = spec.materials ?? ["cmu", "cfs", "steel"];
  for (const m of materials) if (!STRUCTURAL_SHEET_MATERIALS.includes(m)) throw new ScriptRunError(`structural.sheetSet: ${m} isn't a material series. Use ${STRUCTURAL_SHEET_MATERIALS.join(", ")}.`);
  const slice = sliceOf(ctx);
  const unread = slice ? READ_KINDS.filter((kind) => !sliceHoldsAll(slice, kind)) : [];
  if (unread.length) throw new ScriptReadError(`structural.sheetSet needs every ${unread.join(", ")} in the model. Set reads: { levels: true, kinds: ["sheet", "view", "viewport", "slab"] }, run without a level or zone filter, and try again.`);
  const { levels, existing, hidden, views } = onWorking(ctx, "structural.sheetSet", (model) => ({
    levels: elementsOfKind(model.elements, "level").map((l) => ({ id: l.id, name: l.name, elevationMm: l.elevationMm })),
    // Site paving and architectural floors are slabs too: only the structure's own stay.
    hidden: elementsOfKind(model.elements, "slab").filter((s) => s.partition?.discipline !== "structure").map((s) => s.id),
    views: elementsOfKind(model.elements, "view").filter((v) => !v.deleted).map((v) => v.name),
    existing: elementsOfKind(model.elements, "sheet").filter((s) => !s.deleted).map((s) => ({ id: s.id, number: s.number })),
  }));
  let plan: readonly StructuralSheetPlanEntry[];
  try {
    plan = planStructuralSheetSet({ levels: spec.levels ? pickLevels(levels, spec.levels) : levels, materials, areas: spec.areas, generalNotesSheets: spec.generalNotesSheets });
  } catch (error) {
    if (error instanceof ScriptRunError) throw error;
    throw new ScriptRunError(`structural.sheetSet: ${error instanceof Error ? error.message : String(error)}`);
  }

  let view3dId: string | null = null;
  // All or nothing: a title refused halfway leaves no sheets behind for a script that catches the error.
  const sheets = withWorkingEdits(ctx, "structural.sheetSet", () => [...plan].sort(compareSheetNumbers).map((entry) => {
    const taken = existing.find((s) => s.number.trim().toUpperCase() === entry.number);
    if (taken) return { ...entry, sheetId: taken.id, created: false };
    const sheetId = documents.sheet(ctx, { number: entry.number, name: entry.name, discipline: "structure" });
    if (entry.kind === "overall_3d") {
      view3dId = documents.view3d(ctx, { name: views.includes(VIEW_NAME) ? `${VIEW_NAME} (${entry.number})` : VIEW_NAME, projection: "orthographic", lookFrom: "south_west" });
      documents.setView(ctx, view3dId, { discipline: "structure", categoryOverrides: structureOnlyCategoryOverrides(), ...(hidden.length ? { hideElements: hidden } : {}) });
      documents.place(ctx, sheetId, view3dId, { x: measure("length", 400, "mm"), y: measure("length", 280, "mm") });
    }
    return { ...entry, sheetId, created: true };
  }));
  return { sheets, view3dId };
}

export const structuralSheetSet = Object.freeze({ sheetSet });
