// SPDX-License-Identifier: Apache-2.0
import type { UnitSystem } from "../display-units";
import { DEFAULT_SETTINGS, type BimElement, type ModelState } from "../types";
import type { CoordinationChangeEvent, CoordinationDependency, DependencySource, DependencyViewItem, PropertyDelta } from "./coordination";
import { bagFields, bagOf, captureElementBaseline, fieldMetaForElement, formatSizeOrProfile, lookupBagValue, normalizeFieldKey, sameField, sameSimpleValue, unitIn, UNITS_KEY } from "./coordination-values";

/**
 * The one rule for whether a dependency still holds (#2793).
 *
 * A dependency keeps the value someone accepted and which branch it came
 * from. A source branch is out of step when its value now is neither that one
 * nor one already reviewed there, and its own people set it: a value a branch
 * only inherited is reported by the branch that changed it.
 *
 * It compares values, never the event feed, so a trimmed, late or lost event
 * can't make a changed dependency look unchanged. A branch that can't be read
 * is reported as unread.
 */

/** The watched fields of one element, or null when the element isn't there. */
export type WatchedElement = Readonly<Record<string, unknown>> | null;
export type WatchedValues = Readonly<Record<string, WatchedElement>>;

/** What someone last reviewed on one branch. `revision` and `start` let a host skip reading a branch that hasn't moved. */
export interface ReviewedSource {
  readonly revision: number;
  /** The revision the branch itself started from then (a rebase renumbers revisions). */
  readonly start: number;
  readonly values: WatchedValues;
}

/** Just enough of a model to read watched values from: the elements asked for and the part types they use. */
export type WatchedModel = Pick<ModelState, "elements" | "settings">;

export interface Watch {
  readonly ids: readonly string[];
  readonly fields?: readonly string[];
}

/** What a dependency watches in the model: its elements, or its question's status and answer. Null: nothing in the model. */
export function watchOf(dep: Pick<CoordinationDependency, "kind" | "elementIds" | "fields" | "questionId">): Watch | null {
  if (dep.kind === "question") return dep.questionId ? { ids: [dep.questionId], fields: ["status", "answer"] } : null;
  if (dep.kind === "decision" || !dep.elementIds || dep.elementIds.length === 0) return null;
  return { ids: dep.elementIds, ...(dep.fields && dep.fields.length > 0 ? { fields: dep.fields } : {}) };
}

/** A model holding only `elements`, for `captureWatch` after a targeted read. */
export function partialModel(elements: Readonly<Record<string, BimElement | null>>, settings: ModelState["settings"] = DEFAULT_SETTINGS): WatchedModel {
  const kept: Record<string, BimElement> = {};
  for (const [id, el] of Object.entries(elements)) if (el) kept[id] = el;
  return { elements: kept, settings };
}

/** The part types these elements use, which a targeted read needs as well. */
export function watchedTypeIds(elements: Readonly<Record<string, BimElement | null | undefined>>, ids: readonly string[]): readonly string[] {
  const out = new Set<string>();
  for (const id of ids) {
    const el = elements[id];
    if (el?.kind === "part") out.add(el.typeId);
  }
  return [...out];
}

export function captureWatch(model: WatchedModel, watch: Watch): WatchedValues {
  const bags = captureElementBaseline(model, watch.ids, watch.fields);
  const out: Record<string, WatchedElement> = {};
  for (const id of watch.ids) {
    const el = model.elements[id];
    out[id] = bags[id] ?? (el && !("deleted" in el && el.deleted === true) ? {} : null);
  }
  return out;
}

/** Field name under which a dependency keeps who an element's presence came from. */
const PRESENCE = "__presence__";

const valueIn = (bag: Readonly<Record<string, unknown>>, field: string): unknown => bag[field] ?? null;

/** The same value in the same unit. */
function sameIn(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>, field: string): boolean {
  const value = valueIn(a, field);
  return sameSimpleValue(value, valueIn(b, field)) && (value === null || unitIn(a, field) === unitIn(b, field));
}

type Accepted = Pick<CoordinationDependency, "line" | "baselineLine" | "baselineFieldLines">;

function ownerOf(dep: Accepted, id: string, field: string): string {
  const owners = dep.baselineFieldLines?.[id];
  return owners?.[field] ?? dep.baselineLine ?? dep.line;
}

export function acceptedValues(dep: CoordinationDependency, watch: Watch): WatchedValues {
  const out: Record<string, WatchedElement> = {};
  for (const id of watch.ids) out[id] = dep.baselinePresence?.[id] === false ? null : (dep.baseline?.[id] ?? null);
  return out;
}

