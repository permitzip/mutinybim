// SPDX-License-Identifier: Apache-2.0
import { convert, isUnitCode, unitAllowed, type UnitCode } from "@permitzip/bim-units";
import { PART_CATEGORIES, paramNamed, paramUnitBinding, paramValue, type PartCategory, type PartTypeDefinition } from "../parts";
import { elementsOfKind } from "../store";
import type { BimElement, ParamValue, PartInstance } from "../types";

/**
 * Commissioning checklists for any equipment (#2287): a template names the
 * equipment it is for (part categories and family names) and its steps. Each
 * placed part a template takes gets one row per step that applies to it.
 * A step drops out by what the part has (a connector, a section, a stated
 * value), and the checklist lists each step that dropped out with the reason,
 * so a short list is never read as a complete one. A step can name the design
 * value it checks against: the row shows that target read from the model (the
 * part's own value, else its type's), or says it is missing.
 *
 * Templates are supplied by the caller, never bundled: nothing here is any
 * commissioning guideline's form. Read only; results are recorded later.
 */

/** A condition on what a part has. Give exactly one of connector, section or param. */
export interface CommissioningCondition {
  /** The part's type has a connector of this domain (`duct`, `pipe`, `electrical`). */
  readonly connector?: string;
  /** With `connector`: only a connector of this system kind (`electrical.controls`, `exhaust_air`). */
  readonly systemKind?: string;
  /** The part's type has a section of this role (`fan`, `heating_coil`, `damper`). */
  readonly section?: string;
  /** The part (or its type) has a value for this parameter (blank text and `false` count as none). With `equals`: that value (text case-insensitive). */
  readonly param?: string;
  readonly equals?: string | number | boolean;
}

/** The design value a step checks against: the first of `param` the part has a value for. */
export interface CommissioningTarget {
  /** One parameter name, or names to try in order (`["airflow", "exhaust_cfm"]`). */
  readonly param: string | readonly string[];
  /** The unit to show it in (a unit code: `cfm`, `gpm`, `V`). A value in another unit of the same quantity is converted; a different quantity is withheld. */
  readonly unit?: string;
}

export interface CommissioningStep {
  /** Stable within the template: lower case, digits and underscores. */
  readonly key: string;
  /** What to check, as the checklist prints it. */
  readonly text: string;
  /** Every condition must hold, or the step drops out. */
  readonly when?: readonly CommissioningCondition[];
  /** No condition may hold, or the step drops out. */
  readonly unless?: readonly CommissioningCondition[];
  readonly target?: CommissioningTarget;
}

/** Which placed parts a template is for. Each list: omitted means no limit; an empty list takes nothing. Give at least one. */
export interface CommissioningApplies {
  readonly categories?: readonly PartCategory[];
  /** Family names, case-insensitive, whole names. */
  readonly families?: readonly string[];
}

export interface CommissioningTemplate {
  /** Stable id: letters, digits, `.`, `_`, `-`. */
  readonly id: string;
  /** What the checklist is called ("Fan functional checklist"). */
  readonly label: string;
  readonly applies: CommissioningApplies;
  readonly steps: readonly CommissioningStep[];
}

export interface CommissioningChecklistOptions {
  readonly templates: readonly CommissioningTemplate[];
  /** Only these parts, by id. Omitted: every part a template takes. Empty: none. */
  readonly elements?: readonly string[];
}

export type CommissioningTargetStatus =
  /** The step names no target. */
  | "none"
  /** Read from the model, in the step's unit when it gives one. */
  | "read"
  /** Read, but the parameter states no unit, so the step's unit is not confirmed. */
  | "no-unit"
  /** None of the named parameters has a value on this part. */
  | "missing"
  /** A value was found but can't be compared with the step's unit (another quantity, or not a number). */
  | "withheld";

