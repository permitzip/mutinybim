// SPDX-License-Identifier: Apache-2.0
import {
  affectedTakeoffIds,
  elementValues,
  isPhysicalElement,
  isUnmeasuredBody,
  layerTakeoff,
  lengthText,
  materialBodies,
  materialBodyQuantity,
  materialIn,
  measureElement,
  phaseWorkScope,
  takeoffElementLines,
  unitSystemOf,
  type AppliedScenario,
  type ClassificationAssignment,
  type ModelState,
  type TakeoffTotal,
} from "@permitzip/bim-kernel";
import { convert, unitCandidates, type UnitCode } from "@permitzip/bim-units";

/**
 * Embodied carbon column for `compareDesignOptions` (#2262).
 *
 * Carbon factors are caller-supplied, read in memory only, and never stored in
 * the model. Each factor carries required source attribution (`source`, plus
 * optional `id`, `version`, `module`). Factors can target:
 * - layered body materials (`materialId`, reading kernel `layerTakeoff` areas,
 *   solid volumes, and `MaterialDef.densityKgPerM3` for mass-declared factors)
 *   and everything else made of a material: elements given one plain material,
 *   and ceiling layers (kernel `materialBodies`),
 * - or QTO takeoff lines (`typeId`, `classId`, and/or `classification` with a
 *   `qto.*` `measure`, reading kernel `takeoffElementLines`).
 *
 * A type, class or classification factor counts a whole element, so each
 * element takes one: the most specific that matches it in a unit it can be read
 * in (`factorSpecificity`: a classification, then a type, then a class). The
 * material factors then count none of that element, layers included. Where two
 * or more are equally specific (codes in two systems, two measures of one type)
 * none is chosen: the element is left out and named, whatever `module` they give.
 *
 * Only what the job builds is counted, as in the cost column beside it
 * (`phaseWorkScope`): what is in the Existing phase, or an earlier one, was not
 * made for the job, so it adds nothing whether it stays or is demolished.
 *
 * Nothing is guessed: missing density, framed/cavity layers for volume/mass
 * factors, layer thickness mismatches, unreadable layer sets, unit mismatches,
 * or options that move elements onto unfactored types/materials are reported
 * as `"not compared"` (or unfactored) with the exact reason, never as 0 kgCO2e.
 */

const BASELINE_ID = "baseline";
const DEFAULT_MODULE = "A1-A3";
export const CARBON_NOT_GIVEN = "No embodied carbon factor source was given. Pass carbon: { source } with your own factor set.";

export interface DesignOptionCarbonFactor {
  /** Optional stable identifier in the caller's dataset (e.g. EPD number or factor code). */
  readonly id?: string;
  /** Target a material by `materialId`: layers, and elements given that one material. Mutually exclusive with takeoff selectors (`typeId`, `classId`, `classification`, `measure`). */
  readonly materialId?: string;
  /** Target QTO takeoff lines by element/part type id. Requires `measure`. */
  readonly typeId?: string;
  /** Target QTO takeoff lines by class id. Requires `measure`. */
  readonly classId?: string;
  /** Target QTO takeoff lines by classification code. Requires `measure`. */
  readonly classification?: ClassificationAssignment;
  /** For takeoff targets: the `qto.*` measure key (`"qto.count"`, `"qto.area_net"`, `"qto.volume"`, `"qto.length"`, `"qto.mass"`). */
  readonly measure?: string;
  /** Embodied carbon factor in kgCO2e per one `per` unit (finite, >= 0). */
  readonly kgCo2ePerUnit: number;
  /** Declared unit of one unit of the factor (`"ea"`, `"m2"`, `"ft2"`, `"m3"`, `"ft3"`, `"kg"`, `"t"`, `"lb"`, `"m"`, `"ft"`). */
  readonly per: string;
  /** Required source attribution for this factor (e.g. `"ICE v3.0"`, `"Manufacturer EPD"`, `"Illustrative synthetic"`). */
  readonly source: string;
  /** Optional dataset / EPD version or publication date. */
  readonly version?: string;
  /** Optional lifecycle module scope label (e.g. `"A1-A3"`). Defaults to the source's module or `"A1-A3"`. */
  readonly module?: string;
  /** Optional human description. */
  readonly description?: string;
}

export interface DesignOptionCarbonSource {
  readonly id: string;
  readonly label?: string;
  readonly effectiveDate?: string;
  /** Default lifecycle module scope for factors that don't specify one (default `"A1-A3"`). */
  readonly module?: string;
  readonly factors: readonly DesignOptionCarbonFactor[] | (() => readonly DesignOptionCarbonFactor[]);
}

export interface DesignOptionCarbonInput {
  /** The caller's own carbon factor source. Read in memory only; never stored in the model. */
  readonly source: DesignOptionCarbonSource;
}

export type DesignOptionCarbonCoverageStatus = "complete" | "partial" | "unfactored";

export interface DesignOptionCarbonCoverage {
  readonly status: DesignOptionCarbonCoverageStatus;
  readonly factoredCount: number;
  readonly unfactoredCount: number;
}

export interface DesignOptionCarbonLine {
  readonly basis: "layer" | "takeoff";
  readonly label: string;
  readonly target: string;
  readonly quantity: number;
  readonly per: string;
  readonly kgCo2ePerUnit: number;
  readonly kgCo2e: number;
  readonly elementCount: number;
  readonly factorSource: string;
  readonly factorId?: string;
  readonly factorVersion?: string;
  readonly module: string;
}