/** One branch's watched values now, ready to compare with a dependency. */
export interface SourceValues {
  /** The branch these values were read from. */
  readonly line: string;
  /** Branches whose accepted values this one now answers for: itself, and branches that merged into it. */
  readonly answersFor: ReadonlySet<string>;
  readonly live: WatchedValues;
  /** The values the branch started with. Absent: compare every value. */
  readonly start?: WatchedValues;
  /** The dependency names this branch as its source, so every value counts, inherited or not. */
  readonly direct: boolean;
}

export interface WatchedChange {
  readonly elementId: string;
  /** Null: the element itself appeared or went away. */
  readonly field: string | null;
  readonly previous: unknown;
  readonly next: unknown;
  readonly previousUnit?: string;
  readonly nextUnit?: string;
}

const fieldsToCompare = (watch: Watch, ...bags: readonly Readonly<Record<string, unknown>>[]): readonly string[] =>
  watch.fields ?? [...new Set(bags.flatMap(bagFields))].sort();

/** True when the branch's own people set this value (or, with no field, added or removed the element), so it can put a dependency out of step. */
function setHere(dep: Accepted, source: SourceValues, id: string, field: string | null): boolean {
  if (source.direct || !source.start || source.answersFor.has(ownerOf(dep, id, field ?? PRESENCE))) return true;
  const start = source.start[id];
  if (start === undefined) return true;
  const live = source.live[id] ?? null;
  if (field === null || live === null || start === null) return (start !== null) !== (live !== null);
  return !sameIn(start, live, field);
}

/** What changed on one branch since this dependency's owner last accepted or reviewed it. */
export function changesOn(dep: CoordinationDependency, watch: Watch, source: SourceValues): readonly WatchedChange[] {
  const accepted = acceptedValues(dep, watch);
  const reviewed = dep.reviewedLines?.[source.line]?.values;
  const out: WatchedChange[] = [];
  for (const id of watch.ids) {
    const live = source.live[id] ?? null;
    const base = accepted[id] ?? null;
    const seen = reviewed?.[id];
    if (live === null || base === null) {
      const present = live !== null;
      if (present === (base !== null) || (seen !== undefined && (seen !== null) === present)) continue;
      if (setHere(dep, source, id, null)) out.push({ elementId: id, field: null, previous: base !== null, next: present });
      continue;
    }
    for (const field of fieldsToCompare(watch, base, live)) {
      if (sameIn(base, live, field)) continue;
      if (seen && (field in seen || !watch.fields) && sameIn(seen, live, field)) continue;
      if (!setHere(dep, source, id, field)) continue;
      const previousUnit = unitIn(base, field);
      const nextUnit = unitIn(live, field);
      out.push({ elementId: id, field, previous: valueIn(base, field), next: valueIn(live, field), ...(previousUnit ? { previousUnit } : {}), ...(nextUnit ? { nextUnit } : {}) });
    }
  }
  return out;
}

/** The same, counting what was already reviewed there. */
export const differencesOn = (dep: CoordinationDependency, watch: Watch, source: SourceValues): readonly WatchedChange[] => changesOn({ ...dep, reviewedLines: {} }, watch, source);

/** Whether this branch no longer shows an accepted value, so work merged into it may have changed one. */
export function ownValuesMoved(dep: CoordinationDependency, watch: Watch, own: WatchedValues): boolean {
  const accepted = acceptedValues(dep, watch);
  return watch.ids.some((id) => {
    const base = accepted[id] ?? null;
    const now = own[id] ?? null;
    return base === null || now === null ? base !== now : fieldsToCompare(watch, base, now).some((field) => !sameIn(base, now, field));
  });
}

/** What a branch changed before it merged here, as long as this branch still shows it. */
export function mergedChanges(changes: readonly WatchedChange[], own: WatchedValues): readonly WatchedChange[] {
  return changes.filter(({ elementId, field, next, nextUnit }) => {
    const now = own[elementId] ?? null;
    return field === null ? (now !== null) === next : now !== null && sameSimpleValue(valueIn(now, field), next) && (next === null || unitIn(now, field) === nextUnit);
  });
}