export interface CommissioningTargetValue {
  readonly value: string | number | boolean;
  /** Its unit code; null when the parameter states none. */
  readonly unit: string | null;
  /** The parameter it came from. */
  readonly param: string;
  /** `instance`: the part's own value; `type`: its type's; `default`: the parameter's default; `formula`: worked from other values. */
  readonly basis: "instance" | "type" | "default" | "formula";
}

export interface CommissioningChecklistRow {
  readonly elementId: string;
  /** The part's mark; null when it has none. */
  readonly mark: string | null;
  readonly type: { readonly id: string; readonly label: string; readonly category: string };
  readonly template: string;
  readonly step: { readonly key: string; readonly text: string };
  readonly targetStatus: CommissioningTargetStatus;
  /** The design value, when one was found (also for `no-unit` and `withheld`, so the person sees what was there). */
  readonly target: CommissioningTargetValue | null;
  /** Why a target is missing, unconfirmed or withheld. */
  readonly reason?: string;
}

export interface CommissioningSkippedStep {
  readonly elementId: string;
  readonly mark: string | null;
  readonly template: string;
  readonly step: string;
  /** Why it dropped out: "no electrical connector", "gas connector present". */
  readonly because: string;
}

export interface CommissioningChecklistProblem {
  readonly elementId: string;
  readonly message: string;
}

export interface CommissioningChecklist {
  /** One per part and step that applies, sorted by mark, id, template order and step order. */
  readonly rows: readonly CommissioningChecklistRow[];
  /** Steps that dropped out, with the reason. */
  readonly skipped: readonly CommissioningSkippedStep[];
  /** The parts the checklist covers, by id, in row order. */
  readonly equipment: readonly string[];
  /** Counts over the rows and skipped steps above, and nothing else. */
  readonly counts: {
    readonly equipment: number;
    readonly steps: number;
    readonly targetsRead: number;
    readonly targetsMissing: number;
    readonly targetsUnconfirmed: number;
    readonly targetsWithheld: number;
    readonly skipped: number;
  };
  /** Parts a template takes that could not be read (their type is not in the model). */
  readonly problems: readonly CommissioningChecklistProblem[];
  /** Parts a template takes that are not placed yet. */
  readonly notPlaced: readonly string[];
  /** Named in `elements` but not in the model (deleted, or a typo). */
  readonly unknownElements: readonly string[];
  /** Named in `elements` and in the model, but no template takes them (not a part, or not the equipment a template is for). */
  readonly notCovered: readonly string[];
}

export const COMMISSIONING_TEMPLATES_MAX = 10;
export const COMMISSIONING_STEPS_MAX = 40;
export const COMMISSIONING_STEP_TEXT_MAX = 200;
export const COMMISSIONING_ELEMENTS_MAX = 2000;
const TEMPLATE_KEYS = ["id", "label", "applies", "steps"] as const;
const APPLIES_KEYS = ["categories", "families"] as const;
const STEP_KEYS = ["key", "text", "when", "unless", "target"] as const;
const CONDITION_KEYS = ["connector", "systemKind", "section", "param", "equals"] as const;
const TARGET_KEYS = ["param", "unit"] as const;
const OPTION_KEYS = ["templates", "elements"] as const;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const STEP_KEY = /^[a-z][a-z0-9_]{0,39}$/;
const NAME = /^[a-z][a-z0-9_.]{0,63}$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const words = (v: unknown, max: number): v is string => typeof v === "string" && v.trim() !== "" && v.length <= max && !/\p{Cc}/u.test(v);
const unknownKeys = (o: Record<string, unknown>, known: readonly string[]) => Object.keys(o).filter((k) => !known.includes(k));

