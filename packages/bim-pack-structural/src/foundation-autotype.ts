import { elementsOfKind, type BimElement, type ElementCompletion, type ElementCompletionContext, type ElementCompletionRow, type ParamValue } from "@permitzip/bim-kernel";
import { elementTypeValue } from "@permitzip/bim-pack/runtime";
import { footingThicknessMm, pileLengthMm, statedFootingThicknessMm } from "./bodies";
import { FND_HEIGHT_KEY, FND_KEYS, FND_SHAPE_KEY, FND_THICKNESS_KEY, FOUNDATION_TYPE_CLASS, foundationFamilyOf, foundationMarkBase, foundationMarkOf, isFoundationType, nextFoundationMark, suggestFoundationFamily, type FoundationFamily } from "./foundation-types";
import { outlineExtent } from "./footing-outline";

/**
 * Every foundation is drawn with a type, so it prints a type mark and sits in a foundation schedule from the moment
 * it exists. Nothing below grade is modeled with "no type": a footing, a pile cap, a pedestal, a pier or a pile that
 * the drawing gives no type takes the type its family and size already have, or a new one in the same edit.
 *
 * What the drawing said is never overridden. A mark typed on the element becomes the new type's mark when no other
 * type of the schedule uses it; a size or thickness the element carries is the type's, so naming the type changes
 * nothing about the geometry. Reinforcement is never invented: it stays blank until the engineer types it.
 */

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const own = (el: BimElement, key: string): unknown => (el as { readonly values?: Readonly<Record<string, unknown>> }).values?.[key];
const sameMm = (a: number | null, b: number | null): boolean => (a === null || b === null ? a === b : Math.abs(a - b) < 1);

type Elements = Readonly<Record<string, BimElement>>;

/** What a drawn foundation is, in the terms a type states: its family, plan size and thickness or height. */
export interface FoundationShape {
  readonly family: FoundationFamily;
  readonly widthMm: number;
  /** Pad, pedestal and pile cap: the second plan side. */
  readonly depthMm: number | null;
  /** Footing and pile cap: thickness. Pedestal and pier: height. Pile: length. */
  readonly stateMm: number | null;
  readonly isPile: boolean;
}

/** The shape of an element that names no type yet, or null when it is no foundation or has no plan size. */
export function foundationShapeOf(els: Elements, el: BimElement): FoundationShape | null {
  if (el.kind !== "component") return null;
  const family = suggestFoundationFamily(els, el);
  if (!family) return null;
  const isPile = el.classId === "struct.pile" || el.category === "pile";
  const e = outlineExtent(el.values, el.size);
  const widthMm = num(family === "continuous" ? Math.min(e.x, e.y) : e.x);
  if (widthMm === null) return null;
  const depthMm = family === "pad" || family === "pedestal" || family === "pile_cap" ? num(e.y) : null;
  const stateMm = isPile
    ? pileLengthMm(els, el)
    : family === "pedestal" || family === "pier"
      ? num(elementTypeValue(els, el, FND_HEIGHT_KEY))
      : el.classId === "struct.footing_pad"
        ? footingThicknessMm(els, el)
        : statedFootingThicknessMm(els, el);
  return { family, widthMm, depthMm, stateMm, isPile };
}

/** The values a type states for this shape: exactly what the element draws, so naming the type changes nothing. */
function typeValues(shape: FoundationShape, mark: string, el: BimElement, els: Elements): Record<string, ParamValue> {
  const values: Record<string, ParamValue> = { [FND_KEYS.family]: shape.family, [FND_KEYS.mark]: mark, [FND_KEYS.widthMm]: shape.widthMm, [FND_KEYS.source]: "model" };
  if (shape.depthMm !== null) values[FND_KEYS.depthMm] = shape.depthMm;
  if (shape.stateMm !== null) {
    if (shape.isPile) {
      values[FND_KEYS.penetrationMm] = shape.stateMm;
      values["struct.pile_length_mm"] = shape.stateMm;
    } else values[shape.family === "pedestal" || shape.family === "pier" ? FND_HEIGHT_KEY : FND_THICKNESS_KEY] = shape.stateMm;
  }
  if (shape.family === "pier" && !shape.isPile) {
    const round = elementTypeValue(els, el, FND_SHAPE_KEY);
    if (typeof round === "string") values[FND_SHAPE_KEY] = round;
  }
  return values;
}