export interface DesignOptionCarbon {
  readonly sourceId: string;
  readonly module: string;
  /** Total embodied carbon across factored lines, kgCO2e. */
  readonly totalKgCo2e: number;
  /** Total embodied carbon in metric tonnes (tCO2e = totalKgCo2e / 1000). */
  readonly totalTCo2e: number;
  /** This row's total less the baseline's, kgCO2e (0 for baseline). */
  readonly deltaKgCo2e: number;
  /** This row's total less the baseline's, tCO2e (0 for baseline). */
  readonly deltaTCo2e: number;
  readonly coverage: DesignOptionCarbonCoverage;
  /** Count of unmatched / unfactored lines (mirrors `coverage.unfactoredCount`). */
  readonly missingCount: number;
  /** Unmatched / unfactored lines in words, sorted. */
  readonly unfactored: readonly string[];
  /** Elements the source has a factor for that were there before the job: they add no carbon, and are in no other figure here. Absent when there are none. */
  readonly existingElementCount?: number;
  /** Factored breakdown lines, sorted deterministically. */
  readonly lines: readonly DesignOptionCarbonLine[];
}

const CARBON_INPUT_KEYS = new Set(["source"]);
const CARBON_SOURCE_KEYS = new Set(["id", "label", "effectiveDate", "module", "factors"]);
const CARBON_FACTOR_KEYS = new Set([
  "id",
  "materialId",
  "typeId",
  "classId",
  "classification",
  "measure",
  "kgCo2ePerUnit",
  "per",
  "source",
  "version",
  "module",
  "description",
]);
const CLASSIFICATION_KEYS = new Set(["system", "code"]);

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const round3 = (v: number): number => Math.round(v * 1000) / 1000 || 0;

function fail(message: string): never {
  throw new Error(message);
}

function checkKeys(obj: Readonly<Record<string, unknown>>, allowed: ReadonlySet<string>, where: string): void {
  const unknown = Object.keys(obj).filter((k) => !allowed.has(k));
  if (unknown.length > 0) {
    fail(`${where} has ${unknown.map((k) => `"${k}"`).join(", ")}, which it doesn't take. Use ${[...allowed].join(", ")}.`);
  }
}

function readFactor(raw: unknown, where: string): DesignOptionCarbonFactor {
  if (!isRecord(raw)) fail(`${where} must be an object with kgCo2ePerUnit, per, source and a target (materialId, or typeId/classId/classification + measure).`);
  checkKeys(raw, CARBON_FACTOR_KEYS, where);
  if (!nonEmpty(raw.source)) fail(`${where}.source is required: name the EPD, dataset or synthetic source for this carbon factor.`);
  if (typeof raw.kgCo2ePerUnit !== "number" || !Number.isFinite(raw.kgCo2ePerUnit) || raw.kgCo2ePerUnit < 0) {
    fail(`${where}.kgCo2ePerUnit must be a finite number of zero or more.`);
  }
  if (!nonEmpty(raw.per)) fail(`${where}.per must be a unit code such as "ea", "m2", "m3" or "kg".`);
  for (const k of ["id", "version", "module", "description"] as const) {
    if (raw[k] !== undefined && !nonEmpty(raw[k])) fail(`${where}.${k} must be non-empty text when given.`);
  }
  let classification: ClassificationAssignment | undefined;
  let materialId: string | undefined;
  let typeId: string | undefined;
  let classId: string | undefined;
  let measure: string | undefined;
  const hasMaterial = raw.materialId !== undefined;
  const hasTakeoffSelector = raw.typeId !== undefined || raw.classId !== undefined || raw.classification !== undefined;
  if (hasMaterial) {
    if (!nonEmpty(raw.materialId)) fail(`${where}.materialId must be a non-empty material id.`);
    if (hasTakeoffSelector || raw.measure !== undefined) {
      fail(`${where} cannot combine materialId with typeId, classId, classification or measure.`);
    }
    materialId = raw.materialId;
  } else {
    if (!hasTakeoffSelector) fail(`${where} must target either materialId or at least one of typeId, classId or classification.`);
    if (raw.typeId !== undefined) {
      if (!nonEmpty(raw.typeId)) fail(`${where}.typeId must be a non-empty type id.`);
      typeId = raw.typeId;
    }
    if (raw.classId !== undefined) {
      if (!nonEmpty(raw.classId)) fail(`${where}.classId must be a non-empty class id.`);
      classId = raw.classId;
    }
    if (raw.classification !== undefined) {
      if (!isRecord(raw.classification)) fail(`${where}.classification must be { system, code }.`);
      checkKeys(raw.classification, CLASSIFICATION_KEYS, `${where}.classification`);
      if (!nonEmpty(raw.classification.system) || !nonEmpty(raw.classification.code)) {
        fail(`${where}.classification needs non-empty system and code.`);
      }
      classification = { system: raw.classification.system, code: raw.classification.code };
    }
    if (!nonEmpty(raw.measure)) fail(`${where}.measure is required for takeoff factors (e.g. "qto.count", "qto.area_net", "qto.volume", "qto.mass").`);
    measure = raw.measure;
  }
  return {
    ...(nonEmpty(raw.id) ? { id: raw.id } : {}),
    ...(materialId !== undefined ? { materialId } : {}),
    ...(typeId !== undefined ? { typeId } : {}),
    ...(classId !== undefined ? { classId } : {}),
    ...(classification !== undefined ? { classification } : {}),
    ...(measure !== undefined ? { measure } : {}),
    kgCo2ePerUnit: raw.kgCo2ePerUnit,
    per: raw.per,
    source: raw.source,
    ...(nonEmpty(raw.version) ? { version: raw.version } : {}),
    ...(nonEmpty(raw.module) ? { module: raw.module } : {}),
    ...(nonEmpty(raw.description) ? { description: raw.description } : {}),
  };
}