function conditionProblem(c: unknown, where: string): string | null {
  if (!isObject(c)) return `${where}: each condition is { connector }, { section } or { param }`;
  const extra = unknownKeys(c, CONDITION_KEYS);
  if (extra.length) return `${where}: ${extra.join(", ")} isn't a condition key; use connector (with systemKind), section, or param (with equals)`;
  const kinds = (["connector", "section", "param"] as const).filter((k) => c[k] !== undefined);
  if (kinds.length !== 1) return `${where}: give exactly one of connector, section or param`;
  for (const k of kinds) if (typeof c[k] !== "string" || !NAME.test(c[k] as string)) return `${where}: ${k} must be a lower-case name such as ${k === "connector" ? "electrical" : k === "section" ? "fan" : "has_vfd"}`;
  if (c.systemKind !== undefined && (c.connector === undefined || typeof c.systemKind !== "string" || !NAME.test(c.systemKind))) return `${where}: systemKind goes with connector, as a lower-case name such as electrical.controls`;
  if (c.equals !== undefined && (c.param === undefined || !["string", "number", "boolean"].includes(typeof c.equals) || (typeof c.equals === "number" && !Number.isFinite(c.equals)))) return `${where}: equals goes with param, as a word, number or true/false`;
  return null;
}

/** Why a template can't be used, or null. */
export function commissioningTemplateProblem(t: unknown): string | null {
  if (!isObject(t)) return "a template is { id, label, applies, steps }";
  const extra = unknownKeys(t, TEMPLATE_KEYS);
  if (extra.length) return `${extra.join(", ")} isn't a template key; use ${TEMPLATE_KEYS.join(", ")}`;
  if (typeof t.id !== "string" || !ID.test(t.id)) return "a template id is letters, digits, dots, dashes or underscores (at most 80)";
  const name = `template ${t.id}`;
  if (!words(t.label, 120)) return `${name}: label must be words (at most 120 characters)`;
  if (!isObject(t.applies)) return `${name}: applies names the equipment it is for ({ categories, families })`;
  const extraApplies = unknownKeys(t.applies, APPLIES_KEYS);
  if (extraApplies.length) return `${name}: ${extraApplies.join(", ")} isn't an applies key; use categories or families`;
  if (t.applies.categories === undefined && t.applies.families === undefined) return `${name}: applies needs categories or families, so it doesn't take every part`;
  for (const k of APPLIES_KEYS) {
    const list = t.applies[k];
    if (list !== undefined && (!Array.isArray(list) || list.some((x) => !words(x, 120)))) return `${name}: applies.${k} must be a list of words`;
  }
  const unknownCats = ((t.applies.categories ?? []) as string[]).filter((c) => !(PART_CATEGORIES as readonly string[]).includes(c));
  if (unknownCats.length) return `${name}: ${unknownCats.map((c) => `"${c}"`).join(", ")} isn't a part category; use ${PART_CATEGORIES.join(", ")}`;
  if (!Array.isArray(t.steps) || t.steps.length === 0) return `${name}: give at least one step`;
  if (t.steps.length > COMMISSIONING_STEPS_MAX) return `${name}: at most ${COMMISSIONING_STEPS_MAX} steps`;
  const seen = new Set<string>();
  for (const [i, s] of t.steps.entries()) {
    const at = `${name} step ${i + 1}`;
    if (!isObject(s)) return `${at}: a step is { key, text, when?, unless?, target? }`;
    const extraStep = unknownKeys(s, STEP_KEYS);
    if (extraStep.length) return `${at}: ${extraStep.join(", ")} isn't a step key; use ${STEP_KEYS.join(", ")}`;
    if (typeof s.key !== "string" || !STEP_KEY.test(s.key)) return `${at}: key is lower case, digits and underscores, starting with a letter (at most 40)`;
    if (seen.has(s.key)) return `${at}: key ${s.key} is used twice`;
    seen.add(s.key);
    if (!words(s.text, COMMISSIONING_STEP_TEXT_MAX)) return `${at} (${s.key}): text must be words (at most ${COMMISSIONING_STEP_TEXT_MAX} characters)`;
    for (const list of ["when", "unless"] as const) {
      const conds = s[list];
      if (conds === undefined) continue;
      if (!Array.isArray(conds) || conds.length === 0) return `${at} (${s.key}): ${list} is a list of one or more conditions; leave it out for none`;
      for (const c of conds) {
        const p = conditionProblem(c, `${at} (${s.key}) ${list}`);
        if (p) return p;
      }
    }
    if (s.target !== undefined) {
      if (!isObject(s.target)) return `${at} (${s.key}): target is { param, unit? }`;
      const extraTarget = unknownKeys(s.target, TARGET_KEYS);
      if (extraTarget.length) return `${at} (${s.key}): ${extraTarget.join(", ")} isn't a target key; use param or unit`;
      const params = typeof s.target.param === "string" ? [s.target.param] : s.target.param;
      if (!Array.isArray(params) || params.length === 0 || params.length > 8 || params.some((p) => typeof p !== "string" || !NAME.test(p))) {
        return `${at} (${s.key}): target.param is a parameter name, or a list of up to 8 to try in order`;
      }
      if (s.target.unit !== undefined && (typeof s.target.unit !== "string" || !isUnitCode(s.target.unit))) return `${at} (${s.key}): target.unit "${String(s.target.unit)}" isn't a unit code (cfm, gpm, V, ft, Pa, …)`;
    }
  }
  return null;
}