/** A merged branch's values where this branch still shows them. Anything this branch has changed since is left as the merged branch found it. */
export function mergedValues(live: WatchedValues, start: WatchedValues, own: WatchedValues): WatchedValues {
  const out: Record<string, WatchedElement> = {};
  for (const [id, bag] of Object.entries(live)) {
    const now = own[id] ?? null;
    const first = start[id] ?? null;
    // A value the merged branch removed is one of its values too: where this branch kept it, it stays as it started.
    out[id] = bag === null || now === null ? (bag === now ? bag : first) : bagOf([...new Set([...bagFields(bag), ...bagFields(first ?? {})])].map((field) => {
      const from = sameIn(bag, now, field) ? bag : (first ?? {});
      return [field, valueIn(from, field), unitIn(from, field)] as const;
    }));
  }
  return out;
}

/** Sizes are kept as recorded and shown in the reader's units. */
export function watchedValueText(field: string, value: unknown, units: UnitSystem): unknown {
  const key = normalizeFieldKey(field);
  return key === "size" || key === "profile" ? (formatSizeOrProfile(value, units) ?? value) : value;
}

export function shownValues(values: WatchedValues, units: UnitSystem): Readonly<Record<string, Readonly<Record<string, unknown>>>> {
  const out: Record<string, Readonly<Record<string, unknown>>> = {};
  for (const [id, bag] of Object.entries(values)) {
    if (bag) out[id] = Object.fromEntries(Object.entries(bag).map(([field, value]) => [field, watchedValueText(field, value, units)]));
  }
  return out;
}

/** The same values without their units, for a reader who gets those separately. */
export function withoutUnits(values: Readonly<Record<string, Readonly<Record<string, unknown>>>>): Readonly<Record<string, Readonly<Record<string, unknown>>>> {
  return Object.fromEntries(Object.entries(values).map(([id, bag]) => [id, Object.fromEntries(bagFields(bag).map((field) => [field, bag[field]]))]));
}

export const presenceOf = (values: WatchedValues): Readonly<Record<string, boolean>> => Object.fromEntries(Object.entries(values).map(([id, bag]) => [id, bag !== null]));

export function changeAsDelta(change: WatchedChange, model: WatchedModel, line: string, lineName: string, units: UnitSystem): PropertyDelta {
  const from = { elementId: change.elementId, sourceLine: line, sourceBranchName: lineName };
  const meta = fieldMetaForElement(model, change.elementId, change.field ?? "element");
  const unit = change.nextUnit ?? (change.previousUnit === undefined ? meta?.unit : undefined);
  const label = meta?.elementLabel ? { elementLabel: meta.elementLabel } : {};
  if (change.field === null) {
    const words = (present: unknown) => (present === true ? "present" : change.next === false ? "removed" : "absent");
    return { field: "element", label: meta?.elementLabel ?? change.elementId, ...label, previous: words(change.previous), next: words(change.next), ...from };
  }
  const shortName = change.field.includes(".") ? change.field.slice(change.field.indexOf(".") + 1) : change.field;
  return {
    field: change.field,
    label: meta?.label ?? shortName.replace(/_/g, " "),
    ...label,
    previous: watchedValueText(change.field, change.previous, units),
    next: watchedValueText(change.field, change.next, units),
    ...(unit ? { unit } : change.next === null && change.previousUnit ? { unit: change.previousUnit } : {}),
    ...(change.next !== null && change.previous !== null && change.previousUnit !== undefined && change.previousUnit !== unit ? { previousUnit: change.previousUnit } : {}),
    ...from,
  };
}

// ------------------------------------------------------------------ recording and reviewing

/** The parts of a dependency a review changes. */
export type ReviewedParts = Pick<CoordinationDependency, "baseline" | "baselinePresence" | "baselineFieldLines" | "reviewedAbsentIds" | "reviewedLines" | "startValues">;

export type ReviewAction =
  /**
   * Accept what `source` shows for everything its people changed. `shown`: the
   * reviewer was shown what is waiting, so that is all it takes; sending it
   * twice takes nothing more.
   */
  | { readonly how: "adopt"; readonly source: SourceValues; readonly at: Omit<ReviewedSource, "values">; readonly shown?: boolean }
  /** Leave the accepted values and note what `source` shows as reviewed. */
  | { readonly how: "keep"; readonly source: SourceValues; readonly at: Omit<ReviewedSource, "values"> }
  /** Take back from this branch every value that came from a branch closed without merging. */
  | { readonly how: "recover"; readonly closed: ReadonlySet<string> };

interface Cell {
  present: boolean;
  owner: string;
  readonly fields: Map<string, { readonly value: unknown; readonly unit: string | undefined; readonly owner: string }>;
}