/** Validate caller-supplied `carbon` input before reading the model. Returns undefined when omitted. */
export function readDesignOptionCarbonInput(raw: unknown): DesignOptionCarbonInput | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) fail("carbon must be { source } with your own carbon factor source.");
  checkKeys(raw, CARBON_INPUT_KEYS, "carbon");
  const src = raw.source;
  if (!isRecord(src)) fail("carbon.source must be an object with id and factors (list or function).");
  checkKeys(src, CARBON_SOURCE_KEYS, "carbon.source");
  if (!nonEmpty(src.id)) fail("carbon.source.id must be a non-empty identifier.");
  for (const k of ["label", "effectiveDate", "module"] as const) {
    if (src[k] !== undefined && !nonEmpty(src[k])) fail(`carbon.source.${k} must be non-empty text when given.`);
  }
  const factorsRaw = src.factors;
  let factors: readonly DesignOptionCarbonFactor[] | (() => readonly DesignOptionCarbonFactor[]);
  if (typeof factorsRaw === "function") {
    const fn = factorsRaw as () => unknown;
    factors = () => {
      const list = fn();
      if (!Array.isArray(list)) fail("carbon.source.factors() must return a list of factors.");
      return list.map((f, i) => readFactor(f, `carbon.source.factors[${i}]`));
    };
  } else if (Array.isArray(factorsRaw)) {
    factors = factorsRaw.map((f, i) => readFactor(f, `carbon.source.factors[${i}]`));
  } else {
    fail("carbon.source.factors must be a list of factors or a function returning one.");
  }
  return {
    source: {
      id: src.id,
      ...(nonEmpty(src.label) ? { label: src.label } : {}),
      ...(nonEmpty(src.effectiveDate) ? { effectiveDate: src.effectiveDate } : {}),
      ...(nonEmpty(src.module) ? { module: src.module } : {}),
      factors,
    },
  };
}

function asUnit(code: string): UnitCode | null {
  return unitCandidates(code).find((c) => c === code) ?? null;
}

function tryConvert(value: number, fromCode: string, toCode: string): number | null {
  if (fromCode === toCode) return value;
  const from = asUnit(fromCode);
  const to = asUnit(toCode);
  if (!from || !to) return null;
  try {
    const out = convert(value, from, to);
    return Number.isFinite(out) ? out : null;
  } catch {
    return null;
  }
}

type TakeoffLine = Omit<TakeoffTotal, "elementCount">;

function isSpaceLine(line: TakeoffLine): boolean {
  return line.classId === "arch.space" || line.group.key === "kind:space" || line.group.key === "kind:room";
}

function factorSpecificity(factor: DesignOptionCarbonFactor): number {
  return (factor.classification !== undefined ? 4 : 0) + (factor.typeId !== undefined ? 2 : 0) + (factor.classId !== undefined ? 1 : 0);
}

function takeoffFactorMatches(factor: DesignOptionCarbonFactor, line: TakeoffLine): boolean {
  if (factor.measure !== line.measure.key) return false;
  if (factor.typeId !== undefined && factor.typeId !== line.typeId) return false;
  if (factor.classId !== undefined && line.classId !== factor.classId && line.group.key !== `class:${factor.classId}`) return false;
  if (factor.classification !== undefined) {
    const c = line.group.classification;
    if (!c || c.system !== factor.classification.system || c.code !== factor.classification.code) return false;
  }
  return true;
}

/** The factors that match one of an element's own takeoff lines, and the most specific of those it can be read by. */
interface LineFactors {
  readonly matching: readonly DesignOptionCarbonFactor[];
  readonly reads: readonly DesignOptionCarbonFactor[];
  readonly specificity: number;
}

/** The factors of one classification system (or of none), each looked up once per kind of line. */
interface SystemFactors {
  readonly linesOf: (model: ModelState, id: string) => readonly TakeoffLine[];
  readonly factorsFor: (line: TakeoffLine) => LineFactors;
}

function takeoffSystemsOf(takeoffFactors: readonly DesignOptionCarbonFactor[]): readonly SystemFactors[] {
  return [...new Set(takeoffFactors.map((f) => f.classification?.system))].map((system) => {
    const factors = takeoffFactors.filter((f) => f.classification?.system === system);
    // A line's key holds its group, type and measure, but not its class: elements of two classes can share a line.
    const known = new Map<string | null, Map<string, LineFactors>>();
    return {
      linesOf: (model, id) => takeoffElementLines(model.elements, id, system ? { system } : {}),
      factorsFor: (line) => {
        let byKey = known.get(line.classId);
        if (!byKey) known.set(line.classId, (byKey = new Map<string, LineFactors>()));
        let hit = byKey.get(line.key);
        if (!hit) {
          const matching = factors.filter((f) => takeoffFactorMatches(f, line));
          const readable = matching.filter((f) => tryConvert(1, line.measure.unit, f.per) !== null);
          const specificity = Math.max(-1, ...readable.map(factorSpecificity));
          byKey.set(line.key, (hit = { matching, reads: readable.filter((f) => factorSpecificity(f) === specificity), specificity }));
        }
        return hit;
      },
    };
  });
}

interface TakeoffMatch {
  readonly line: TakeoffLine;
  readonly factor: DesignOptionCarbonFactor;
}