/** Why checklist options can't be used, or null. */
export function commissioningChecklistOptionsProblem(options: unknown): string | null {
  if (!isObject(options)) return "give the options as { templates, elements? }";
  const extra = unknownKeys(options, OPTION_KEYS);
  if (extra.length) return `${extra.join(", ")} isn't an option; use templates or elements`;
  const templates = options.templates;
  if (!Array.isArray(templates) || templates.length === 0) return "give at least one template";
  if (templates.length > COMMISSIONING_TEMPLATES_MAX) return `at most ${COMMISSIONING_TEMPLATES_MAX} templates`;
  const ids = new Set<string>();
  for (const t of templates) {
    const p = commissioningTemplateProblem(t);
    if (p) return p;
    const id = (t as CommissioningTemplate).id;
    if (ids.has(id)) return `template ${id} is given twice`;
    ids.add(id);
  }
  const els = options.elements;
  if (els !== undefined) {
    if (!Array.isArray(els) || els.some((e) => typeof e !== "string")) return "elements must be a list of element ids";
    if (els.length > COMMISSIONING_ELEMENTS_MAX) return `at most ${COMMISSIONING_ELEMENTS_MAX} elements`;
  }
  return null;
}

type Elements = Readonly<Record<string, BimElement>>;

const lower = (s: string) => s.trim().toLowerCase();

function takes(t: CommissioningTemplate, def: PartTypeDefinition): boolean {
  const { categories, families } = t.applies;
  if (categories !== undefined && !categories.includes(def.category as PartCategory)) return false;
  if (families !== undefined && !families.some((f) => lower(f) === lower(def.familyName))) return false;
  return true;
}

/** The part's value for `name` and where it came from; null when it has none. Throws when a formula can't be worked out. */
function valueOf(def: PartTypeDefinition, part: PartInstance, name: string): { readonly value: ParamValue; readonly basis: CommissioningTargetValue["basis"] } | null {
  const p = paramNamed(def, name);
  const v = paramValue(def, part.values, name);
  if (v === undefined || (typeof v === "string" && v.trim() === "")) return null;
  if (typeof v === "number" && !Number.isFinite(v)) return null;
  const basis = p?.formula ? "formula" : part.values[name] !== undefined ? "instance" : def.typeValues[name] !== undefined ? "type" : "default";
  return { value: v, basis };
}

