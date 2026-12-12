import type { BimElement, ModelState } from "@permitzip/bim-kernel/types";
import { elementTypeValue } from "@permitzip/bim-pack/runtime";
import { frameSupportsOf, STRUCT_KEYS } from "./frame";
import { supportBearings } from "./load-path";
import { sectionById } from "./sections";

/**
 * `struct.footing_unsupported`: a column that bears on nothing (no footing
 * under its base and no column whose top meets it), so its load reaches no
 * foundation. Findings have the same shape as bim-lint's `Finding`, so the
 * lint point can carry the rule unchanged once it is open to packs.
 */

export const FOOTING_UNSUPPORTED_RULE_ID = "struct.footing_unsupported";
export const FOOTING_UNSUPPORTED_RULE_VERSION = 1;
export const BEAM_SECTION_UNRESOLVED_RULE_ID = "struct.beam_section_unresolved";
export const BEAM_SECTION_UNRESOLVED_RULE_VERSION = 1;

export interface StructFinding {
  readonly id: string;
  readonly rule: string;
  readonly severity: "error" | "warning" | "info";
  readonly elementIds: readonly string[];
  readonly at: { readonly level: string; readonly x_ft: number; readonly y_ft: number; readonly z_ft: number };
  /** Plain words, at most 160 characters. */
  readonly message: string;
  readonly fix?: { readonly tool: string; readonly hint: string };
}

const FT = 304.8;

/** The finding for one column, or null when it bears on a footing or a column below. */
export function footingUnsupported(model: ModelState, el: BimElement): StructFinding | null {
  if (el.kind !== "column") return null;
  const supports = frameSupportsOf(model);
  const column = supports.columnById.get(el.id);
  if (!column || supportBearings(supports).get(column.id)) return null;
  const level = model.elements[column.levelId];
  const levelName = level?.kind === "level" ? level.name : column.levelId;
  const message = `${column.label} has no footing below it, so its load reaches no foundation`.slice(0, 160);
  return {
    id: `${FOOTING_UNSUPPORTED_RULE_ID}:${column.id}`,
    rule: FOOTING_UNSUPPORTED_RULE_ID,
    severity: "error",
    elementIds: [column.id],
    at: { level: levelName, x_ft: column.position.x / FT, y_ft: column.position.y / FT, z_ft: column.baseZMm / FT },
    message,
    fix: { tool: "bim_place", hint: "Place a pad footing under the column, or stand it on a column or beam that carries it" },
  };
}

/** Every unsupported column in a model, for a full run. */
export function footingUnsupportedAll(model: ModelState): StructFinding[] {
  const out: StructFinding[] = [];
  for (const c of frameSupportsOf(model).columns) {
    const el = model.elements[c.id];
    const f = el ? footingUnsupported(model, el) : null;
    if (f) out.push(f);
  }
  return out;
}

/** A steel beam whose section dimensions are unavailable for clash geometry. */
export function beamSectionUnresolved(model: ModelState, el: BimElement): StructFinding | null {
  if (el.kind !== "beam") return null;
  const typeValue = elementTypeValue(model.elements, el, STRUCT_KEYS.section);
  const typeSection = typeof typeValue === "string" ? typeValue.trim() : "";
  const legacySection = el.sectionName.trim();
  if ((typeSection && sectionById(typeSection)) || (legacySection && sectionById(legacySection))) return null;
  if (!typeSection && !legacySection && el.classId !== "struct.beam_steel") return null;
  const sectionName = typeSection || legacySection;
  const placement = el.placement?.kind === "line" ? el.placement : null;
  const levelId = placement?.levelId ?? "";
  const level = model.elements[levelId];
  const levelName = level?.kind === "level" ? level.name : levelId || "Unknown level";
  const label = `Beam ${el.id}`;
  const section = sectionName || "(not set)";
  const zMm = placement?.startOffsetMm ?? 0;
  return {
    id: `${BEAM_SECTION_UNRESOLVED_RULE_ID}:${el.id}`,
    rule: BEAM_SECTION_UNRESOLVED_RULE_ID,
    severity: "warning",
    elementIds: [el.id],
    at: { level: levelName, x_ft: el.start.x / FT, y_ft: el.start.y / FT, z_ft: zMm / FT },
    message: `${label} section "${section}" isn't in the steel catalogue; clash geometry is omitted`.slice(0, 160),
    fix: { tool: "bim_set_parameters", hint: `set ${label}'s struct.section to a supported steel section` },
  };
}