/** Which one type, class or classification factor counts each element, and the elements where no one factor is the most specific. */
interface TakeoffRead {
  readonly counted: ReadonlyMap<string, TakeoffMatch>;
  readonly overlaps: ReadonlyMap<string, readonly TakeoffMatch[]>;
}

function readTakeoffFactors(model: ModelState, elementIds: readonly string[], systems: readonly SystemFactors[]): TakeoffRead {
  const counted = new Map<string, TakeoffMatch>();
  const overlaps = new Map<string, readonly TakeoffMatch[]>();
  for (const id of systems.length > 0 ? elementIds : []) {
    let matches: TakeoffMatch[] = [];
    let most = -1;
    for (const { linesOf, factorsFor } of systems) {
      for (const line of linesOf(model, id)) {
        const { reads, specificity } = factorsFor(line);
        if (reads.length === 0 || specificity < most) continue;
        if (specificity > most) matches = [];
        most = specificity;
        for (const factor of reads) matches.push({ line, factor });
      }
    }
    const [first] = matches;
    if (first && matches.length === 1) counted.set(id, first);
    else if (first) overlaps.set(id, matches);
  }
  return { counted, overlaps };
}

/** The factors that fit one element equally, in words that don't depend on the order they were given in. */
function overlapText(matches: readonly TakeoffMatch[]): string {
  const names = matches.map(({ factor: f }) => `${factorTargetLabel(f)} by ${f.measure}${f.id ? ` (${f.id})` : ""}`).sort();
  return `more than one carbon factor fits equally: ${names.join(" and ")}`;
}

function factorTargetLabel(f: DesignOptionCarbonFactor): string {
  if (f.materialId) return f.materialId;
  const parts: string[] = [];
  if (f.classification) parts.push(`${f.classification.system}:${f.classification.code}`);
  if (f.typeId) parts.push(`type:${f.typeId}`);
  if (f.classId) parts.push(`class:${f.classId}`);
  return parts.join(" + ");
}

interface CarbonSide {
  readonly lines: readonly DesignOptionCarbonLine[];
  readonly totalKgCo2e: number;
  readonly coverage: DesignOptionCarbonCoverage;
  readonly unfactored: ReadonlyMap<string, string>;
  readonly factoredCounts: ReadonlyMap<string, number>;
  readonly scope: ReadonlyMap<string, string>;
  readonly geometryProblems: ReadonlyMap<string, string>;
  /** Touched elements the source can't factor in full, and every element with unreadable layers. */
  readonly gapIds: ReadonlySet<string>;
}

interface NewWork {
  /** What the job builds; undefined when that is everything. */
  readonly only?: ReadonlySet<string>;
  /** Elements left out, though the source has a factor for them, because they were there before the job. */
  readonly leftOut: ReadonlySet<string>;
}

function newWorkOf(model: ModelState, layerFactors: readonly DesignOptionCarbonFactor[], takeoffFactors: readonly DesignOptionCarbonFactor[]): NewWork {
  const only = phaseWorkScope(model)?.built;
  if (!only) return { leftOut: new Set() };
  const elementIds = elementValues(model.elements).filter((el) => !only.has(el.id)).map((el) => el.id);
  const materials = new Set(layerFactors.map((f) => f.materialId));
  const layered = materials.size > 0 ? layerTakeoff(model.elements, { elementIds }).lines.filter((l) => l.space !== "cavity") : [];
  const plain = materials.size > 0 ? materialBodies(model.elements, { elementIds }).lines : [];
  const leftOut = new Set([...layered, ...plain].filter((l) => materials.has(l.materialId)).flatMap((l) => l.elementIds));
  const { counted, overlaps } = readTakeoffFactors(model, elementIds, takeoffSystemsOf(takeoffFactors));
  for (const id of [...counted.keys(), ...overlaps.keys()]) leftOut.add(id);
  return { only, leftOut };
}

/** Elements on both sides that the job builds on one and finds already there on the other. */
function movedByPhase(base: ModelState, baseOnly: NewWork["only"], after: ModelState, afterOnly: NewWork["only"]): ReadonlySet<string> {
  const moved = new Set<string>();
  if (!baseOnly && !afterOnly) return moved;
  for (const { id } of elementValues(base.elements)) {
    if (Object.hasOwn(after.elements, id) && (baseOnly?.has(id) ?? true) !== (afterOnly?.has(id) ?? true)) moved.add(id);
  }
  return moved;
}

/** What the job builds, less the elements whose phase differs between the sides. */
function withoutMoved(model: ModelState, only: NewWork["only"], moved: ReadonlySet<string>): ReadonlySet<string> {
  return new Set([...(only ?? elementValues(model.elements).map((el) => el.id))].filter((id) => !moved.has(id)));
}