/**
 * The accepted values after recording, rewording, widening or reviewing a
 * dependency. Values already accepted stay; anything newly watched starts from
 * `own`, this branch's values now.
 */
export function reviewDependency(input: {
  readonly line: string;
  readonly watch: Watch;
  readonly existing?: CoordinationDependency;
  /** This branch's watched values and the model they came from (for parameter names). */
  readonly own: WatchedValues;
  readonly ownModel: WatchedModel;
  /** Newly watched elements this branch doesn't have, with the branch that does. */
  readonly found?: ReadonlyMap<string, { readonly line: string; readonly values: WatchedElement }>;
  /** Watched elements read whole on the branches their accepted values came from, for the names a whole element gives those values. */
  readonly named?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** What each branch above this one showed when this branch last agreed with it. */
  readonly startValues: Readonly<Record<string, WatchedValues>>;
  readonly closedLines: ReadonlySet<string>;
  readonly action?: ReviewAction;
}): ReviewedParts {
  const { existing, watch, own, action } = input;
  const before = existing ? watchOf(existing) : null;
  const cells = new Map<string, Cell>();
  const fromOwn = (id: string): Cell => {
    const away = own[id] ? undefined : input.found?.get(id);
    const bag = own[id] ?? away?.values ?? null;
    const owner = away?.line ?? input.line;
    return { present: bag !== null, owner, fields: cellFields(bag ?? {}, owner) };
  };
  const labelOf = (id: string, field: string) => fieldMetaForElement(input.ownModel, id, field)?.label;

  for (const id of watch.ids) {
    const known = existing !== undefined && before?.ids.includes(id) === true && (existing.baselinePresence?.[id] !== undefined || existing.baseline?.[id] !== undefined);
    if (!known) {
      cells.set(id, fromOwn(id));
      continue;
    }
    const bag = existing.baselinePresence?.[id] === false ? null : (existing.baseline?.[id] ?? null);
    const cell: Cell = { present: bag !== null, owner: ownerOf(existing, id, PRESENCE), fields: new Map() };
    cells.set(id, cell);
    if (!bag) continue;
    // Watching everything now, after naming some: each value goes under the name a whole element uses for it.
    const now = own[id] ?? {};
    const names = before?.fields && !watch.fields ? bagFields(now) : bagFields(bag);
    const taken = new Set<string>();
    for (const field of watch.fields ?? names) {
      const old = lookupBagValue(bag, field, (name) => labelOf(id, name));
      if (old.found) taken.add(old.key);
      cell.fields.set(field, old.found ? { value: old.value, unit: unitIn(bag, old.key), owner: ownerOf(existing, id, old.key) } : { value: valueIn(now, field), unit: unitIn(now, field), owner: input.line });
    }
    if (!watch.fields) {
      const derived = captureWatch(input.ownModel, { ids: [id], fields: bagFields(bag) })[id];
      // A value worked out from others (an element's `geometry`) is covered by those, so it goes once this branch agrees with it.
      for (const field of bagFields(bag)) {
        if (taken.has(field) || valueIn(bag, field) === null || (before?.fields && derived && sameIn(bag, derived, field))) continue;
        // This branch doesn't have the value, so the branch it came from says what a whole element calls it.
        const elsewhere = before?.fields ? lookupBagValue(input.named?.[id] ?? {}, field) : undefined;
        cell.fields.set(elsewhere?.found ? elsewhere.key : field, { value: bag[field], unit: unitIn(bag, field), owner: ownerOf(existing, id, field) });
      }
    }
  }

  const absent = new Set((existing?.reviewedAbsentIds ?? []).filter((id) => cells.get(id)?.present === false));
  /** An earlier note of this branch's or another's values, cut to what is watched now. Fields it never covered are left out. */
  const cut = (values: WatchedValues): WatchedValues => {
    if (before === null || (before.fields && !watch.fields)) return {};
    const out: Record<string, WatchedElement> = {};
    for (const id of watch.ids) {
      const bag = values[id];
      if (bag === undefined) continue;
      if (bag === null || !watch.fields) {
        out[id] = bag;
        continue;
      }
      out[id] = bagOf(watch.fields.flatMap((field) => {
        const got = lookupBagValue(bag, field, (name) => labelOf(id, name));
        return got.found ? [[field, got.value, unitIn(bag, got.key)] as const] : before.fields ? [] : [[field, null, undefined] as const];
      }));
    }
    return out;
  };
  const reviewed: Record<string, ReviewedSource> = {};
  for (const [line, record] of Object.entries(existing?.reviewedLines ?? {})) {
    if (!input.closedLines.has(line)) reviewed[line] = { ...record, values: cut(record.values) };
  }

  if (action?.how === "recover") {
    for (const [id, cell] of cells) {
      const now = own[id] ?? null;
      const owners = [cell.owner, ...[...cell.fields.values()].map((item) => item.owner)];
      if (!owners.some((owner) => action.closed.has(owner))) continue;
      if (now === null || !cell.present) {
        cells.set(id, fromOwn(id));
        if (now === null) absent.add(id);
        else absent.delete(id);
        continue;
      }
      if (action.closed.has(cell.owner)) cell.owner = input.line;
      for (const [field, item] of cell.fields) if (action.closed.has(item.owner)) cell.fields.set(field, { value: valueIn(now, field), unit: unitIn(now, field), owner: input.line });
    }
  } else if (action?.how === "adopt" && action.source.line === input.line && !(existing && differencesOn(existing, watch, action.source).length > 0)) {
    delete reviewed[input.line];
    for (const id of watch.ids) {
      const was = cells.get(id)?.present === true;
      const cell = fromOwn(id);
      cells.set(id, cell);
      if (cell.present) absent.delete(id);
      else if (was) absent.add(id);
    }
  } else if (action?.how === "adopt") {
    const { source } = action;
    // Taking what a branch just changed leaves alone what was kept from it before. With nothing new, a review written by hand takes everything.
    const earlier = existing && (action.shown === true || changesOn(existing, watch, source).length > 0) ? existing.reviewedLines?.[source.line]?.values : undefined;
    const keptBefore = (id: string, field: string, live: Readonly<Record<string, unknown>>) => {
      const bag = earlier?.[id];
      return bag != null && (field in bag || !watch.fields) && sameIn(bag, live, field);
    };
    const setBySource = (id: string, field: string | null) => setHere({ line: input.line, ...ownersFrom(cells) }, source, id, field);
    for (const id of watch.ids) {
      const cell = cells.get(id);
      const live = source.live[id] ?? null;
      if (!cell) continue;
      const was = earlier?.[id];
      if (was !== undefined && (was !== null) === (live !== null) && cell.present !== (live !== null)) continue;
      if (live === null) {
        if ((cell.present && setBySource(id, null)) || source.direct) {
          if (cell.present) absent.add(id);
          cells.set(id, { present: false, owner: source.line, fields: new Map() });
        }
        continue;
      }
      if (!cell.present) {
        if (absent.has(id) && !setBySource(id, null)) continue;
        cells.set(id, { present: true, owner: source.line, fields: cellFields(live, source.line) });
        absent.delete(id);
        continue;
      }
      if (source.direct) cell.owner = source.line;
      for (const field of watch.fields ?? [...new Set([...cell.fields.keys(), ...bagFields(live)])]) {
        const had = cell.fields.get(field);
        if (sameIn(bagOf([[field, had?.value ?? null, had?.unit]]), live, field) ? !source.direct : keptBefore(id, field, live)) continue;
        if (setBySource(id, field)) cell.fields.set(field, { value: valueIn(live, field), unit: unitIn(live, field), owner: source.line });
      }
    }
  } else if (action) {
    // Keeping yours where the branch shows an element you don't have. One that no branch has was never shown to anyone.
    for (const id of watch.ids) if (cells.get(id)?.present === false && (action.source.live[id] ?? null) !== null) absent.add(id);
  }
  // This branch's own values need noting only when they were compared, after a branch they came from merged here.
  if (action && action.how !== "recover" && (action.source.line !== input.line || (existing && differencesOn(existing, watch, action.source).length > 0))) reviewed[action.source.line] = { ...action.at, values: action.source.live };

  const baseline: Record<string, Record<string, unknown>> = {};
  const presence: Record<string, boolean> = {};
  for (const [id, cell] of cells) {
    presence[id] = cell.present;
    if (cell.present) baseline[id] = bagOf([...cell.fields].map(([field, item]) => [field, item.value ?? null, item.unit] as const));
  }
  // What a branch above showed at the start is fixed when first recorded, so pulling its changes in later can't hide them.
  const startValues = Object.fromEntries(
    Object.entries(input.startValues).map(([line, now]) => {
      const first = existing?.startValues?.[line] ?? {};
      const merged = watch.ids.map((id) => {
        const old = first[id];
        const bag = now[id] ?? {};
        if (old === undefined || old === null) return [id, old === null ? null : (now[id] ?? null)];
        return [id, bagOf((watch.fields ?? [...new Set([...bagFields(bag), ...(before?.fields ? [] : bagFields(old))])]).map((field) => {
          const got = lookupBagValue(old, field, (name) => labelOf(id, name));
          return got.found ? [field, got.value, unitIn(old, got.key)] as const : [field, valueIn(before?.fields ? bag : {}, field), before?.fields ? unitIn(bag, field) : undefined] as const;
        }))];
      });
      return [line, Object.fromEntries(merged)];
    }),
  );
  return {
    baseline,
    baselinePresence: presence,
    baselineFieldLines: ownersFrom(cells).baselineFieldLines,
    ...(absent.size > 0 ? { reviewedAbsentIds: [...absent] } : {}),
    ...(Object.keys(reviewed).length > 0 ? { reviewedLines: reviewed } : {}),
    ...(Object.keys(startValues).length > 0 ? { startValues } : {}),
  };
}

