// SPDX-License-Identifier: Apache-2.0
import type { UnitSystem } from "../display-units";
import { DEFAULT_SETTINGS, type BimElement, type ModelState } from "../types";
import type { CoordinationChangeEvent, CoordinationDependency, DependencySource, DependencyViewItem, PropertyDelta } from "./coordination";
import { captureElementBaseline, fieldMetaForElement, formatSizeOrProfile, lookupBagValue, normalizeFieldKey, sameField, sameSimpleValue } from "./coordination-values";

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
}

const fieldsToCompare = (watch: Watch, ...bags: readonly Readonly<Record<string, unknown>>[]): readonly string[] =>
  watch.fields ?? [...new Set(bags.flatMap((bag) => Object.keys(bag)))].sort();

/** True when the branch's own people set this value, so it can put a dependency out of step. */
function setHere(dep: Accepted, source: SourceValues, id: string, field: string | null, next: unknown): boolean {
  if (source.direct || !source.start || source.answersFor.has(ownerOf(dep, id, field ?? PRESENCE))) return true;
  const start = source.start[id];
  if (start === undefined) return true;
  if (field === null) return (start !== null) !== next;
  return start === null || !sameSimpleValue(valueIn(start, field), next);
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
      if (setHere(dep, source, id, null, present)) out.push({ elementId: id, field: null, previous: base !== null, next: present });
      continue;
    }
    for (const field of fieldsToCompare(watch, base, live)) {
      const next = valueIn(live, field);
      if (sameSimpleValue(valueIn(base, field), next)) continue;
      if (seen && (field in seen || !watch.fields) && sameSimpleValue(valueIn(seen, field), next)) continue;
      if (setHere(dep, source, id, field, next)) out.push({ elementId: id, field, previous: valueIn(base, field), next });
    }
  }
  return out;
}

/** Whether this branch no longer shows an accepted value, so work merged into it may have changed one. */
export function ownValuesMoved(dep: CoordinationDependency, watch: Watch, own: WatchedValues): boolean {
  const accepted = acceptedValues(dep, watch);
  return watch.ids.some((id) => {
    const base = accepted[id] ?? null;
    const now = own[id] ?? null;
    return base === null || now === null ? base !== now : fieldsToCompare(watch, base, now).some((field) => !sameSimpleValue(valueIn(base, field), valueIn(now, field)));
  });
}

/** What a branch changed before it merged here, as long as this branch still shows it. */
export function mergedChanges(changes: readonly WatchedChange[], own: WatchedValues): readonly WatchedChange[] {
  return changes.filter(({ elementId, field, next }) => {
    const now = own[elementId] ?? null;
    return field === null ? (now !== null) === next : now !== null && sameSimpleValue(valueIn(now, field), next);
  });
}