const stateKey = (shape: FoundationShape): string => (shape.isPile ? FND_KEYS.penetrationMm : shape.family === "pedestal" || shape.family === "pier" ? FND_HEIGHT_KEY : FND_THICKNESS_KEY);

/** The type of this shape the model already has, preferring one that carries the mark the element was typed with. */
function matchingType(types: readonly BimElement[], shape: FoundationShape, ownMark: string | null): string | null {
  for (const t of types) {
    if (foundationFamilyOf(t) !== shape.family) continue;
    const v = (k: string): number | null => num(own(t, k));
    if (!sameMm(v(FND_KEYS.widthMm), shape.widthMm) || !sameMm(v(FND_KEYS.depthMm), shape.depthMm) || !sameMm(v(stateKey(shape)), shape.stateMm)) continue;
    if (ownMark === null) return t.id;
    if (foundationMarkOf(t)?.toUpperCase() === ownMark.toUpperCase()) return t.id;
  }
  return null;
}

const familyOfPrefix: Readonly<Record<"pad" | "continuous", string>> = { pad: "F", continuous: "CF" };

/** The mark a new type takes: the one typed on the element when free, else the family's own (F5.0, CF2.0-1.0, PC1, PD1, P0). */
function newMark(shape: FoundationShape, used: readonly string[], ownMark: string | null): string {
  const taken = new Set(used.map((m) => m.trim().toUpperCase()));
  if (ownMark !== null && !taken.has(ownMark.toUpperCase())) return ownMark;
  const base = foundationMarkBase(shape.family, { widthMm: shape.widthMm, depthMm: shape.depthMm, thicknessMm: shape.stateMm }, used);
  if (base !== null) return shape.family === "pad" || shape.family === "continuous" ? nextFoundationMark(used, base) : base;
  // A footing with no stated thickness has no size mark to build; it counts up instead of inventing one.
  const prefix = familyOfPrefix[shape.family as "pad" | "continuous"] ?? "F";
  for (let n = 1; n < 10_000; n++) if (!taken.has(`${prefix}${n}`)) return `${prefix}${n}`;
  return nextFoundationMark(used, `${prefix}1`);
}

/** The type a drawn foundation names, or a new one to add with it. Null when the element is no foundation. */
export function foundationCompletion(context: ElementCompletionContext, el: BimElement): ElementCompletion | null {
  const shape = foundationShapeOf(context.elements, el);
  if (!shape) return null;
  const types = [...elementsOfKind(context.elements, "element_type"), ...context.added].filter(isFoundationType);
  const ownMark = text(own(el, "mark"));
  const found = matchingType(types, shape, ownMark);
  if (found !== null) return { type: found };
  const mark = newMark(shape, types.map(foundationMarkOf).filter((m): m is string => m !== null), ownMark);
  const slug = mark.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  let id = `fnd-type-${slug}`;
  for (let n = 2; context.elements[id] || context.added.some((a) => a.id === id); n++) id = `fnd-type-${slug}-${n}`;
  return { type: { id, name: mark, forKinds: ["component"], classId: FOUNDATION_TYPE_CLASS, values: typeValues(shape, mark, el, context.elements) } };
}

const FOUNDATION_CLASS = /^struct\.(footing|pile|pedestal)/;

/** `kernel.element_completion`: a foundation drawn with no type names one, or adds it in the same edit. */
export const FOUNDATION_COMPLETION_ROW: ElementCompletionRow = {
  id: "structural.foundation_type",
  applies: (el) => el.kind === "component" && el.typeId === undefined && typeof el.classId === "string" && FOUNDATION_CLASS.test(el.classId),
  complete: foundationCompletion,
};