/**
 * Accepting one branch's value doesn't make another look changed. A branch
 * that agreed with the old value is noted at what it showed, and speaks up
 * again when it changes.
 */
export function stillQuiet(before: CoordinationDependency, after: CoordinationDependency, watch: Watch, others: readonly { readonly source: SourceValues; readonly at: Omit<ReviewedSource, "values"> }[]): ReviewedParts["reviewedLines"] {
  const out: Record<string, ReviewedSource> = { ...after.reviewedLines };
  for (const { source, at } of others) {
    if (changesOn(after, watch, source).length > 0 && changesOn(before, watch, source).length === 0) out[source.line] = { ...at, values: source.live };
  }
  return out;
}

function ownersFrom(cells: ReadonlyMap<string, Cell>): { readonly baselineFieldLines: Readonly<Record<string, Readonly<Record<string, string>>>> } {
  const out: Record<string, Record<string, string>> = {};
  for (const [id, cell] of cells) out[id] = { [PRESENCE]: cell.owner, ...Object.fromEntries([...cell.fields].map(([field, item]) => [field, item.owner])) };
  return { baselineFieldLines: out };
}

const cellFields = (bag: Readonly<Record<string, unknown>>, owner: string): Cell["fields"] => new Map(bagFields(bag).map((field) => [field, { value: bag[field], unit: unitIn(bag, field), owner }]));