/** A merged branch's values where this branch still shows them. Anything this branch has changed since is left as the merged branch found it. */
export function mergedValues(live: WatchedValues, start: WatchedValues, own: WatchedValues): WatchedValues {
  const out: Record<string, WatchedElement> = {};
  for (const [id, bag] of Object.entries(live)) {
    const now = own[id] ?? null;
    const first = start[id] ?? null;
    out[id] = bag === null || now === null ? (bag === now ? bag : first) : Object.fromEntries(Object.entries(bag).map(([field, value]) => [field, sameSimpleValue(value ?? null, valueIn(now, field)) ? value : valueIn(first ?? {}, field)]));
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

export const presenceOf = (values: WatchedValues): Readonly<Record<string, boolean>> => Object.fromEntries(Object.entries(values).map(([id, bag]) => [id, bag !== null]));

export function changeAsDelta(change: WatchedChange, model: WatchedModel, line: string, lineName: string, units: UnitSystem): PropertyDelta {
  const from = { elementId: change.elementId, sourceLine: line, sourceBranchName: lineName };
  const meta = fieldMetaForElement(model, change.elementId, change.field ?? "element");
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
    ...(meta?.unit ? { unit: meta.unit } : {}),
    ...from,
  };
}

// ------------------------------------------------------------------ recording and reviewing

/** The parts of a dependency a review changes. */
export type ReviewedParts = Pick<CoordinationDependency, "baseline" | "baselinePresence" | "baselineFieldLines" | "reviewedAbsentIds" | "reviewedLines" | "startValues">;

export type ReviewAction =
  /** Accept what `source` shows for everything its people changed. */
  | { readonly how: "adopt"; readonly source: SourceValues; readonly at: Omit<ReviewedSource, "values"> }
  /** Leave the accepted values and note what `source` shows as reviewed. */
  | { readonly how: "keep"; readonly source: SourceValues; readonly at: Omit<ReviewedSource, "values"> }
  /** Take back from this branch every value that came from a branch closed without merging. */
  | { readonly how: "recover"; readonly closed: ReadonlySet<string> };

interface Cell {
  present: boolean;
  owner: string;
  readonly fields: Map<string, { readonly value: unknown; readonly owner: string }>;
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
    return { present: bag !== null, owner, fields: new Map(Object.entries(bag ?? {}).map(([field, value]) => [field, { value, owner }])) };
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
    const taken = new Set<string>();
    for (const field of watch.fields ?? [...new Set([...Object.keys(bag), ...(before?.fields ? Object.keys(own[id] ?? {}) : [])])]) {
      if (!watch.fields && taken.has(field)) continue;
      const old = lookupBagValue(bag, field, (name) => labelOf(id, name));
      if (old.found) {
        taken.add(old.key);
        cell.fields.set(field, { value: old.value, owner: ownerOf(existing, id, old.key) });
      } else {
        cell.fields.set(field, { value: valueIn(own[id] ?? {}, field), owner: input.line });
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
      const kept: Record<string, unknown> = {};
      for (const field of watch.fields) {
        const got = lookupBagValue(bag, field, (name) => labelOf(id, name));
        if (got.found || !before.fields) kept[field] = got.found ? got.value : null;
      }
      out[id] = kept;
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
      for (const [field, item] of cell.fields) if (action.closed.has(item.owner)) cell.fields.set(field, { value: valueIn(now, field), owner: input.line });
    }
  } else if (action?.how === "adopt" && action.source.line === input.line) {
    for (const id of watch.ids) {
      const cell = fromOwn(id);
      cells.set(id, cell);
      if (cell.present) absent.delete(id);
      else absent.add(id);
    }
  } else if (action?.how === "adopt") {
    const { source } = action;
    // Taking what a branch just changed leaves alone what was kept from it before. With nothing new, it takes everything.
    const earlier = existing && changesOn(existing, watch, source).length > 0 ? existing.reviewedLines?.[source.line]?.values : undefined;
    const keptBefore = (id: string, field: string, next: unknown) => {
      const bag = earlier?.[id];
      return bag != null && (field in bag || !watch.fields) && sameSimpleValue(valueIn(bag, field), next);
    };
    const setBySource = (id: string, field: string | null, next: unknown) => setHere({ line: input.line, ...ownersFrom(cells) }, source, id, field, next);
    for (const id of watch.ids) {
      const cell = cells.get(id);
      const live = source.live[id] ?? null;
      if (!cell) continue;
      const was = earlier?.[id];
      if (was !== undefined && (was !== null) === (live !== null) && cell.present !== (live !== null)) continue;
      if (live === null) {
        if ((cell.present && setBySource(id, null, false)) || source.direct) {
          cells.set(id, { present: false, owner: source.line, fields: new Map() });
          absent.add(id);
        }
        continue;
      }
      if (!cell.present) {
        if (absent.has(id) && !setBySource(id, null, true)) continue;
        cells.set(id, { present: true, owner: source.line, fields: new Map(Object.entries(live).map(([field, value]) => [field, { value, owner: source.line }])) });
        absent.delete(id);
        continue;
      }
      if (source.direct) cell.owner = source.line;
      for (const field of watch.fields ?? [...new Set([...cell.fields.keys(), ...Object.keys(live)])]) {
        const next = valueIn(live, field);
        if (sameSimpleValue(cell.fields.get(field)?.value ?? null, next) ? !source.direct : keptBefore(id, field, next)) continue;
        if (setBySource(id, field, next)) cell.fields.set(field, { value: next, owner: source.line });
      }
    }
  } else if (action) {
    for (const id of watch.ids) if (cells.get(id)?.present === false) absent.add(id);
  }
  if (action && action.how !== "recover" && action.source.line !== input.line) reviewed[action.source.line] = { ...action.at, values: action.source.live };

  const baseline: Record<string, Record<string, unknown>> = {};
  const presence: Record<string, boolean> = {};
  for (const [id, cell] of cells) {
    presence[id] = cell.present;
    if (cell.present) baseline[id] = Object.fromEntries([...cell.fields].map(([field, item]) => [field, item.value ?? null]));
  }
  // What a branch above showed at the start is fixed when first recorded, so pulling its changes in later can't hide them.
  const startValues = Object.fromEntries(
    Object.entries(input.startValues).map(([line, now]) => {
      const first = cut(existing?.startValues?.[line] ?? {});
      const merged = watch.ids.map((id) => [id, first[id] === undefined ? (now[id] ?? null) : first[id] === null ? null : { ...now[id], ...first[id] }]);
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
    const fields = bag === null ? [] : Object.keys(bag).filter((field) => closed.has(ownerOf(dep, id, field)));
    if (fields.length === 0 && !closed.has(ownerOf(dep, id, PRESENCE))) continue;
    out[id] = now === null || bag === null ? now : Object.fromEntries(fields.map((field) => [field, valueIn(now, field)]));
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
}): { readonly elementId: string; readonly field: string | null; readonly present: boolean } | null {
  for (const id of input.watch.ids) {
    const live = input.live[id] ?? null;
    const shown = input.expected?.[id];
    const present = input.expectedPresence?.[id] ?? (shown ? true : undefined);
    if (present !== undefined && present !== (live !== null)) return { elementId: id, field: null, present: live !== null };
    if (!shown || !live) continue;
    for (const field of new Set([...Object.keys(shown), ...(input.watch.fields ? [] : Object.keys(live))])) {
      if (input.ignore?.(id, field)) continue;
      const labelOf = (name: string) => input.labelOf(id, name);
      const now = lookupBagValue(live, field, labelOf);
      const then = lookupBagValue(shown, field, labelOf);
      if (!sameAsShown(field, now.found ? now.value : null, then.found ? then.value : null)) return { elementId: id, field, present: true };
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
