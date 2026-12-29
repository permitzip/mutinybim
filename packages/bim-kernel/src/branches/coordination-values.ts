// SPDX-License-Identifier: Apache-2.0
import { lengthText, unitSystemOf, type UnitSystem } from "../display-units";
import { filterPrivateNotesFor } from "../graph/record-bedrock";
import type { BimElement } from "../types";
import type { PropertyDelta } from "./coordination";
import type { WatchedModel } from "./coordination-review";

/**
 * Reads the values a coordination dependency watches from an element: its own
 * fields, its part type's parameters and its shape, with labels and units.
 * Private notes never leave this module (#2793).
 */

export const IGNORED_DIFF_KINDS = new Set([
  "view",
  "viewport",
  "sheet_markup",
  "view_template",
  "graphic_style",
  "graphic_style_set",
]);

export function readElementString(el: BimElement, key: string): string | undefined {
  const raw: unknown = Reflect.get(el, key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

export function coordinationElementLabel(el: BimElement | undefined, id: string): string {
  if (!el) return id;
  if (el.kind === "part_type") {
    const def: unknown = Reflect.get(el, "definition");
    const tn: unknown = def && typeof def === "object" ? Reflect.get(def, "typeName") : undefined;
    if (typeof tn === "string" && tn.trim()) return tn.trim();
  }
  const mark = readElementString(el, "mark");
  const number = readElementString(el, "number");
  const name = readElementString(el, "name");
  if (mark) return mark;
  if (name && number) return `${name} ${number}`;
  if (name) return name;
  if (number) return `${el.kind} ${number}`;
  return id;
}

function readValuesRecord(el: BimElement, model?: WatchedModel): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  if (el.kind === "part_type") {
    const def: unknown = Reflect.get(el, "definition");
    if (def && typeof def === "object") {
      const tv: unknown = Reflect.get(def, "typeValues");
      if (tv && typeof tv === "object" && !Array.isArray(tv)) {
        for (const [k, v] of Object.entries(tv as Record<string, unknown>)) {
          if (v !== undefined) out[`typeValues.${k}`] = v;
        }
      }
    }
  } else if (el.kind === "part" && model) {
    const typeId = readElementString(el, "typeId");
    const pt = typeId ? model.elements[typeId] : undefined;
    if (pt && pt.kind === "part_type") {
      const def: unknown = Reflect.get(pt, "definition");
      const tv: unknown = def && typeof def === "object" ? Reflect.get(def, "typeValues") : undefined;
      if (tv && typeof tv === "object" && !Array.isArray(tv)) {
        for (const [k, v] of Object.entries(tv as Record<string, unknown>)) {
          if (v !== undefined) out[`typeValues.${k}`] = v;
        }
      }
    }
  }
  for (const bagKey of ["values", "typeValues", "parameters", "properties"] as const) {
    const raw: unknown = Reflect.get(el, bagKey);
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (v !== undefined) out[`${bagKey}.${k}`] = v;
      }
    }
  }
  return out;
}

const NON_DISPLAY_UNITS = new Set(["none", "dimensionless", "unitless", "count"]);

const UNIT_SYMBOL_MAP: Readonly<Record<string, string>> = {
  a: "A",
  v: "V",
  w: "W",
  kw: "kW",
  hp: "HP",
  psi: "psi",
  lb: "lb",
  lbs: "lb",
  kg: "kg",
  mm: "mm",
  in: "in.",
  ft: "ft",
};

function displayUnit(unit?: string): string | undefined {
  if (!unit) return undefined;
  const trimmed = unit.trim();
  if (!trimmed || NON_DISPLAY_UNITS.has(trimmed.toLowerCase())) return undefined;
  return UNIT_SYMBOL_MAP[trimmed.toLowerCase()] ?? trimmed;
}