/** Every other branch an accepted value came from. */
export function acceptedFromLines(dep: CoordinationDependency): ReadonlySet<string> {
  const out = new Set<string>();
  if (dep.baselineFieldLines) for (const owners of Object.values(dep.baselineFieldLines)) for (const line of Object.values(owners)) out.add(line);
  else if (dep.baselineLine) out.add(dep.baselineLine);
  out.delete(dep.line);
  return out;
}

/** What this branch shows for each accepted value that came from a branch closed without merging. */
export function recoveredValues(dep: CoordinationDependency, watch: Watch, own: WatchedValues, closed: ReadonlySet<string>): WatchedValues {
  const accepted = acceptedValues(dep, watch);
  const out: Record<string, WatchedElement> = {};
  for (const id of watch.ids) {
    const bag = accepted[id] ?? null;
    const now = own[id] ?? null;
    const fields = bag === null ? [] : bagFields(bag).filter((field) => closed.has(ownerOf(dep, id, field)));
    if (fields.length === 0 && !closed.has(ownerOf(dep, id, PRESENCE))) continue;
    out[id] = now === null || bag === null ? now : bagOf(fields.map((field) => [field, valueIn(now, field), unitIn(now, field)] as const));
  }
  return out;
}

/** The first watched value that no longer matches what a reviewer was shown, or null. */
export function reviewedValuesMoved(input: {
  readonly watch: Watch;
  readonly live: WatchedValues;
  readonly expected?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly expectedPresence?: Readonly<Record<string, boolean>>;
  readonly labelOf: (id: string, field: string) => string | undefined;
  /** Leave these alone: they aren't being taken from this branch. */
  readonly ignore?: (id: string, field: string) => boolean;
  /** `expected` is what a reader was shown, units and all, so a value shown without a unit had none. */
  readonly unitsShown?: boolean;
}): { readonly elementId: string; readonly field: string | null; readonly present: boolean } | null {
  for (const id of input.watch.ids) {
    const live = input.live[id] ?? null;
    const shown = input.expected?.[id];
    const present = input.expectedPresence?.[id] ?? (shown ? true : undefined);
    if (present !== undefined && present !== (live !== null)) return { elementId: id, field: null, present: live !== null };
    if (!shown || !live) continue;
    for (const field of new Set([...bagFields(shown), ...(input.watch.fields ? [] : bagFields(live))])) {
      if (input.ignore?.(id, field)) continue;
      const labelOf = (name: string) => input.labelOf(id, name);
      const now = lookupBagValue(live, field, labelOf);
      const then = lookupBagValue(shown, field, labelOf);
      if (!sameAsShown(field, now.found ? now.value : null, then.found ? then.value : null)) return { elementId: id, field, present: true };
      // Values someone wrote out by hand carry no units.
      if ((input.unitsShown === true || UNITS_KEY in shown) && now.found && then.found && now.value != null && unitIn(live, now.key) !== unitIn(shown, then.key)) return { elementId: id, field, present: true };
    }
  }
  return null;
}