function holds(c: CommissioningCondition, def: PartTypeDefinition, part: PartInstance): boolean {
  if (c.connector !== undefined) return (def.connectors ?? []).some((k) => k.domain === c.connector && (c.systemKind === undefined || k.systemKind === c.systemKind));
  if (c.section !== undefined) return (def.sections ?? []).some((s) => s.role === c.section);
  if (c.param !== undefined) {
    let got: ReturnType<typeof valueOf> = null;
    try {
      got = valueOf(def, part, c.param);
    } catch {
      return false;
    }
    if (got === null) return false;
    if (c.equals === undefined) return got.value !== false;
    return typeof got.value === "string" && typeof c.equals === "string" ? lower(got.value) === lower(c.equals) : got.value === c.equals;
  }
  return false;
}

/** Why a condition stops a step: it failed under `when` (`lacks`) or held under `unless`. */
function conditionWords(c: CommissioningCondition, lacks: boolean): string {
  if (c.connector !== undefined) {
    const what = `${c.connector} connector${c.systemKind !== undefined ? ` (${c.systemKind})` : ""}`;
    return lacks ? `no ${what}` : `${what} present`;
  }
  if (c.section !== undefined) return lacks ? `no ${c.section} section` : `${c.section} section present`;
  if (c.equals === undefined) return lacks ? `no value for ${c.param}` : `${c.param} has a value`;
  return lacks ? `${c.param} is not ${String(c.equals)}` : `${c.param} is ${String(c.equals)}`;
}

/** Why a step drops out for this part ("no electrical connector"), or null when it applies. */
function dropsOut(step: CommissioningStep, def: PartTypeDefinition, part: PartInstance): string | null {
  for (const c of step.when ?? []) if (!holds(c, def, part)) return conditionWords(c, true);
  for (const c of step.unless ?? []) if (holds(c, def, part)) return conditionWords(c, false);
  return null;
}

const ROUND = (n: number) => Math.round(n * 1e6) / 1e6;