function paramMetaForValueField(model: WatchedModel, el: BimElement, field: string): { readonly label?: string; readonly unit?: string } | undefined {
  const dot = field.indexOf(".");
  if (dot <= 0) return undefined;
  const paramKey = field.slice(dot + 1);
  const pt = el.kind === "part_type" ? el : (() => {
    const typeId = readElementString(el, "typeId");
    return typeId ? model.elements[typeId] : undefined;
  })();
  if (!pt || pt.kind !== "part_type") return undefined;
  const def: unknown = Reflect.get(pt, "definition");
  const sources: unknown[] = [];
  if (def && typeof def === "object") {
    for (const k of ["parameters", "typeParams", "instanceParams"] as const) {
      const list: unknown = Reflect.get(def, k);
      if (Array.isArray(list)) {
        for (const item of list as readonly unknown[]) sources.push(item);
      }
    }
  }
  for (const k of ["parameters", "typeParams", "instanceParams"] as const) {
    const list: unknown = Reflect.get(pt, k);
    if (Array.isArray(list)) {
      for (const item of list as readonly unknown[]) sources.push(item);
    }
  }
  for (const p of sources) {
    if (!p || typeof p !== "object") continue;
    const pName: unknown = Reflect.get(p, "name") ?? Reflect.get(p, "key");
    if (pName === paramKey) {
      const unit = typeof Reflect.get(p, "unit") === "string" ? displayUnit(Reflect.get(p, "unit") as string) : undefined;
      const label: unknown = Reflect.get(p, "label");
      return {
        ...(typeof label === "string" && label.trim() ? { label: label.trim() } : {}),
        ...(unit ? { unit } : {}),
      };
    }
  }
  return undefined;
}

/** Key-order-independent canonical JSON serializer for baseline, checkpoint, and storage comparisons (safe across jsonb key reordering). */
export function canonicalCoordinationJson(v: unknown): string {
  if (v === undefined || v === null) return "null";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "null";
    return Object.is(v, -0) ? "0" : String(v);
  }
  if (typeof v === "boolean" || typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) {
    return `[${v.map((item) => canonicalCoordinationJson(item)).join(",")}]`;
  }
  if (typeof v === "object") {
    const rec = v as Record<string, unknown>;
    const keys = Object.keys(rec).sort();
    const parts: string[] = [];
    for (const k of keys) {
      const val = rec[k];
      if (val === undefined) continue;
      parts.push(`${JSON.stringify(k)}:${canonicalCoordinationJson(val)}`);
    }
    return `{${parts.join(",")}}`;
  }
  return "null";
}

function stripPrivateNotesDeep(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => stripPrivateNotesDeep(item));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "privateNote" || k === "privateNotes") continue;
    if (v !== undefined) out[k] = stripPrivateNotesDeep(v);
  }
  return out;
}

function sanitizeElementForCoordination(el: BimElement): BimElement {
  return filterPrivateNotesFor(el, null);
}

export function sameSimpleValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-6;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a === "object") return canonicalCoordinationJson(a) === canonicalCoordinationJson(b);
  return false;
}

export function formatObjectDeltaValue(v: Record<string, unknown>, units: UnitSystem = "metric"): string {
  if (typeof v.x === "number" && typeof v.y === "number") {
    return typeof v.z === "number"
      ? `(${Math.round(v.x)}, ${Math.round(v.y)}, ${Math.round(v.z)})`
      : `(${Math.round(v.x)}, ${Math.round(v.y)})`;
  }
  if (typeof v.kind === "string" && typeof v.elementId === "string") {
    const extras: string[] = [];
    if (typeof v.side === "string") extras.push(v.side);
    if (typeof v.stationMm === "number") extras.push(lengthText(v.stationMm, units));
    return `${v.kind} ${v.elementId}${extras.length > 0 ? ` (${extras.join(", ")})` : ""}`;
  }
  const parts: string[] = [];
  for (const k of Object.keys(v).sort().slice(0, 4)) {
    const item = v[k];
    if (item === undefined || item === null) continue;
    const text =
      typeof item === "string" || typeof item === "number" || typeof item === "boolean"
        ? String(item)
        : Array.isArray(item)
          ? `${item.length} items`
          : "…";
    parts.push(`${k}: ${text}`);
  }
  return parts.length > 0 ? parts.join(", ").slice(0, 80) : "updated";
}

