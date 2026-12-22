import { materialIn, type MaterialDef } from "@permitzip/bim-kernel";
import type { BimElement, ModelState } from "@permitzip/bim-kernel/types";
import { elementTypeValue } from "@permitzip/bim-pack/runtime";
import { sectionNameOf } from "./frame";
import { isPrecastSection, memberSectionById, sectionById } from "./sections";

/**
 * What a beam is made of, for rules that apply to one material
 * only: precast minimum bearing, steel analytical connectivity.
 *
 * Three kinds of statement are read, none of them from how the member is
 * drawn: its class (`struct.beam_steel`, `struct.beam_precast`), its section
 * designation (the Structural catalogues, or a rolled, hollow or cold-formed
 * steel designation as written), and its material (instance, then type, then
 * its own `material` field). Statements that name two material families are a
 * conflict, which is reported, never resolved here.
 */
export type MemberMaterial =
  | "steel"
  | "precast"
  /** Cast-in-place concrete, timber or masonry: stated, and neither of the above. */
  | "other"
  /** Nothing says, or it says "concrete" without saying precast or cast in place. */
  | "unstated"
  | "conflict";

export interface MaterialReading {
  readonly material: MemberMaterial;
  /** For a conflict, the statements that disagree, in words. */
  readonly statements: readonly string[];
}

type Family = "steel" | "concrete" | "timber" | "masonry";

/**
 * Rolled, built-up, hollow and cold-formed steel designations as drawings write
 * them (W12X26, C12X20.7, HSS6X6X1/4, PIPE6STD, 8Z2.5X14, 600S162-54,
 * TAPERED...). The angle and channel forms need their "X", so a precast
 * L32/20 or a concrete column marked C12 is not read as steel.
 */
const STEEL_DESIGNATION = /^(?:(?:W|WT|S|ST|M|MT|HP|C|MC|L|2L)\d+(?:\.\d+)?X[\d./-]+(?:X[\d./-]+)*(?:LLBB|SLBB)?|HSS\d.*|PIPE\d.*|\d+(?:\.\d+)?[CZ]S?\d[\d./X-]*|[CZ]\d+(?:\.\d+)?X\d.*|\d{3,4}[SZTU]\d{3}-\d{2}|TAPERED.*)$/;

function designationFamily(name: string): { readonly family: Family; readonly precast: boolean } | null {
  const catalogued = memberSectionById(name);
  if (catalogued) return isPrecastSection(catalogued) ? { family: "concrete", precast: true } : { family: "steel", precast: false };
  return STEEL_DESIGNATION.test(name.toUpperCase().replace(/×/g, "X").replace(/\s+/g, "")) ? { family: "steel", precast: false } : null;
}

function materialFamily(text: string): { readonly family: Family; readonly precast: boolean; readonly cast: boolean } | null {
  const t = text.toLowerCase();
  if (/precast|prestress/.test(t)) return { family: "concrete", precast: true, cast: false };
  if (/concrete/.test(t)) return { family: "concrete", precast: false, cast: /cast|in.?situ|\bcip\b/.test(t) };
  if (/steel/.test(t)) return { family: "steel", precast: false, cast: false };
  if (/timber|wood|glulam|lumber|\blvl\b|\bclt\b/.test(t)) return { family: "timber", precast: false, cast: false };
  if (/masonry|\bcmu\b|brick/.test(t)) return { family: "masonry", precast: false, cast: false };
  return null;
}

type Valued = { readonly values?: Readonly<Record<string, unknown>> };

const UNREGISTERED_WORDS = new Set(["steel", "concrete", "precast", "precast concrete", "timber", "wood", "masonry"]);

/** The material as stated on the member, its type or its own `material` field. An unregistered word ("steel") still counts. */
function statedMaterial(elements: ModelState["elements"], el: BimElement): { readonly text: string; readonly shown: string } | null {
  const own = (el as Valued).values;
  const raw = own?.["material.id"] ?? own?.["material_id"] ?? elementTypeValue(elements, el, "material.id") ?? (el as { readonly material?: unknown }).material;
  if (typeof raw !== "string" || !raw.trim()) return null;
  const def: MaterialDef | null = materialIn(elements, raw);
  if (def) return { text: `${def.id} ${def.name} ${def.category}`, shown: def.name };
  // An id the model doesn't define counts only when it is the material's own word: a finish named "steel_paint" is not steel.
  const word = raw.trim().toLowerCase();
  return UNREGISTERED_WORDS.has(word) ? { text: word, shown: raw.trim() } : null;
}

export function memberMaterial(model: Pick<ModelState, "elements">, el: BimElement): MaterialReading {
  const found: { family: Family; precast: boolean; cast: boolean; says: string }[] = [];
  const classId = "classId" in el && typeof el.classId === "string" ? el.classId : "";
  if (classId === "struct.beam_steel" || classId === "struct.column_steel") found.push({ family: "steel", precast: false, cast: false, says: `class ${classId}` });
  if (classId === "struct.beam_precast" || classId === "struct.column_precast") found.push({ family: "concrete", precast: true, cast: false, says: `class ${classId}` });

  const section = sectionNameOf(model.elements, el);
  const fromSection = section ? designationFamily(section) : null;
  if (section && fromSection) found.push({ ...fromSection, cast: false, says: `section ${section}` });

  const material = statedMaterial(model.elements, el);
  const fromMaterial = material ? materialFamily(material.text) : null;
  if (material && fromMaterial) found.push({ ...fromMaterial, says: `material ${material.shown}` });

  // A plain beam whose only statement is an old free label naming a catalogue steel section.
  if (found.length === 0 && el.kind === "beam" && sectionById(el.sectionName)) found.push({ family: "steel", precast: false, cast: false, says: `section ${el.sectionName}` });

  const families = new Set(found.map((f) => f.family));
  if (families.size > 1) return { material: "conflict", statements: found.map((f) => f.says) };
  const [family] = families;
  if (family === undefined) return { material: "unstated", statements: [] };
  if (family === "steel") return { material: "steel", statements: [] };
  if (family === "concrete") {
    if (found.some((f) => f.precast)) return { material: "precast", statements: [] };
    return { material: found.some((f) => f.cast) ? "other" : "unstated", statements: [] };
  }
  return { material: "other", statements: [] };
}