function evaluateCarbonSide(
  model: ModelState,
  source: DesignOptionCarbonSource,
  layerFactors: readonly DesignOptionCarbonFactor[],
  takeoffFactors: readonly DesignOptionCarbonFactor[],
  affected: ReadonlySet<string>,
  only: NewWork["only"],
): CarbonSide {
  const touched = only ? new Set([...affected].filter((id) => only.has(id))) : affected;
  const defaultModule = source.module ?? DEFAULT_MODULE;
  const lines: DesignOptionCarbonLine[] = [];
  const unfactored = new Map<string, string>();
  const factoredCounts = new Map<string, number>();
  const scopeEntries = new Map<string, Set<string>>();
  const geometryProblems = new Map<string, string>();
  const layerFactoredElements = new Set<string>();
  /** Elements some of whose material no material factor counts. */
  const materialGaps = new Set<string>();
  const scopeIds: readonly string[] = only ? [...only] : elementValues(model.elements).map((el) => el.id);
  const takeoffSystems = takeoffSystemsOf(takeoffFactors);
  // A type, class or classification factor counts the whole element, so the material factors read only the rest.
  const { counted, overlaps } = readTakeoffFactors(model, scopeIds, takeoffSystems);
  const byTakeoff = (id: string): boolean => counted.has(id) || overlaps.has(id);
  const materialIds = counted.size + overlaps.size > 0 ? scopeIds.filter((id) => !byTakeoff(id)) : only ? [...only] : undefined;

  const addCount = (key: string, n: number) => factoredCounts.set(key, (factoredCounts.get(key) ?? 0) + n);
  const addScope = (id: string, token: string) => {
    let set = scopeEntries.get(id);
    if (!set) scopeEntries.set(id, (set = new Set()));
    set.add(token);
  };
  const gapIds = new Set<string>();
  const addGap = (id: string, token: string) => {
    addScope(id, token);
    gapIds.add(id);
  };

  // Track A: Material layers on walls, slabs and roofs via kernel `layerTakeoff`.
  if (layerFactors.length > 0) {
    const byMaterial = new Map<string, DesignOptionCarbonFactor>();
    for (const f of layerFactors) {
      if (f.materialId) byMaterial.set(f.materialId, f);
    }
    const units = unitSystemOf(model);
    const lt = layerTakeoff(model.elements, materialIds ? { elementIds: materialIds } : {});
    for (const mm of lt.thicknessMismatch) {
      gapIds.add(mm.elementId);
      geometryProblems.set(
        `mismatch|${mm.elementId}|${mm.layerSet}`,
        `element ${mm.elementId} (${mm.layerSet}): layer thicknesses (${lengthText(mm.layersMm, units)}) do not match body thickness (${lengthText(mm.bodyMm, units)})`,
      );
    }
    for (const nm of lt.notMeasured) {
      if (nm.reason === "unknown_layer_set" || nm.reason === "no_area" || nm.reason === "no_thickness") {
        gapIds.add(nm.elementId);
        materialGaps.add(nm.elementId);
        const problem = `element ${nm.elementId}: unreadable layer geometry (${nm.reason})`;
        geometryProblems.set(`not_measured|${nm.elementId}|${nm.reason}`, problem);
        // A missing layer set is named below with what has no material, unless the element also has one plain material.
        if (nm.reason !== "unknown_layer_set") unfactored.set(`not_measured|${nm.elementId}|${nm.reason}`, problem);
      }
    }

    for (const line of lt.lines) {
      if (line.space === "cavity") continue;
      const factor = byMaterial.get(line.materialId);
      const matLabel = line.material ?? line.materialId;
      if (!factor) {
        unfactored.set(
          `layer|${line.materialId}|${line.kind}|${line.thicknessMm}|${line.elementIds.length}`,
          `${matLabel} (${line.kind}, ${line.elementIds.length}, no carbon factor)`,
        );
        for (const id of line.elementIds) {
          materialGaps.add(id);
          if (touched.has(id)) addGap(id, `layer:unfactored:${line.materialId}`);
        }
        continue;
      }

      // Resolve quantity according to the factor's declared unit (area, volume, or mass).
      let quantity: number | null = null;
      let problem: string | null = null;
      const areaQty = tryConvert(line.areaM2, "m2", factor.per);
      if (areaQty !== null) {
        quantity = areaQty;
      } else if (tryConvert(1, "m3", factor.per) !== null) {
        if (!line.solidVolumeM3) {
          problem = line.solidVolumeM3 === 0 ? "no volume measured" : line.layersFit ? `${line.space} layer has no solid volume` : "layer thickness mismatch withholds volume";
        } else {
          quantity = tryConvert(line.solidVolumeM3, "m3", factor.per);
        }
      } else if (tryConvert(1, "kg", factor.per) !== null) {
        if (!line.solidVolumeM3) {
          problem = line.solidVolumeM3 === 0 ? "no volume measured" : line.layersFit ? `${line.space} layer has no solid volume` : "layer thickness mismatch withholds volume";
        } else {
          const density = materialIn(model.elements, line.materialId)?.densityKgPerM3;
          if (typeof density !== "number" || !Number.isFinite(density) || density <= 0) {
            problem = `material "${line.materialId}" has no densityKgPerM3`;
          } else {
            quantity = tryConvert(line.solidVolumeM3 * density, "kg", factor.per);
          }
        }
      } else {
        problem = `factor unit "${factor.per}" is not an area, volume or mass unit`;
      }

      if (quantity === null) {
        unfactored.set(`layer_err|${line.materialId}|${line.kind}|${problem}`, `${matLabel} (${line.kind}, ${problem})`);
        for (const id of line.elementIds) {
          materialGaps.add(id);
          if (touched.has(id)) addGap(id, `layer:err:${line.materialId}:${problem}`);
        }
        continue;
      }

      const kgCo2e = round3(quantity * factor.kgCo2ePerUnit);
      lines.push({
        basis: "layer",
        label: `${matLabel} (${line.kind}, ${lengthText(line.thicknessMm, units)})`,
        target: line.materialId,
        quantity: round3(quantity),
        per: factor.per,
        kgCo2ePerUnit: factor.kgCo2ePerUnit,
        kgCo2e,
        elementCount: line.elementIds.length,
        factorSource: factor.source,
        ...(factor.id ? { factorId: factor.id } : {}),
        ...(factor.version ? { factorVersion: factor.version } : {}),
        module: factor.module ?? defaultModule,
      });
      for (const id of line.elementIds) {
        layerFactoredElements.add(id);
        if (touched.has(id)) addScope(id, `layer:factored:${line.kind}`);
      }
    }

    // The rest of what is made of a material: one plain material, and ceiling layers.
    const bodies = materialBodies(model.elements, materialIds ? { elementIds: materialIds } : {});
    for (const { kind, elementIds: all } of bodies.noMaterial) {
      // With type, class or classification factors too, the takeoff below names every measured group nothing factors.
      const elementIds = takeoffFactors.length > 0 ? all.filter((id) => { const el = model.elements[id]; return el !== undefined && !measureElement(model.elements, el); }) : all;
      if (elementIds.length === 0) continue;
      unfactored.set(`no_material|${kind}|${elementIds.length}`, `${kind.replace(/_/g, " ")} (${elementIds.length}, no material)`);
      for (const id of elementIds) if (touched.has(id)) addGap(id, "no_material");
    }
    for (const line of bodies.lines) {
      const factor = byMaterial.get(line.materialId);
      const matLabel = line.material ?? line.materialId;
      const read = factor ? materialBodyQuantity(line, factor.per) : { problem: "no carbon factor" };
      if (!factor || "problem" in read) {
        const problem = "problem" in read ? read.problem : "no carbon factor";
        unfactored.set(`body|${line.materialId}|${line.kind}|${line.elementIds.length}|${problem}`, `${matLabel} (${line.kind}, ${line.elementIds.length}, ${problem})`);
        for (const id of line.elementIds) {
          materialGaps.add(id);
          if (touched.has(id)) addGap(id, `layer:unfactored:${line.materialId}:${problem}`);
        }
        continue;
      }
      lines.push({
        basis: "layer",
        label: `${matLabel} (${line.kind})`,
        target: line.materialId,
        quantity: round3(read.quantity),
        per: factor.per,
        kgCo2ePerUnit: factor.kgCo2ePerUnit,
        kgCo2e: round3(read.quantity * factor.kgCo2ePerUnit),
        elementCount: line.elementIds.length,
        factorSource: factor.source,
        ...(factor.id ? { factorId: factor.id } : {}),
        ...(factor.version ? { factorVersion: factor.version } : {}),
        module: factor.module ?? defaultModule,
      });
      for (const id of line.elementIds) {
        layerFactoredElements.add(id);
        if (touched.has(id)) addScope(id, `layer:factored:${line.kind}`);
      }
    }
    if (layerFactoredElements.size > 0) addCount("layer:elements", layerFactoredElements.size);
  }

  // Track B: QTO takeoff lines via kernel `takeoffElementLines`.
  if (takeoffFactors.length > 0) {
    // Summed by takeoff line and factor: one line can hold elements that different factors count.
    const sums = new Map<DesignOptionCarbonFactor, Map<string, { readonly line: TakeoffLine; value: number; count: number }>>();
    for (const [id, { line, factor }] of counted) {
      let byLine = sums.get(factor);
      if (!byLine) sums.set(factor, (byLine = new Map<string, { readonly line: TakeoffLine; value: number; count: number }>()));
      const sum = byLine.get(line.key);
      if (sum) {
        sum.value += line.value;
        sum.count += 1;
      } else byLine.set(line.key, { line, value: line.value, count: 1 });
      if (touched.has(id)) addScope(id, `takeoff:${line.measure.key}`);
    }
    for (const [factor, byLine] of sums) {
      for (const { line, value, count } of byLine.values()) {
        const quantity = tryConvert(value, line.measure.unit, factor.per) ?? 0;
        lines.push({
          basis: "takeoff",
          label: `${line.group.label} (${line.measure.label ?? line.measure.key})`,
          target: factorTargetLabel(factor),
          quantity: round3(quantity),
          per: factor.per,
          kgCo2ePerUnit: factor.kgCo2ePerUnit,
          kgCo2e: round3(quantity * factor.kgCo2ePerUnit),
          elementCount: count,
          factorSource: factor.source,
          ...(factor.id ? { factorId: factor.id } : {}),
          ...(factor.version ? { factorVersion: factor.version } : {}),
          module: factor.module ?? defaultModule,
        });
        addCount(`takeoff:${line.measure.key}`, count);
      }
    }

    const overlapping = new Map<string, { readonly what: string; readonly text: string; count: number }>();
    for (const [id, matches] of overlaps) {
      const text = overlapText(matches);
      const what = (model.elements[id]?.kind ?? "element").replace(/_/g, " ");
      const key = `${what}|${text}`;
      const entry = overlapping.get(key);
      if (entry) entry.count += 1;
      else overlapping.set(key, { what, text, count: 1 });
      if (touched.has(id)) addGap(id, `takeoff:overlap:${text}`);
    }
    for (const [key, { what, text, count }] of overlapping) unfactored.set(`overlap|${key}|${count}`, `${what} (${count}, ${text})`);

    // What no factor counts, by group. An element the material factors count in full is missing nothing.
    takeoffSystems.forEach(({ linesOf, factorsFor }, i) => {
      const missing = new Map<string, { readonly label: string; count: number }>();
      for (const id of scopeIds) {
        if (byTakeoff(id) || (layerFactoredElements.has(id) && !materialGaps.has(id))) continue;
        const named = new Set<string>();
        for (const line of linesOf(model, id)) {
          if (touched.has(id) && !isSpaceLine(line)) addGap(id, `takeoff:unfactored:${line.group.key}:${line.typeId ?? ""}`);
          const { matching } = factorsFor(line);
          for (const { per } of matching) unfactored.set(`unit|${line.key}|${per}`, `${line.group.label} (factor unit "${per}" doesn't convert from ${line.measure.unit})`);
          const group = `${line.group.key}|${line.typeId ?? ""}`;
          if (matching.length > 0 || isSpaceLine(line) || named.has(group)) continue;
          named.add(group);
          const entry = missing.get(group);
          if (entry) entry.count += 1;
          else missing.set(group, { label: line.group.label, count: 1 });
        }
      }
      for (const [group, { label, count }] of missing) unfactored.set(`takeoff|${i}|${group}|${count}`, `${label} (${count}, no carbon factor)`);
    });
    // The takeoff has no line for a body no rule measures. With material factors it is named with the materials above.
    if (layerFactors.length === 0) {
      const unmeasured = new Map<string, string[]>();
      for (const id of scopeIds) {
        const el = model.elements[id];
        if (el && isPhysicalElement(el) && isUnmeasuredBody(el) && !measureElement(model.elements, el)) {
          const ids = unmeasured.get(el.kind);
          if (ids) ids.push(id);
          else unmeasured.set(el.kind, [id]);
        }
      }
      for (const [kind, ids] of unmeasured) {
        unfactored.set(`not_measured|${kind}|${ids.length}`, `${kind.replace(/_/g, " ")} (${ids.length}, not measured)`);
        for (const id of ids) if (touched.has(id)) addGap(id, "not_measured");
      }
    }
  }

  // What nothing factors can still change size. Then the two totals don't leave out the same thing, and are no tie.
  for (const id of gapIds) {
    const el = touched.has(id) ? model.elements[id] : undefined;
    if (el) addScope(id, `gap:measures:${JSON.stringify(measureElement(model.elements, el)?.values ?? {})}`);
  }

  lines.sort((a, b) => a.basis.localeCompare(b.basis) || a.label.localeCompare(b.label) || a.target.localeCompare(b.target));
  const totalKgCo2e = round3(lines.reduce((sum, l) => sum + l.kgCo2e, 0));
  const factoredCount = lines.length;
  const unfactoredCount = unfactored.size;
  const status: DesignOptionCarbonCoverageStatus = factoredCount === 0 ? "unfactored" : unfactoredCount === 0 ? "complete" : "partial";
  const scope = new Map<string, string>();
  for (const [id, tokens] of scopeEntries) scope.set(id, [...tokens].sort().join("|"));

  return {
    lines,
    totalKgCo2e,
    coverage: { status, factoredCount, unfactoredCount },
    unfactored,
    factoredCounts,
    scope,
    geometryProblems,
    gapIds,
  };
}

