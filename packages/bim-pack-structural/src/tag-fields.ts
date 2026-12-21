import type { BimElement, ElementId } from "@permitzip/bim-kernel";
import type { FieldPathInfo, FieldResolverDef } from "@permitzip/bim-pack/runtime";
import { elementTypeValue } from "@permitzip/bim-pack/runtime";
import { sectionNameOf } from "./frame";

/**
 * Structural fields a tag style can print (`{struct.section}`), as a row of
 * `FIELD_RESOLVER_POINT`. Dotted names, so no part's own parameter is shadowed.
 *
 * A field with no value answers nothing, so a style line or `[ … ]` group
 * around it drops with no gap. Nothing here is guessed: a missing section,
 * grade or camber is missing, never a default. A camber of 0 is a value (the
 * designer chose none), not an unknown one, and prints as "0".
 */

const IN_MM = 25.4;

const PATHS: readonly FieldPathInfo[] = [
  { path: "struct.section", label: "Member section", on: "any", example: "W14X22" },
  { path: "struct.grade", label: "Steel grade as stored on the member", on: "any", example: "A992" },
  { path: "struct.camber", label: "Beam camber, inches", on: "any", example: "3/4" },
];

/** Inches to the nearest 1/16 as a plain fraction: 0.75 → "3/4", 1.5 → "1 1/2", 0 → "0". */
export function camberInchesText(inches: number): string {
  const sixteenths = Math.round(inches * 16);
  const whole = Math.trunc(sixteenths / 16);
  let n = sixteenths % 16;
  let d = 16;
  while (n !== 0 && n % 2 === 0) {
    n /= 2;
    d /= 2;
  }
  if (n === 0) return String(whole);
  return whole === 0 ? `${n}/${d}` : `${whole} ${n}/${d}`;
}

const textOf = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

function resolveStructuralTagField(elements: Readonly<Record<string, BimElement>>, elementId: string, path: string): { readonly value: string | number; readonly text: string } | null {
  const el = elements[elementId];
  if (!el || ("deleted" in el && el.deleted)) return null;
  if (el.kind !== "beam" && el.kind !== "column") return null;
  switch (path) {
    case "struct.section": {
      const name = sectionNameOf(elements, el);
      if (!name) return null;
      // The section as stored (W14X22), the way a drawing legend writes it, not the catalogue's typographic label (W14×22).
      return { value: name, text: name };
    }
    case "struct.grade": {
      const text = textOf(elementTypeValue(elements, el, "struct.grade"));
      return text ? { value: text, text } : null;
    }
    case "struct.camber": {
      if (el.kind !== "beam") return null;
      const raw = elementTypeValue(elements, el, "struct.camber");
      if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return null;
      const inches = raw / IN_MM;
      return { value: inches, text: camberInchesText(inches) };
    }
    default:
      return null;
  }
}

export const STRUCTURAL_TAG_FIELD_RESOLVER: FieldResolverDef = {
  id: "struct",
  resolveRank: 5,
  listRank: 30,
  paths: PATHS,
  resolve: (elements, elementId, path) => resolveStructuralTagField(elements, elementId, path),
  // Asked first: it answers only its own struct.* paths and passes on every other, so no row ahead of it can claim them with an empty answer.
  // The member's type holds defaults the tag reads through, so a type edit must refresh it.
  reads: (elements, elementId) => {
    const el = elements[elementId];
    return el && "typeId" in el && typeof el.typeId === "string" ? [el.typeId as ElementId] : [];
  },
};