/** A shown size is text in the reader's units, so it matches the stored size in either system. */
function sameAsShown(field: string, stored: unknown, shown: unknown): boolean {
  if (sameSimpleValue(stored ?? null, shown ?? null)) return true;
  return typeof shown === "string" && typeof stored !== "string" && (watchedValueText(field, stored, "metric") === shown || watchedValueText(field, stored, "imperial") === shown);
}

// ------------------------------------------------------------------ updates in the feed

/** Whether a change in the feed is about a watched field. For words and hints only: `changesOn` decides status. */
export function eventTouches(ev: CoordinationChangeEvent, watch: Watch, typeIds: readonly string[], labelOf: (id: string, field: string) => string | undefined = () => undefined): boolean {
  if (ev.kind !== "element_changed" && ev.kind !== "element_removed") return false;
  const ids = new Set([...watch.ids, ...typeIds]);
  const direct = ev.elementId !== undefined && ids.has(ev.elementId);
  if (!direct && !(ev.elementKind === "part_type" && (ev.connectedIds ?? []).some((id) => ids.has(id)))) return false;
  if (!watch.fields || ev.kind === "element_removed" || ev.created === true) return true;
  const fields = new Set(watch.fields.flatMap((field) => [field, ...watch.ids.map((id) => labelOf(id, field) ?? field)]).map(normalizeFieldKey));
  return ev.deltas.some((d) => fields.has(normalizeFieldKey(d.field)) || (d.label !== undefined && fields.has(normalizeFieldKey(d.label))));
}

/** Whether a handoff note names something this dependency watches. */
export function handoffConcerns(ev: CoordinationChangeEvent, dep: Pick<CoordinationDependency, "elementIds" | "derivedElementIds" | "questionId">): boolean {
  if (ev.kind !== "handoff_note") return false;
  const named = new Set([...(ev.connectedIds ?? []), ...(ev.elementId ? [ev.elementId] : [])]);
  return [...(dep.elementIds ?? []), ...(dep.derivedElementIds ?? []), ...(dep.questionId ? [dep.questionId] : [])].some((id) => named.has(id));
}

/** Handoffs are acknowledged one source branch at a time, up to the last one the reader saw. */
export function handoffWaits(ev: CoordinationChangeEvent, dep: CoordinationDependency): boolean {
  return ev.sourceLine !== dep.line && handoffConcerns(ev, dep) && ev.seq > (dep.reviewedEventSeqs?.[ev.sourceLine] ?? dep.createdSeq ?? dep.baselineSeq ?? 0);
}

/** Whether a review of this dependency already covered everything `ev` reports. */
export function eventReviewed(ev: CoordinationChangeEvent, dep: CoordinationDependency): boolean {
  if (ev.kind === "handoff_note") return handoffConcerns(ev, dep) && ev.seq <= (dep.reviewedEventSeqs?.[ev.sourceLine] ?? 0);
  const watch = watchOf(dep);
  if (!watch || (ev.sourceRevision ?? Number.POSITIVE_INFINITY) > (dep.reviewedLines?.[ev.sourceLine]?.revision ?? -1)) return false;
  const about = (fields?: readonly string[]) => eventTouches(ev, { ids: watch.ids, ...(fields ? { fields } : {}) }, dep.derivedElementIds ?? []);
  return watch.fields ? about(watch.fields) && ev.deltas.every((delta) => watch.fields?.some((field) => [delta.field, delta.label ?? delta.field].some((name) => sameField(name, field)))) : about();
}

// ------------------------------------------------------------------ asking for a review

