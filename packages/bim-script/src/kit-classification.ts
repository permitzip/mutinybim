import { classificationTable, readCode, resolveClassification } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import { ScriptReadError } from "./slice";
import { onWorking } from "./working";

/**
 * An element's classification codes as `building.classification` reads them (#2145): its own codes, then its type's
 * for every system it doesn't code itself, each with where it came from and what the loaded code lists say about it.
 * An IFC export writes exactly these: a type's codes on its type object, an instance's own on the occurrence.
 */

/** One code, as `building.classification` reads it. */
export interface ClassificationCodeRead {
  /** The code list's id: `firm:cost_codes`, a pack's `acme.cost_codes`, or whatever id the code was saved under. */
  readonly system: string;
  /** The code exactly as it was saved. */
  readonly code: string;
  /** `instance`: the element's own code. `type`: its type's (or, read on a type, the type's own). */
  readonly from: "instance" | "type";
  /** The list's name, or the stored id when no loaded add-on has that list. An IFC export writes it as the IfcClassification Name. */
  readonly systemLabel: string;
  /** The list's version when a loaded add-on has it; null otherwise. An IFC export writes it as the Edition. */
  readonly systemVersion: string | null;
  /** The code's title when the loaded list holds it; null otherwise. Never guessed. */
  readonly title: string | null;
  /** `known`, `unknown_code` (the list doesn't hold this code) or `unknown_system` (no loaded add-on has the list). */
  readonly status: "known" | "unknown_code" | "unknown_system";
  /** For anything but `known`: what a person sees, in words. The code is kept either way. */
  readonly warning: string | null;
}

/** An element's codes, as `building.classification` reads them. */
export interface ClassificationRead {
  readonly elementId: string;
  /** The element type it takes type codes from; null when it has none. */
  readonly typeId: string | null;
  readonly codes: readonly ClassificationCodeRead[];
}

/** Reads the model only. */
export function classificationOf(ctx: ScriptContext, elementId: string): ClassificationRead {
  if (typeof elementId !== "string" || elementId === "") throw new ScriptRunError("building.classification needs an element id: building.classification(ctx, \"w-1\").");
  return onWorking(ctx, "building.classification", (model) => {
    const el = model.elements[elementId];
    if (!el || ("deleted" in el && el.deleted)) {
      throw new ScriptRunError(`building.classification: there is no element ${elementId} in what this script reads. Read it (reads: { ids: ["${elementId}"] }) or check the id.`);
    }
    const typeId: unknown = el.kind === "element_type" ? undefined : Reflect.get(el, "typeId");
    const type = typeof typeId === "string" ? model.elements[typeId] : undefined;
    if (typeof typeId === "string" && !type) {
      throw new ScriptReadError(`building.classification: ${elementId} takes codes from its type ${typeId}, which this script doesn't read. Add it: reads: { ids: ["${elementId}", "${typeId}"] }.`);
    }
    const table = classificationTable();
    const codes = resolveClassification(model.elements, el).map((c): ClassificationCodeRead => {
      const read = readCode(c.system, c.code);
      return {
        system: c.system, code: c.code, from: el.kind === "element_type" ? "type" : c.from,
        systemLabel: read.systemLabel, systemVersion: table.byId.get(c.system)?.version ?? null,
        title: read.label, status: read.status, warning: read.warning,
      };
    });
    return { elementId, typeId: type?.kind === "element_type" ? type.id : null, codes };
  });
}