function countsDiffer(base: ReadonlyMap<string, number>, mine: ReadonlyMap<string, number>): string[] {
  return [...new Set([...base.keys(), ...mine.keys()])].sort().flatMap((k) => {
    const a = base.get(k) ?? 0;
    const b = mine.get(k) ?? 0;
    return a === b ? [] : [`${k}: ${a} element(s) factored on the baseline, ${b} on this option`];
  });
}

/** Compare baseline and each option's embodied carbon using the caller's factor source. */
export function compareCarbonOptions(
  model: ModelState,
  applied: readonly AppliedScenario[],
  input: DesignOptionCarbonInput | undefined,
  skip: (id: string, reason: string) => void,
  warnings: string[],
  missingReason = CARBON_NOT_GIVEN,
): Map<string, DesignOptionCarbon> {
  const out = new Map<string, DesignOptionCarbon>();
  const skipAll = (reason: string) => {
    skip(BASELINE_ID, reason);
    for (const a of applied) skip(a.scenario.id, reason);
  };
  if (!input) {
    skipAll(missingReason);
    return out;
  }

  let resolvedFactors: readonly DesignOptionCarbonFactor[];
  try {
    const raw = typeof input.source.factors === "function" ? input.source.factors() : input.source.factors;
    if (!Array.isArray(raw)) throw new Error("carbon.source.factors() must return a list of factors.");
    resolvedFactors = raw.map((f, i) => readFactor(f, `carbon.source.factors[${i}]`));
  } catch (err) {
    skipAll(err instanceof Error ? err.message : String(err));
    return out;
  }

  if (resolvedFactors.length === 0) {
    skipAll(`The carbon source "${input.source.id}" has no factors.`);
    return out;
  }

  const layerFactors = resolvedFactors.filter((f) => f.materialId !== undefined);
  const takeoffFactors = resolvedFactors.filter((f) => f.materialId === undefined);
  const touched = new Set<string>();
  for (const a of applied) {
    for (const id of affectedTakeoffIds(model.elements, a.afterElements, a.changedIds)) touched.add(id);
    for (const id of a.changedIds) touched.add(id);
  }
  const baseWork = newWorkOf(model, layerFactors, takeoffFactors);
  const options = applied.map((a) => {
    const work = newWorkOf(a.after, layerFactors, takeoffFactors);
    // A change to the list of phases can move an element whose own record is the same.
    const phaseMoved = movedByPhase(model, baseWork.only, a.after, work.only);
    for (const id of phaseMoved) touched.add(id);
    return { a, only: work.only, existingCount: work.leftOut.size, phaseMoved };
  });

  const evaluate = (side: ModelState, only: NewWork["only"]) => evaluateCarbonSide(side, input.source, layerFactors, takeoffFactors, touched, only);
  const base = evaluate(model, baseWork.only);
  // Keeping all the rated work is a known zero when an alternative builds
  // some of it. A missing factor or an unreadable quantity is never a zero.
  const keepsAll = (side: CarbonSide) =>
    side.lines.length === 0 && side.unfactored.size === 0 && side.geometryProblems.size === 0;
  const rebuilds = keepsAll(base) && options.some(({ phaseMoved }) =>
    [...phaseMoved].some((id) => baseWork.leftOut.has(id)));
  if (base.lines.length === 0 && !rebuilds) {
    const geom = [...base.geometryProblems.values()];
    const overlaps = [...base.unfactored].filter(([k]) => k.startsWith("overlap|")).map(([, text]) => text);
    const detail = (geom.length > 0 ? ` Unreadable geometry: ${geom.sort().join("; ")}.` : "") + (overlaps.length > 0 ? ` Left out: ${overlaps.sort().join("; ")}.` : "");
    skipAll(baseWork.leftOut.size > 0
      ? `Everything the carbon source "${input.source.id}" has a factor for was there before the job, so it adds no carbon to compare.${detail}`
      : `The carbon source "${input.source.id}" has no ${overlaps.length > 0 ? "single " : ""}factor matching anything this model measures.${detail}`);
    return out;
  }

  const moduleLabel = input.source.module ?? DEFAULT_MODULE;
  const toRow = (side: CarbonSide, existingElementCount: number): DesignOptionCarbon => {
    const deltaKgCo2e = round3(side.totalKgCo2e - base.totalKgCo2e);
    return {
      sourceId: input.source.id,
      module: moduleLabel,
      totalKgCo2e: side.totalKgCo2e,
      totalTCo2e: round3(side.totalKgCo2e / 1000),
      deltaKgCo2e,
      deltaTCo2e: round3(deltaKgCo2e / 1000),
      // An option that keeps everything the source factors builds none of it: a known zero, not a gap.
      coverage: keepsAll(side) ? { ...side.coverage, status: "complete" } : side.coverage,
      missingCount: side.coverage.unfactoredCount,
      unfactored: [...side.unfactored.values()].sort(),
      ...(existingElementCount > 0 ? { existingElementCount } : {}),
      lines: side.lines,
    };
  };

  out.set(BASELINE_ID, toRow(base, baseWork.leftOut.size));

  for (const { a, only, existingCount, phaseMoved } of options) {
    const side = evaluate(a.after, only);

    // 1. Unreadable layer geometry introduced or changed by this option.
    const newGeom = [...side.geometryProblems.entries()]
      .filter(([k]) => !base.geometryProblems.has(k))
      .map(([, msg]) => msg);
    if (newGeom.length > 0) {
      skip(a.scenario.id, `The option produces unreadable layer geometry: ${newGeom.sort().join("; ")}.`);
      continue;
    }

    // 2. Unfactored lines changed compared to baseline.
    const changedUnfactored = [...new Set([...side.unfactored.keys(), ...base.unfactored.keys()])]
      .filter((k) => side.unfactored.has(k) !== base.unfactored.has(k))
      .map((k) => side.unfactored.get(k) ?? base.unfactored.get(k) ?? k);
    if (changedUnfactored.length > 0) {
      skip(a.scenario.id, `The option changes lines the carbon source can't factor: ${[...new Set(changedUnfactored)].sort().join("; ")}.`);
      continue;
    }

    // An element this option keeps instead of building, or the reverse, changes the total on purpose. The source
    // has to factor all of it, or the difference leaves something out. Checks 3 and 4 then compare the rest.
    const unread = [...phaseMoved].filter((id) => base.gapIds.has(id) || side.gapIds.has(id)).sort();
    if (unread.length > 0) {
      skip(a.scenario.id, `The option changes whether the job builds ${unread.length} element(s) the carbon source can't factor in full (${unread.join(", ")}). Give the source a factor for them.`);
      continue;
    }
    const baseLike = phaseMoved.size > 0 ? evaluate(model, withoutMoved(model, baseWork.only, phaseMoved)) : base;
    const sideLike = phaseMoved.size > 0 ? evaluate(a.after, withoutMoved(a.after, only, phaseMoved)) : side;

    // 3. Elements moved in or out of factored scope.
    const moved = countsDiffer(baseLike.factoredCounts, sideLike.factoredCounts);
    if (moved.length > 0) {
      skip(a.scenario.id, `The option moves elements in or out of what the carbon source factors (${moved.join("; ")}). Give the source a factor for the option's types or materials.`);
      continue;
    }

    // 4. Like-for-like per-element contributor scope check.
    const different = [...new Set([...baseLike.scope.keys(), ...sideLike.scope.keys()])].filter((id) => baseLike.scope.get(id) !== sideLike.scope.get(id));
    if (different.length > 0) {
      skip(a.scenario.id, `The option changes which elements are factored or changes unfactored work (${different.length} affected). Supply carbon factors for both sides.`);
      continue;
    }

    out.set(a.scenario.id, toRow(side, existingCount));
  }

  const leftOut = [...out.values()].map((row) => row.existingElementCount ?? 0);
  const most = Math.max(...leftOut);
  if (most > 0) {
    const upTo = leftOut.every((n) => n === most) ? "" : "up to ";
    warnings.push(`Embodied carbon leaves out ${upTo}${most} element${most === 1 ? "" : "s"} that ${most === 1 ? "was" : "were"} there before the job.`);
  }

  return out;
}