function targetOf(target: CommissioningTarget, def: PartTypeDefinition, part: PartInstance): Pick<CommissioningChecklistRow, "targetStatus" | "target" | "reason"> {
  const names = typeof target.param === "string" ? [target.param] : target.param;
  const unreadable: string[] = [];
  for (const name of names) {
    let got: ReturnType<typeof valueOf>;
    try {
      got = valueOf(def, part, name);
    } catch (e) {
      unreadable.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    if (got === null) continue;
    const p = paramNamed(def, name);
    const binding = p?.kind === "length" ? { kind: "length" as const, unit: "mm" as UnitCode } : p?.kind === "number" ? paramUnitBinding(p.unit) : null;
    const stated = binding && binding.kind !== "dimensionless" ? binding : null;
    const want = target.unit as UnitCode | undefined;
    if (typeof got.value !== "number") {
      if (want === undefined) return { targetStatus: "read", target: { value: got.value, unit: null, param: name, basis: got.basis } };
      return { targetStatus: "withheld", target: { value: got.value, unit: null, param: name, basis: got.basis }, reason: `${name} is not a number, so it can't be read in ${want}` };
    }
    if (!stated) {
      const target0 = { value: got.value, unit: null, param: name, basis: got.basis };
      return want === undefined
        ? { targetStatus: "read", target: target0 }
        : { targetStatus: "no-unit", target: target0, reason: `${name} states no unit, so ${want} is not confirmed` };
    }
    if (want === undefined || want === stated.unit) return { targetStatus: "read", target: { value: got.value, unit: stated.unit, param: name, basis: got.basis } };
    if (!unitAllowed(stated.kind, want)) {
      return { targetStatus: "withheld", target: { value: got.value, unit: stated.unit, param: name, basis: got.basis }, reason: `${name} is in ${stated.unit}, which can't be read as ${want}` };
    }
    return { targetStatus: "read", target: { value: ROUND(convert(got.value, stated.unit, want)), unit: want, param: name, basis: got.basis } };
  }
  const tried = names.join(", ");
  return { targetStatus: "missing", target: null, reason: unreadable.length ? `no readable value: ${unreadable.join("; ")}` : `no value for ${tried}` };
}

const COLLATOR = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * The checklist: one row per placed part a template takes and step that
 * applies to it, each with its design target, and every step that dropped
 * out. A part two templates take is listed under each. Throws when the
 * options are refused.
 */
export function commissioningChecklist(elements: Elements, options: CommissioningChecklistOptions): CommissioningChecklist {
  const refused = commissioningChecklistOptionsProblem(options);
  if (refused) throw new Error(refused);
  const named = options.elements ? [...new Set(options.elements.map((e) => e.trim()))] : null;
  const only = named ? new Set(named) : null;
  const unknownElements = named ? named.filter((id) => !Object.hasOwn(elements, id) || elements[id] === undefined).sort() : [];
  const covered = new Set<string>();
  const problems: CommissioningChecklistProblem[] = [];
  const notPlaced: string[] = [];
  const found: { part: PartInstance; def: PartTypeDefinition; typeId: string; templates: CommissioningTemplate[] }[] = [];
  for (const part of elementsOfKind(elements, "part")) {
    if (only && !only.has(part.id)) continue;
    const type = elements[part.typeId];
    if (type?.kind !== "part_type") {
      // Never dropped quietly: its type is unknown, so no template can say it isn't for this part.
      problems.push({ elementId: part.id, message: `${part.mark || part.id}: its part type ${part.typeId} isn't in the model, so it can't be checked` });
      covered.add(part.id);
      continue;
    }
    const templates = options.templates.filter((t) => takes(t, type.definition));
    if (templates.length === 0) continue;
    covered.add(part.id);
    if (part.planned !== undefined) {
      notPlaced.push(part.id);
      continue;
    }
    found.push({ part, def: type.definition, typeId: type.id, templates });
  }
  found.sort((a, b) => COLLATOR.compare(a.part.mark.trim(), b.part.mark.trim()) || a.part.id.localeCompare(b.part.id));
  const rows: CommissioningChecklistRow[] = [];
  const skipped: CommissioningSkippedStep[] = [];
  for (const { part, def, typeId, templates } of found) {
    const mark = part.mark.trim() || null;
    const type = { id: typeId, label: `${def.familyName}: ${def.typeName}`, category: def.category };
    for (const t of templates) {
      for (const step of t.steps) {
        const because = dropsOut(step, def, part);
        if (because !== null) {
          skipped.push({ elementId: part.id, mark, template: t.id, step: step.key, because });
          continue;
        }
        const target = step.target ? targetOf(step.target, def, part) : { targetStatus: "none" as const, target: null };
        rows.push({ elementId: part.id, mark, type, template: t.id, step: { key: step.key, text: step.text.trim() }, ...target });
      }
    }
  }
  const count = (s: CommissioningTargetStatus) => rows.filter((r) => r.targetStatus === s).length;
  problems.sort((a, b) => a.elementId.localeCompare(b.elementId));
  return {
    rows,
    skipped,
    equipment: found.map((f) => f.part.id),
    counts: {
      equipment: found.length, steps: rows.length, targetsRead: count("read"), targetsMissing: count("missing"),
      targetsUnconfirmed: count("no-unit"), targetsWithheld: count("withheld"), skipped: skipped.length,
    },
    problems,
    notPlaced: notPlaced.sort(),
    unknownElements,
    notCovered: named ? named.filter((id) => !unknownElements.includes(id) && !covered.has(id)).sort() : [],
  };
}

/** A target as a checklist prints it: "300 cfm", "MISSING", "WITHHELD", "—" for no target. */
export function commissioningTargetText(row: Pick<CommissioningChecklistRow, "targetStatus" | "target">): string {
  if (row.targetStatus === "none") return "-";
  if (row.targetStatus === "missing") return "MISSING";
  if (row.targetStatus === "withheld") return "WITHHELD";
  const t = row.target;
  if (!t) return "MISSING";
  const v = typeof t.value === "number" ? String(t.value) : String(t.value);
  return row.targetStatus === "no-unit" ? `${v} (NO UNIT)` : t.unit ? `${v} ${t.unit}` : v;
}