/** What to save to review a dependency, with what its reader was shown so a later change refuses it. */
export interface DependencyReviewItem extends Pick<CoordinationDependency, "id" | "origin" | "kind" | "assumption" | "claimId" | "targetLine" | "elementIds" | "fields" | "questionId" | "decisionId"> {
  readonly reviewFromLine?: string;
  readonly keepBaseline?: boolean;
  readonly expectedBaseline?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly expectedPresence?: Readonly<Record<string, boolean>>;
  readonly expectedSourceRevision?: number;
  readonly expectedEventSeq?: number;
  /** The wording its reader was shown. The save is refused if someone has reworded, retargeted or removed the dependency since. */
  readonly expectedAssumption?: string;
}

export type DependencyReviewRequest = { readonly ok: true; readonly item: DependencyReviewItem; readonly source?: DependencySource } | { readonly ok: false; readonly reason: string };

/**
 * Turns "use theirs" or "keep ours" for a dependency someone was shown into
 * the request that saves it. The editor and scripts both use it, so a review
 * always carries the values, handoffs and decisions it was made from.
 */
export function dependencyReviewRequest(
  dep: DependencyViewItem,
  /** The branch the dependency is on. */
  here: string,
  accept: "theirs" | "ours",
  /** The branch to review, by id or name. Needed only when several changed. */
  from?: string,
): DependencyReviewRequest {
  if (dep.sourceRedacted) return { ok: false, reason: "This depends on a branch you can't open. Ask for access to it, or remove the dependency." };
  const item: DependencyReviewItem = {
    id: dep.id,
    origin: dep.origin,
    kind: dep.kind,
    assumption: dep.assumption,
    expectedAssumption: dep.assumption,
    ...(dep.claimId ? { claimId: dep.claimId } : {}),
    ...(dep.targetLine && !dep.targetClosedUnmerged ? { targetLine: dep.targetLine } : {}),
    ...(dep.elementIds ? { elementIds: dep.elementIds } : {}),
    ...(dep.fields ? { fields: dep.fields } : {}),
    ...(dep.questionId ? { questionId: dep.questionId } : {}),
    ...(dep.decisionId ? { decisionId: dep.decisionId } : {}),
    ...(dep.evaluatedAtSeq !== undefined ? { expectedEventSeq: dep.evaluatedAtSeq } : {}),
  };
  const sources = dep.sources ?? [];
  const wanted = from?.trim().toLowerCase();
  const read = sources.filter((source) => source.unread !== true);
  const names = (list: readonly DependencySource[]) => list.map((source) => `"${source.lineName}"`).join(", ");
  const source = wanted === undefined ? (read.length === 1 ? read[0] : undefined) : sources.find((each) => each.line.toLowerCase() === wanted || each.lineName.toLowerCase() === wanted);
  if (source?.unread) return { ok: false, reason: `"${source.lineName}" couldn't be read just now, so there is nothing to review yet. Read the board again with focusLine: "${source.lineName}".` };
  if (source) {
    return {
      ok: true,
      source,
      item: {
        ...item,
        reviewFromLine: source.line,
        ...(accept === "ours" || source.drifts.length === 0 ? { keepBaseline: true } : {}),
        ...(source.liveBaseline ? { expectedBaseline: source.liveBaseline } : {}),
        ...(source.livePresence ? { expectedPresence: source.livePresence } : {}),
        ...(!source.liveBaseline && !source.livePresence && source.revision !== undefined ? { expectedSourceRevision: source.revision } : {}),
      },
    };
  }
  if (wanted !== undefined) return { ok: false, reason: read.length > 0 ? `"${from}" has nothing to review here. Changed: ${names(read)}.` : `"${from}" has nothing to review here.` };
  if (read.length > 1) return { ok: false, reason: `Several branches changed this: ${names(read)}. Say which one with from.` };
  if (dep.closedBaselineLines && dep.closedBaselineLines.length > 0) {
    return {
      ok: true,
      item: {
        ...item,
        reviewFromLine: here,
        ...(dep.recoveryBaseline ? { expectedBaseline: dep.recoveryBaseline } : {}),
        ...(dep.recoveryPresence ? { expectedPresence: dep.recoveryPresence } : {}),
      },
    };
  }
  if (sources.length > 0) return { ok: false, reason: `${names(sources)} couldn't be read just now. Read the board again before reviewing.` };
  // A confirmed decision, or values never recorded: saving it again is the review.
  return { ok: true, item };
}