export function formatDeltaValue(v: unknown, unit?: string, units: UnitSystem = "metric"): string {
  const shownUnit = displayUnit(unit);
  if (v === undefined || v === null) return "none";
  if (typeof v === "number") {
    const formatted = Number.isInteger(v) ? v.toLocaleString("en-US") : Number(v.toFixed(2)).toLocaleString("en-US");
    return shownUnit ? `${formatted} ${shownUnit}` : formatted;
  }
  if (typeof v === "string") {
    if (v.startsWith("obj:")) return "updated definition";
    return shownUnit ? `${v} ${shownUnit}` : v;
  }
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "object" && !Array.isArray(v)) {
    return formatObjectDeltaValue(v as Record<string, unknown>, units);
  }
  if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? "" : "s"}`;
  return canonicalCoordinationJson(v).slice(0, 80);
}

function pointAtKey(el: BimElement, key: string): { readonly x: number; readonly y: number; readonly z: number } | null {
  const p: unknown = Reflect.get(el, key);
  if (p && typeof p === "object") {
    const x: unknown = Reflect.get(p, "x");
    const y: unknown = Reflect.get(p, "y");
    const z: unknown = Reflect.get(p, "z");
    if (typeof x === "number" && typeof y === "number") {
      return { x: Math.round(x), y: Math.round(y), z: typeof z === "number" ? Math.round(z) : 0 };
    }
  }
  return null;
}

function positionOf(el: BimElement): { readonly x: number; readonly y: number; readonly z: number } | null {
  for (const key of ["position", "origin", "center"] as const) {
    const pt = pointAtKey(el, key);
    if (pt) return pt;
  }
  return null;
}

export function normalizeFieldKey(raw: string): string {
  const lower = raw.trim().toLowerCase();
  const stripped = lower.startsWith("values.") ? lower.slice(7) : lower.startsWith("typevalues.") ? lower.slice(11) : lower;
  return stripped.replace(/[\s-]+/g, "_");
}

export function formatSizeOrProfile(raw: unknown, units: UnitSystem): string | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const singleSizeMm =
    typeof obj.nominalMm === "number"
      ? obj.nominalMm
      : typeof obj.tradeSizeMm === "number"
        ? obj.tradeSizeMm
        : undefined;
  if (singleSizeMm !== undefined) {
    const qualifiers: string[] = [];
    for (const [k, v] of Object.entries(obj)) {
      if (k === "shape" || typeof v !== "string" || !v.trim()) continue;
      qualifiers.push(v.trim());
    }
    return `${lengthText(singleSizeMm, units)}${qualifiers.length > 0 ? ` ${qualifiers.join(" ")}` : ""}`;
  }
  if (typeof obj.diameter === "number") {
    return `Ø${lengthText(obj.diameter, units)}`;
  }
  if (typeof obj.width === "number" && typeof obj.height === "number") {
    return `${lengthText(obj.width, units)} × ${lengthText(obj.height, units)}`;
  }
  if (typeof obj.x === "number" && typeof obj.y === "number") {
    return `${lengthText(obj.x, units)} × ${lengthText(obj.y, units)}`;
  }
  return JSON.stringify(raw).slice(0, 80);
}

function outlineFingerprint(el: BimElement): string | null {
  const outline: unknown = Reflect.get(el, "outline");
  if (!Array.isArray(outline) || outline.length === 0) return null;
  const pts: string[] = [];
  for (const pt of outline) {
    if (pt && typeof pt === "object") {
      const x: unknown = Reflect.get(pt, "x");
      const y: unknown = Reflect.get(pt, "y");
      if (typeof x === "number" && typeof y === "number") {
        pts.push(`${Math.round(x)},${Math.round(y)}`);
      }
    }
  }
  return pts.length > 0 ? pts.join(";") : null;
}

const CANONICAL_IGNORE_KEYS = new Set<string>([
  "version",
  "authoredRev",
  "revision",
  "updatedAt",
  "createdAt",
  "privateNote",
  "privateNotes",
  "ownerId",
  "provenance",
  "valueBasis",
  "schemaVersion",
  "locked",
]);

function canonicalElementContent(el: BimElement): string {
  const safe = sanitizeElementForCoordination(el);
  const clean: Record<string, unknown> = {};
  for (const k of Object.keys(safe).sort()) {
    if (CANONICAL_IGNORE_KEYS.has(k)) continue;
    clean[k] = stripPrivateNotesDeep(Reflect.get(safe, k));
  }
  return canonicalCoordinationJson(clean);
}

function unitForScalarKey(key: string): string | undefined {
  if (key.endsWith("Mm") || key === "width" || key === "height" || key === "thickness" || key === "offset") return "mm";
  if (key === "rotationDeg" || key === "angleDeg") return "deg";
  if (key === "areaSqM") return "m²";
  return undefined;
}

const COORDINATION_META_KEYS = new Set<string>([
  "id", "kind", "deleted", "version", "authoredRev", "revision", "updatedAt", "createdAt", "privateNote", "privateNotes",
  "ownerId", "partition", "provenance", "valueBasis", "schemaVersion", "locked",
]);

/** Names, text and parameter values: never part of an element's shape. */
const NAMING_KEYS = new Set<string>(["mark", "name", "number", "description", "text", "note", "notes", "status", "answer", "values", "typeValues", "paramValues", "parameters", "properties"]);

const COORDINATION_META_OR_HANDLED_KEYS = new Set<string>([
  ...COORDINATION_META_KEYS,
  "definition", "values", "typeValues", "paramValues", "parameters", "position", "origin", "center", "start", "end", "outline",
]);

function compactObjectFingerprint(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object") return raw;
  const safe = stripPrivateNotesDeep(raw);
  return canonicalCoordinationJson(safe).length <= 512 ? safe : fingerprint(safe);
}

/** Parts of a part type's definition that say nothing about its shape. Anything else counts, so a new shape field is watched by default. */
const PART_TYPE_WORDING_KEYS = new Set([
  "familyName", "typeName", "dimensionLabel", "typeMark", "category", "description", "tagFields", "source",
  "typeParams", "typeValues", "instanceParams", "curves", "scheduleKey", "interactions", "behaviors", "schematic", "sectionLinks",
]);

function recordAt(value: unknown, key: string): Readonly<Record<string, unknown>> | undefined {
  const raw: unknown = value !== null && typeof value === "object" ? Reflect.get(value, key) : undefined;
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw)) : undefined;
}

function stringLeaves(value: unknown, out: string[]): string[] {
  if (typeof value === "string") out.push(value);
  else if (value !== null && typeof value === "object") for (const item of Object.values(value)) stringLeaves(item, out);
  return out;
}

/** A stand-in for a value too large to show or store whole. Two equal values always read the same. */
function fingerprint(value: unknown): string {
  const json = canonicalCoordinationJson(value);
  let hash = 2166136261;
  for (let i = 0; i < json.length; i += 1) {
    hash ^= json.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `obj:${json.length}:${(hash >>> 0).toString(16)}`;
}

/**
 * The shape a part type or one placed part actually has: the type's bodies,
 * connectors and clearances, plus only the parameters those formulas use. A
 * new description or weight leaves it alone; a wider cabinet doesn't.
 */
function shapeFingerprint(el: BimElement, model: WatchedModel): string | undefined {
  const type = el.kind === "part_type" ? el : el.kind === "part" ? model.elements[el.typeId] : undefined;
  if (type?.kind !== "part_type") return undefined;
  const definition = recordAt(type, "definition");
  if (!definition) return undefined;
  const shape = Object.fromEntries(Object.entries(definition).filter(([key]) => !PART_TYPE_WORDING_KEYS.has(key)).map(([key, value]) => [key, stripPrivateNotesDeep(value)]));
  const formulas = stringLeaves(shape, []).join("\n");
  const values = { ...recordAt(definition, "typeValues"), ...(el.kind === "part" ? el.values : {}) };
  const words = new Set(formulas.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []);
  const used = Object.fromEntries(Object.entries(values).filter(([name]) => words.has(name)));
  return fingerprint({ shape, used, ...(el.kind === "part" && el.clearances ? { clearances: el.clearances } : {}) });
}

/** The shape of any element: a part's as above, anything else's placement and size fields together. */
function geometryOf(el: BimElement, model: WatchedModel): string | undefined {
  if (el.kind === "part" || el.kind === "part_type") return shapeFingerprint(el, model);
  const own = Object.fromEntries(
    Object.entries(el)
      .filter(([key]) => !COORDINATION_META_KEYS.has(key) && !NAMING_KEYS.has(key))
      .map(([key, value]) => [key, stripPrivateNotesDeep(value)]),
  );
  return fingerprint(own);
}

export function extractElementDeltas(
  rawBefore: BimElement | undefined,
  rawAfter: BimElement,
  modelBefore: WatchedModel,
  modelAfter: WatchedModel,
  watchedFields?: ReadonlySet<string>,
): PropertyDelta[] {
  const deltas: PropertyDelta[] = [];
  if (!rawBefore) return deltas;
  const before = sanitizeElementForCoordination(rawBefore);
  const after = sanitizeElementForCoordination(rawAfter);

  const scalarKeys = [
    "mark", "name", "typeId", "levelId", "systemId", "hostId", "sectionName", "wallType", "material",
    "width", "height", "thickness", "offset", "offsetMm", "rotationDeg", "angleDeg",
    "widthMm", "heightMm", "depthMm", "diameterMm", "thicknessMm", "elevationMm",
    "flow", "areaSqM", "load", "weight", "status", "answer",
  ] as const;
  const checkedOwnKeys = new Set<string>(scalarKeys);
  for (const key of scalarKeys) {
    const prev: unknown = Reflect.get(before, key);
    const next: unknown = Reflect.get(after, key);
    if (prev === undefined && next === undefined) continue;
    if (!sameSimpleValue(prev, next)) {
      const unit = unitForScalarKey(key);
      deltas.push({ field: key, previous: prev ?? null, next: next ?? null, ...(unit ? { unit } : {}) });
    }
  }

  const prevPos = positionOf(before);
  const nextPos = positionOf(after);
  if (prevPos && nextPos) {
    const dist = Math.hypot(nextPos.x - prevPos.x, nextPos.y - prevPos.y, nextPos.z - prevPos.z);
    if (dist > 1) {
      deltas.push({ field: "position", previous: prevPos, next: nextPos, unit: "mm" });
    }
  }
  for (const endKey of ["start", "end"] as const) {
    const prevPt = pointAtKey(before, endKey);
    const nextPt = pointAtKey(after, endKey);
    if (prevPt && nextPt) {
      const dist = Math.hypot(nextPt.x - prevPt.x, nextPt.y - prevPt.y, nextPt.z - prevPt.z);
      if (dist > 1) {
        deltas.push({ field: endKey, label: endKey, previous: prevPt, next: nextPt, unit: "mm" });
      }
    }
  }
  const displayUnits = unitSystemOf(modelAfter);
  for (const shapeKey of ["size", "profile"] as const) {
    checkedOwnKeys.add(shapeKey);
    const prevRaw: unknown = Reflect.get(before, shapeKey);
    const nextRaw: unknown = Reflect.get(after, shapeKey);
    if (prevRaw === undefined && nextRaw === undefined) continue;
    if (!sameSimpleValue(prevRaw, nextRaw)) {
      deltas.push({
        field: shapeKey,
        label: shapeKey,
        previous: formatSizeOrProfile(prevRaw, displayUnits) ?? prevRaw ?? null,
        next: formatSizeOrProfile(nextRaw, displayUnits) ?? nextRaw ?? null,
      });
    }
  }
  checkedOwnKeys.add("insulation");
  const prevIns: unknown = Reflect.get(before, "insulation");
  const nextIns: unknown = Reflect.get(after, "insulation");
  if ((prevIns !== undefined || nextIns !== undefined) && !sameSimpleValue(prevIns, nextIns)) {
    deltas.push({ field: "insulation", label: "insulation", previous: prevIns ?? null, next: nextIns ?? null });
  }
  const prevOutline = outlineFingerprint(before);
  const nextOutline = outlineFingerprint(after);
  if ((prevOutline !== null || nextOutline !== null) && prevOutline !== nextOutline) {
    deltas.push({ field: "outline", label: "outline", previous: prevOutline, next: nextOutline });
  }

  const prevDefGeo = shapeFingerprint(before, modelBefore);
  const nextDefGeo = shapeFingerprint(after, modelAfter);
  if ((prevDefGeo !== undefined || nextDefGeo !== undefined) && prevDefGeo !== nextDefGeo) {
    deltas.push({ field: "geometry", label: "geometry", previous: prevDefGeo ?? null, next: nextDefGeo ?? null });
  }

  // Capture any other direct own properties changed on the element (e.g. mount, cuts, custom attributes).
  const extraOwnKeys = [...new Set<string>([...Object.keys(before), ...Object.keys(after)])].sort();
  for (const key of extraOwnKeys) {
    if (checkedOwnKeys.has(key) || COORDINATION_META_OR_HANDLED_KEYS.has(key)) continue;
    const prevRaw: unknown = Reflect.get(before, key);
    const nextRaw: unknown = Reflect.get(after, key);
    if (prevRaw === undefined && nextRaw === undefined) continue;
    const prev = compactObjectFingerprint(prevRaw);
    const next = compactObjectFingerprint(nextRaw);
    if (!sameSimpleValue(prev, next)) {
      const unit = unitForScalarKey(key);
      deltas.push({ field: key, previous: prev ?? null, next: next ?? null, ...(unit ? { unit } : {}) });
    }
    if (deltas.length >= 16) break;
  }

  // Resolve effective values against each state's own model so replacing a part's
  // type (`set_part_type`) emits the real parameter deltas (weight, load, etc.).
  const prevVals = readValuesRecord(before, modelBefore);
  const nextVals = readValuesRecord(after, modelAfter);
  const normalizedWatched = watchedFields ? new Set([...watchedFields].map((f) => normalizeFieldKey(f))) : undefined;
  const keys = [...new Set([...Object.keys(prevVals), ...Object.keys(nextVals)])].sort((a, b) => {
    if (normalizedWatched && normalizedWatched.size > 0) {
      const metaA = paramMetaForValueField(modelAfter, after, a) ?? paramMetaForValueField(modelBefore, before, a);
      const metaB = paramMetaForValueField(modelAfter, after, b) ?? paramMetaForValueField(modelBefore, before, b);
      const hitA = normalizedWatched.has(normalizeFieldKey(a)) || (metaA?.label !== undefined && normalizedWatched.has(normalizeFieldKey(metaA.label)));
      const hitB = normalizedWatched.has(normalizeFieldKey(b)) || (metaB?.label !== undefined && normalizedWatched.has(normalizeFieldKey(metaB.label)));
      if (hitA !== hitB) return hitA ? -1 : 1;
    }
    return a.localeCompare(b);
  });
  for (const key of keys) {
    const prev = prevVals[key];
    const next = nextVals[key];
    const was = paramMetaForValueField(modelBefore, before, key);
    const now = paramMetaForValueField(modelAfter, after, key);
    const converted = prev != null && next != null && was?.unit !== now?.unit;
    if (!sameSimpleValue(prev, next) || converted) {
      const meta = now ?? was;
      const label = meta?.label ?? (key.includes(".") ? key.slice(key.indexOf(".") + 1).replace(/_/g, " ") : key);
      deltas.push({ field: key, label, previous: prev ?? null, next: next ?? null, ...(meta?.unit ? { unit: meta.unit } : {}), ...(converted && was?.unit ? { previousUnit: was.unit } : {}) });
    }
    if (deltas.length >= 16) break;
  }

  // Safety net: if a real model change mutated fields not listed above (e.g. placement/cuts/custom geometry),
  // still emit a delta so watched dependencies never silently report `holds`.
  if (deltas.length === 0 && canonicalElementContent(before) !== canonicalElementContent(after)) {
    deltas.push({ field: "definition", label: "element definition", previous: "previous", next: "updated" });
  }
  return deltas;
}

function readBaselineFieldFromElement(
  el: BimElement,
  model: WatchedModel,
  bag: Readonly<Record<string, unknown>>,
  normalizedBag: ReadonlyMap<string, unknown>,
  labelBag: ReadonlyMap<string, unknown>,
  field: string,
): unknown {
  const shortKey = field.includes(".") ? field.slice(field.indexOf(".") + 1) : field;
  if (field in bag) return bag[field];
  if (`values.${shortKey}` in bag) return bag[`values.${shortKey}`];
  if (`typeValues.${shortKey}` in bag) return bag[`typeValues.${shortKey}`];
  const norm = normalizeFieldKey(field);
  if (normalizedBag.has(norm)) return normalizedBag.get(norm);
  if (labelBag.has(norm)) return labelBag.get(norm);
  if (norm === "position") return positionOf(el);
  if (norm === "start" || norm === "end") return pointAtKey(el, norm);
  if (norm === "size" || norm === "profile") {
    return Reflect.get(el, norm);
  }
  if (norm === "outline") return outlineFingerprint(el);
  if (norm === "geometry") return geometryOf(el, model);
  const direct: unknown = Reflect.get(el, field);
  if (direct !== undefined) return direct;
  // Canonical case- and separator-insensitive fallback so `elevationmm` / `ELEVATIONMM` resolve `elevationMm`.
  for (const k of Object.keys(el)) {
    if (normalizeFieldKey(k) === norm) {
      const val: unknown = Reflect.get(el, k);
      if (val !== undefined) return val;
    }
  }
  return undefined;
}

/** Resolves a display label, element label, and unit (e.g. `Operating weight`, `lb`, `mm`, `deg`) for one element field from a live model head. */
export function fieldMetaForElement(
  model: WatchedModel,
  elementId: string,
  field: string,
): { readonly label?: string; readonly unit?: string; readonly elementLabel?: string } | undefined {
  const el = model.elements[elementId];
  if (!el || (el as { deleted?: boolean }).deleted) return undefined;
  const elementLabel = coordinationElementLabel(el, elementId);
  const directUnit = unitForScalarKey(field);
  const norm = normalizeFieldKey(field);
  let matchedScalarUnit = directUnit;
  if (!matchedScalarUnit) {
    for (const k of Object.keys(el)) {
      if (normalizeFieldKey(k) === norm) {
        matchedScalarUnit = unitForScalarKey(k);
        if (matchedScalarUnit) break;
      }
    }
  }
  const bag = readValuesRecord(el, model);
  for (const k of Object.keys(bag)) {
    const meta = paramMetaForValueField(model, el, k);
    if (
      k === field ||
      normalizeFieldKey(k) === norm ||
      (meta?.label !== undefined && normalizeFieldKey(meta.label) === norm)
    ) {
      if (meta?.label || meta?.unit) {
        return {
          ...(meta.label ? { label: meta.label } : {}),
          ...(meta.unit ? { unit: meta.unit } : matchedScalarUnit ? { unit: matchedScalarUnit } : {}),
          elementLabel,
        };
      }
    }
  }
  return matchedScalarUnit ? { unit: matchedScalarUnit, elementLabel } : { elementLabel };
}

/**
 * Where a snapshot keeps the units its values were in, by field. A type can
 * change a value's unit without changing the number, and 10,800 kg isn't
 * 10,800 lb. Only parameters are listed: a built-in field has one fixed unit.
 */
export const UNITS_KEY = "__units__";

type Bag = Readonly<Record<string, unknown>>;

/** A snapshot's field names. */
export const bagFields = (bag: Bag): readonly string[] => Object.keys(bag).filter((key) => key !== UNITS_KEY);

export function unitIn(bag: Bag | null | undefined, field: string): string | undefined {
  const unit = recordAt(bag, UNITS_KEY)?.[field];
  return typeof unit === "string" ? unit : undefined;
}

/** A snapshot with these values, each `[field, value, unit]`. */
export function bagOf(entries: Iterable<readonly [string, unknown, string | undefined]>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const units: Record<string, string> = {};
  for (const [field, value, unit] of entries) {
    out[field] = value;
    if (unit !== undefined) units[field] = unit;
  }
  return Object.keys(units).length > 0 ? { ...out, [UNITS_KEY]: units } : out;
}

/** Captures a compact snapshot of watched element values for a dependency baseline. */
export function captureElementBaseline(
  model: WatchedModel,
  elementIds: readonly string[],
  fields?: readonly string[],
): Readonly<Record<string, Readonly<Record<string, unknown>>>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const id of elementIds) {
    const rawEl = model.elements[id];
    if (!rawEl || (rawEl as { deleted?: boolean }).deleted) continue;
    const el = sanitizeElementForCoordination(rawEl);
    const bag = readValuesRecord(el, model);
    const snap: Record<string, unknown> = {};
    const units: Record<string, string> = {};
    if (fields && fields.length > 0) {
      const normalizedBag = new Map<string, unknown>();
      const labelBag = new Map<string, unknown>();
      const labels = new Map<string, string>();
      for (const [k, v] of Object.entries(bag)) {
        normalizedBag.set(normalizeFieldKey(k), v);
        const meta = paramMetaForValueField(model, el, k);
        if (!meta?.label) continue;
        labels.set(k, meta.label);
        labelBag.set(normalizeFieldKey(meta.label), v);
      }
      for (const f of fields) {
        const val = readBaselineFieldFromElement(el, model, bag, normalizedBag, labelBag, f);
        // Record `null` for explicitly watched fields that are not yet set so later assignment (e.g. `mca: null -> 62`) triggers drift.
        snap[f] = val === undefined ? null : val;
        const from = lookupBagValue(bag, f, (name) => labels.get(name));
        const unit = from.found ? paramMetaForValueField(model, el, from.key)?.unit : undefined;
        if (unit) units[f] = unit;
      }
    } else {
      for (const key of [
        "mark", "name", "typeId", "levelId", "systemId", "hostId", "sectionName", "wallType", "material",
        "width", "height", "thickness", "offset", "offsetMm", "rotationDeg", "angleDeg",
        "widthMm", "heightMm", "depthMm", "diameterMm", "thicknessMm", "elevationMm", "flow", "areaSqM", "status",
      ] as const) {
        const val: unknown = Reflect.get(el, key);
        if (val !== undefined) snap[key] = val;
      }
      const pos = positionOf(el);
      if (pos) snap.position = pos;
      const startPt = pointAtKey(el, "start");
      if (startPt) snap.start = startPt;
      const endPt = pointAtKey(el, "end");
      if (endPt) snap.end = endPt;
      for (const shapeKey of ["size", "profile"] as const) {
        const raw: unknown = Reflect.get(el, shapeKey);
        if (raw !== undefined) snap[shapeKey] = raw;
      }
      const outFp = outlineFingerprint(el);
      if (outFp) snap.outline = outFp;
      const defGeoFp = shapeFingerprint(el, model);
      if (defGeoFp) snap.geometry = defGeoFp;
      for (const [k, v] of Object.entries(bag).slice(0, 512)) {
        snap[k] = v;
        const unit = paramMetaForValueField(model, el, k)?.unit;
        if (unit) units[k] = unit;
      }
      // Align whole-element snapshot coverage with authoritative own-key diffing (e.g. mount, insulation, custom properties).
      for (const key of Object.keys(el).sort()) {
        if (key in snap || key === "size" || key === "profile" || COORDINATION_META_OR_HANDLED_KEYS.has(key)) continue;
        const raw: unknown = Reflect.get(el, key);
        if (raw === undefined) continue;
        const val = compactObjectFingerprint(raw);
        if (val !== undefined) snap[key] = val;
        if (Object.keys(snap).length >= 512) break;
      }
    }
    if (Object.keys(snap).length > 0) out[id] = Object.keys(units).length > 0 ? { ...snap, [UNITS_KEY]: units } : snap;
  }
  return out;
}

const shortField = (field: string): string => (field.includes(".") ? field.slice(field.indexOf(".") + 1) : field);

/** Every way a field may be written: as stored, without its `values.` prefix, and by its label. */
function fieldNames(field: string, labelOf?: (field: string) => string | undefined): ReadonlySet<string> {
  return new Set([field, shortField(field), labelOf?.(field) ?? field].map(normalizeFieldKey));
}

/** Whether two names are the same field, however each is written. */
export function sameField(a: string, b: string, labelOf?: (field: string) => string | undefined): boolean {
  if (a === b) return true;
  const names = fieldNames(a, labelOf);
  return [...fieldNames(b, labelOf)].some((name) => names.has(name));
}

/** A field's value in a snapshot that may have written the field another way. `key` is how the snapshot wrote it. */
export function lookupBagValue(
  bag: Readonly<Record<string, unknown>>,
  field: string,
  labelOf?: (field: string) => string | undefined,
): { readonly found: true; readonly key: string; readonly value: unknown } | { readonly found: false } {
  const key = field in bag ? field : bagFields(bag).find((each) => sameField(each, field, labelOf));
  return key === undefined ? { found: false } : { found: true, key, value: bag[key] };
}
