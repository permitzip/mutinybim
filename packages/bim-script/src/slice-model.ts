import { organizationLocksForWrite, organizationOf } from "@permitzip/bim-kernel";
import { supplyStandardRecordId } from "@permitzip/bim-pack-electrical";
import { isUntouchedModelFoundationType } from "@permitzip/bim-pack-structural";
import { asStair, STAIR_KIND } from "@permitzip/bim-pack-architecture";
import { stairArrivalDependencies } from "./stair-reads";
import { z } from "zod";
import type { ScriptPullRequest } from "./pull-requests";
import type { SliceBranchQuestions } from "./branch-questions";
import type { SliceCoordination } from "./branch-coordination";
import type { CalcInfo } from "@permitzip/bim-calc";
import {
  type BranchRevisionStatus,
  type BimElement,
  type Changeset,
  type AudienceWithheld,
  type LinkedSurfaceSource,
  type ModelState,
  type PartInstance,
  type PartTypeDefinition,
  type ScanCloud,
  audienceWithheld as withheldFor,
  DEFAULT_PHASE_ID,
  HOST_VOID_POINT,
  LINT_SETTINGS_FIRM_ID,
  LINT_SETTINGS_PROJECT_ID,
  ORGANIZATION_ROUTING_ZONES_ID,
  documentIndex,
  elementCount,
  elementLevel,
  elementsOfKind,
  floorPlanRemoved,
  hasKeptSets,
  hostedIds,
  hostedOpenings,
  isLiveElement,
  isProjectAssetRecord,
  meshFileIdsOf,
  modelLevels,
  relianceOfRecord,
  serviceLinksByRun,
  sharedKeptSetIds,
  sheetReferenceKey,
  slabCutKinds,
  surfaceBoundPlacement,
  timedWork,
  underlayVectorsIdOf,
  withoutInternalNotesOnWire,
  withoutPrivateNote,
} from "@permitzip/bim-kernel";
import { activePackSet, modelStatePackSet, withModelStatePacks, withPackSet } from "@permitzip/bim-kernel/packs";
import { policyForModel, type PolicyContext } from "@permitzip/bim-kernel/policy";
import type { ScriptReads } from "@permitzip/bim-library";
import {
  MAX_SLICE_LIBRARY_PARTS,
  RUN_FLOW_KINDS,
  SLICE_FORMAT,
  globMatch,
  modelAddOns,
  scriptCalcs,
  type IssuedAgainRow,
  type LinkedPointSample,
  type ModelSlice,
  type ScriptAsBuiltDifferences,
  type ScriptMetricsSeries,
  type ScriptRiskTrend,
  type ScriptStageAt,
  type ScriptUndoHistory,
  type ScriptVersionDelta,
  type SliceBranchInfo,
  type SliceCompareToBase,
  type SliceCompareToBaseSnapshots,
  type SliceOptionCopies,
  type SliceSavedVersionGuard,
  type SliceVariantReview,
} from "./slice";

/** Options controlling how `sliceModel` builds a script's model slice. */
export interface SliceModelOptions {
  /** A checks script editing only levels may affect stairs on other storeys. */
  readonly arrivalLevelReaders?: boolean;
  /** The model given is one level or zone of a larger one. */
  readonly areaOnly?: boolean;
  /**
   * Host-controlled opt-in to keep org/team-scoped `privateNote` fields in the
   * slice for authorized internal users and agents acting on their behalf
   * (default `false`, fail-closed).
   */
  readonly includePrivateNotes?: boolean;
  /** Current hosted branch metadata when read from a branch-capable model server (null on Main). */
  readonly branch?: SliceBranchInfo | null;
  /** Hosted branches known on the model when read from a branch-capable model server. */
  readonly branches?: readonly SliceBranchInfo[];
  /** Authoritative branch heads on a bounded, report-only read. */
  readonly branchStatus?: readonly BranchRevisionStatus[];
  /** Authorized model review rows, only when explicitly requested and supported by the host. */
  readonly pullRequests?: readonly ScriptPullRequest[];
  /** `reads.branchQuestions`: the elements its questions are pinned to that this model has join the slice, so a reply can be pinned to them. */
  readonly branchQuestions?: SliceBranchQuestions;
  /** `reads.coordination`: cross-branch assignments, dependencies, notices, and question resolution proposals/decisions. */
  readonly coordination?: SliceCoordination;
  /** Only the verdict crosses the sandbox. The caller supplied the pins. */
  readonly orderedVariants?: SliceVariantReview;
  /** `reads.compareToBase`: ids and changed field groups per option, as far as the caller may read each branch. */
  readonly compareToBase?: SliceCompareToBase;
  /** `reads.compareToBase.metrics`: sanitized full-model snapshots for base and comparable options only (private notes stripped). */
  readonly compareToBaseSnapshots?: SliceCompareToBaseSnapshots;
  /** `reads.optionCopies`: authorized sanitized full-model snapshots of child `option` lineage copies (private notes stripped, #2262). */
  readonly optionCopies?: SliceOptionCopies;
  /** `reads.savedVersionGuard`: intervening-editor guard verdict on the current option branch (#2353 / #3485). */
  readonly savedVersionGuard?: SliceSavedVersionGuard;
  /** Optional revision used to seed deterministic IDs during disjoint HEAD rebase. */
  readonly seedRevision?: number;
  /** Linked architectural/IFC surface sources to expose via `ctx.model.linked*` and `ctx.model.snapToLinkedWall`. */
  /** Only a host with a complete, untruncated inventory may attest this. */
  readonly moveLinkInventoryComplete?: true;
  readonly linkedSources?: readonly LinkedSurfaceSource[];
  /** The model has linked models the host couldn't read, or `linkedSources` holds only part of them. */
  readonly linkedIncomplete?: true;
  /** Names of the linked models the host couldn't read. They are not in `linkedSources`. */
  readonly linkedUnread?: readonly string[];
  readonly linkedSamples?: readonly LinkedPointSample[];
  /** `reads.pointClouds`: the linked point clouds the host read, with their samples. */
  readonly pointClouds?: readonly ScanCloud[];
  /**
   * `reads.undo`: the history the host read on this branch (or why it couldn't). Every element the
   * changesets touched joins the slice, so the undo restores and removes against what stands now.
   */
  readonly undo?: ScriptUndoHistory;
  /** `reads.versionDelta`: what the host read between the two saved versions (or why it couldn't). */
  readonly versionDelta?: ScriptVersionDelta;
  /** `reads.asBuiltDifferences`: what the host read of as-built differences between two saved versions (or why it couldn't). */
  readonly asBuiltDifferences?: ScriptAsBuiltDifferences;
  readonly issuedAgain?: IssuedAgainRow[];
  /** `reads.stageAt`: what the host read of the named elements' stages at saved revisions (or why it couldn't). */
  readonly stageAt?: ScriptStageAt;
  /** `reads.metricsSeries`: the metrics milestone series read across saved versions (or why it couldn't). */
  readonly metricsSeries?: ScriptMetricsSeries;
  /** `reads.riskTrend`: what the host read across saved versions for `checks.riskTrend` (or why it couldn't). */
  readonly riskTrend?: ScriptRiskTrend;
  /** Project/model-scoped read-only firm & project policy snapshot attached by the host. */
  readonly policy?: PolicyContext;
}

function inReads(el: BimElement, reads: ScriptReads, ids: ReadonlySet<string>): boolean {
  if (reads.all) return true;
  if (ids.has(el.id)) return true;
  if (reads.levels && el.kind === "level") return true;
  if (reads.kinds?.includes(el.kind)) return true;
  if (el.kind === "part_type" && reads.partTypes?.some((p) => globMatch(p, el.id))) return true;
  return false;
}

const isTextStyleRecord = (el: BimElement): boolean => el.kind === "organization" && el.entry.type === "text_style";

/** The calcs `reads.calc` names that read the model, each once, under the model's add-ons (an id no calc has, or a calc that reads no model, asks nothing of the slice). */
function modelCalcs(model: ModelState, reads: ScriptReads): CalcInfo[] {
  const ids = [...new Set(reads.calc ?? [])];
  if (ids.length === 0) return [];
  return withPackSet(modelStatePackSet(model), () =>
    ids.flatMap((id) => {
      const info = scriptCalcs.get(id)?.info;
      return info?.needsModel || info?.readsGivenModel ? [info] : [];
    }),
  );
}

/**
 * The slice of `model` that `reads` names (one pass over the elements). A
 * model-reading calc in `reads.calc` adds every element of the kinds it
 * declares, or the whole model when it declares none.
 *
 * By default (`options.includePrivateNotes` omitted or `false`, fail-closed),
 * org/team-scoped `privateNote` fields are stripped from determinations, rules,
 * and requirement states. Pass `{ includePrivateNotes: true }` only when the
 * host has verified the caller (and agent acting on their behalf) is authorized
 * to read internal notes. A shared-only read always narrows that grant, including undo history.
 */
export function sliceModel(
  model: ModelState,
  reads: ScriptReads,
  selection: readonly string[] = [],
  features: readonly string[] = [],
  library: Readonly<Record<string, PartTypeDefinition>> = {},
  options: SliceModelOptions = {},
): ModelSlice {
  return timedWork("pick a script's records", elementCount(model.elements), () => sliceNow(model, reads, selection, features, library, options));
}

function sliceNow(
  model: ModelState,
  reads: ScriptReads,
  selection: readonly string[],
  features: readonly string[],
  library: Readonly<Record<string, PartTypeDefinition>>,
  options: SliceModelOptions,
): ModelSlice {
  const includePrivateNotes = reads.sharedOnly !== true && options.includePrivateNotes === true;
  const ids = new Set<string>(reads.ids === "selection" ? selection : (reads.ids ?? []));
  const undo = options.undo;
  if (undo && "history" in undo) for (const cs of undo.history) for (const id of undoTouched(cs)) ids.add(id);
  for (const q of options.branchQuestions?.questions ?? []) {
    for (const id of q.elementIds) ids.add(id);
    if (q.point) ids.add(q.point.levelId);
  }
  const calcs = modelCalcs(model, reads);
  const whole = reads.all === true || calcs.some((c) => c.modelKinds === undefined);
  const calcKinds = new Set(calcs.flatMap((c) => c.modelKinds ?? []));
  const elements: Record<string, BimElement> = {};
  let modelElementCount = 0;
  for (const id in model.elements) {
    const el = model.elements[id];
    if (!isLiveElement(el)) continue;
    modelElementCount++;
    // The model's own materials and layer sets always come along (a few records), so a script that names
    // `project.…` in a layer, a face or a part body resolves it whatever its reads name. So do its text styles:
    // without them a script would measure and arrange view titles in the standard lettering.
    if (whole || calcKinds.has(el.kind) || inReads(el, reads, ids) || isProjectAssetRecord(el) || isTextStyleRecord(el)) {
      elements[id] = el;
      // Editing even one row validates the live list against its sheet. Carry
      // the owner through the normal sheet pass, including markup read guards.
      if (!whole && el.kind === "drawing_item" && el.block?.table?.kind === "keynotes" && el.block.table.sheetId === el.ownerId) {
        const sheet = model.elements[el.ownerId];
        if (isLiveElement(sheet) && sheet.kind === "sheet") elements[sheet.id] = sheet;
      }
    }
  }
  let wallVoidKinds: ReadonlySet<string> | undefined;
  const cutsWall = (kind: string) => {
    wallVoidKinds ??= withModelStatePacks(model, () => new Set(
      activePackSet().items(HOST_VOID_POINT).filter(row => row.hostKinds.includes("wall")).map(row => row.kind),
    ));
    return wallVoidKinds.has(kind);
  };
  // Auto-hydrate referenced `part` instances, `part_type` definitions, and `service_link`s whenever
  // parts or run elements are in the slice, so kernel edits (`resize_stretch`, `set_pipe_sizes`,
  // `set_run_insulation`, `place_run_accessory`, etc.) never fail with missing part/type/link errors
  // just because the caller omitted `"part"` or `"part_type"`.
  const hydratePartTypes =
    reads.kinds?.includes("part") ||
    reads.kinds?.includes("run_segment") ||
    reads.kinds?.includes("run_fitting") ||
    Object.values(elements).some((e) => e.kind === "part" || e.kind === "run_segment" || e.kind === "run_fitting");
  const wallHosts = new Set<string>();
  if (hydratePartTypes) {
    const addPartAndDeps = (part: PartInstance) => {
      elements[part.id] = part;
      const pt = model.elements[part.typeId];
      if (pt?.kind === "part_type" && !elements[pt.id]) elements[pt.id] = pt;
      if (!whole && part.host?.kind === "wall_face") wallHosts.add(part.host.elementId);
      for (const linkId of Object.values(part.served ?? {})) {
        const link = model.elements[linkId];
        if (link?.kind === "service_link" && !elements[link.id]) elements[link.id] = link;
      }
    };
    const addNeighbor = (id: string) => {
      if (elements[id]) return;
      const linked = model.elements[id];
      if (!isLiveElement(linked)) return;
      if (linked.kind === "part") addPartAndDeps(linked);
      else if (linked.kind === "run_segment" || linked.kind === "run_fitting") elements[id] = linked;
    };
    for (const el of Object.values(elements)) {
      if (el.kind === "part") {
        addPartAndDeps(el);
        // Moving a part can also edit its attached run. Include it before the
        // one-hop pass below so validation can see the run's far connection.
        for (const link of Object.values(el.links ?? {})) addNeighbor(link.elementId);
      }
    }
    // Snapshot the runs after adding the selected parts' connections. Their
    // immediate neighbors can be parts, fittings or segments. Stop there.
    for (const el of Object.values(elements)) {
      if (el.kind === "run_segment") {
        if (el.links.start) addNeighbor(el.links.start.elementId);
        if (el.links.end) addNeighbor(el.links.end.elementId);
        // And the branch fittings it hosts: without them an edit on the run is refused for an open
        // "lists a branch into-…-f2 that isn't on it" issue (MutinyBench RJ-03: a script that read the
        // Level 2 branch by id to tie a lavatory into it).
        for (const id of el.branches) addNeighbor(id);
      } else if (el.kind === "run_fitting") {
        for (const p of el.ports) if (p.link) addNeighbor(p.link.elementId);
      }
    }
  }
  // A wall may already be selected by id or kind without its cuts. Resolve each
  // host once, including hosts of parts discovered through run connections.
  for (const wallId of wallHosts) {
    const wall = model.elements[wallId];
    if (!isLiveElement(wall) || wall.kind !== "wall") continue;
    elements[wallId] = wall;
    // An implicit host needs its type for inherited properties, just as a hosted
    // opening does. Carry that one live definition without loading a catalogue.
    const type = wall.typeId ? model.elements[wall.typeId] : undefined;
    if (isLiveElement(type) && type.kind === "element_type") elements[type.id] ??= type;
    for (const id of hostedIds(model.elements, wallId)) {
      const cut = model.elements[id];
      if (isLiveElement(cut) && cutsWall(cut.kind)) elements[id] = cut;
    }
  }
  // Every run and every part, but not the loads on them, reads as if those loads were gone: bring the load
  // points, and the connection types and templates that say what each carries.
  if (!whole && RUN_FLOW_KINDS.every((kind) => reads.kinds?.includes(kind))) {
    for (const el of elementsOfKind(model.elements, "load_point")) elements[el.id] = el;
    for (const el of elementsOfKind(model.elements, "service_catalog")) {
      if (el.entry.type === "connection_type" || el.entry.type === "load_template") elements[el.id] = el;
    }
  }
  // Walk explicit references even across storeys. A levels catalogue alone
  // must not pull in every stair in an unrelated script.
  if (!whole) {
    // A fitting or a service link can bring a segment into the slice even
    // when the script never named the segment. Its owners still guard deletion.
    let owners: ReturnType<typeof serviceLinksByRun> | undefined;
    const addRunOwners = (span: Extract<BimElement, { kind: "run_segment" }>) => {
      owners ??= serviceLinksByRun(model.elements);
      for (const link of owners.get(span.id) ?? []) elements[link.id] = link;
    };
    for (const span of Object.values(elements)) if (span.kind === "run_segment") addRunOwners(span);
    const selected = Object.values(elements).filter(el => el.kind !== "level" || ids.has(el.id) || options.arrivalLevelReaders);
    // An ordinary service edit revalidates its existing assignments. Keep just those
    // segments in scope, even when the script only asked for parts and service links.
    for (const link of selected) {
      if (link.kind !== "service_link") continue;
      for (const id of link.realizedBy ?? []) {
        const span = model.elements[id];
        if (span?.kind === "run_segment" && !elements[id]) {
          elements[id] = span;
          addRunOwners(span);
        }
      }
    }
    for (const dep of stairArrivalDependencies(model, selected)) elements[dep.id] = dep;
  }
  const missingArrivalSlabs = new Set<string>();
  let hasStairs = false;
  let implicitTop = false;
  // Named surface bindings need the line's own levels as well as each target and its level.
  // Even a missing target's plan marker is located on the line's level (#434).
  let slabCuts: readonly string[] | undefined;
  const subjects = Object.values(elements);
  for (const el of subjects) {
    // A part type shaped by a mesh file brings the file's record: its digest, counts and measures (`ifc.mesh`).
    if (el.kind === "part_type") {
      for (const id of meshFileIdsOf(el.definition)) {
        const file = model.elements[id];
        if (file) elements[id] ??= file;
      }
    }
    // A linked drawing referencing a separate `underlay_vectors` record brings that record automatically.
    if (el.kind === "drawing_underlay") {
      const vecId = underlayVectorsIdOf(el);
      if (vecId) {
        const vec = model.elements[vecId];
        if (vec) elements[vecId] ??= vec;
      }
    }
    // An element that kept its IFC file's sets brings the records of the sets it shares with others, and the openings in it:
    // whether its kept quantities still describe it counts them (`ifc.keptSets`).
    if (hasKeptSets(el)) {
      for (const id of sharedKeptSetIds(el)) {
        const shared = model.elements[id];
        if (shared) elements[id] ??= shared;
      }
      for (const o of hostedOpenings(model.elements, el.id)) {
        elements[o.id] ??= o;
        // Its type can give its sill or shape.
        const type = "typeId" in o && typeof o.typeId === "string" ? model.elements[o.typeId] : undefined;
        if (type) elements[type.id] ??= type;
      }
    }
    // A foundation drawn with only its size carries a type the model made for it. Bring that one, so a join can tell it
    // from a type an engineer chose; every other type still has to be named in the script's reads.
    if (el.kind === "component" && el.typeId !== undefined && !elements[el.typeId]) {
      const type = model.elements[el.typeId];
      if (type?.kind === "element_type" && isUntouchedModelFoundationType(type)) elements[type.id] = type;
    }
    // A window can take its sill from its type. Bring only the types used by the wall openings in this slice.
    if ("hostId" in el && "typeId" in el && typeof el.typeId === "string" && !elements[el.typeId]) {
      const type = model.elements[el.typeId];
      if (type?.kind === "element_type" && cutsWall(el.kind)) elements[type.id] = type;
    }
    if (String(el.kind) === STAIR_KIND) {
      const stair = asStair(el);
      hasStairs = true;
      if (!stair?.topLevelId) implicitTop = true;
      if (stair?.arrivalSlabId && !model.elements[stair.arrivalSlabId]) missingArrivalSlabs.add(stair.arrivalSlabId);
      if (stair?.entrySlabId && !model.elements[stair.entrySlabId]) missingArrivalSlabs.add(stair.entrySlabId);
    }
    // A selected wall needs its own elevation even when the comparison
    // part is free or mounted on a linked face with no native host.
    if (!whole && el.kind === "wall") {
      const level = elementLevel(model.elements, el);
      if (level && isLiveElement(level)) elements[level.id] = level;
    }
    if (el.kind === "wall" && el.endAttachments) {
      for (const attachment of [el.endAttachments.start, el.endAttachments.end]) {
        if (!attachment) continue;
        const target = model.elements[attachment.wallId];
        if (target?.kind !== "wall") continue;
        // A newly included wall can have bindings of its own. Visit it once, even in a cycle.
        if (!elements[target.id]) {
          elements[target.id] = target;
          subjects.push(target);
        }
        const targetLevel = elementLevel(model.elements, target);
        if (targetLevel) elements[targetLevel.id] = targetLevel;
      }
    }
    const bound = surfaceBoundPlacement(el);
    if (!bound || (bound.topSurface?.elementId === undefined && bound.baseSurface?.elementId === undefined)) continue;
    for (const id of [bound.levelId, bound.topLevelId]) {
      if (id === undefined || elements[id]) continue;
      const level = model.elements[id];
      if (level?.kind === "level") elements[id] = level;
    }
    for (const [binding, slabRole] of [[bound.topSurface, "structure"], [bound.baseSurface, "floor"]] as const) {
      if (binding?.elementId === undefined) continue;
      const id = binding.elementId;
      const target = model.elements[id];
      if (!target) continue;
      if (!elements[target.id]) elements[target.id] = target;
      const level = elementLevel(model.elements, target);
      if (level && !elements[level.id]) elements[level.id] = level;
      if (target.kind === "slab" && binding.to === slabRole) {
        const cutKinds = slabCuts ??= withModelStatePacks(model, slabCutKinds);
        if (cutKinds.length === 0) continue;
        for (const hostedId of hostedIds(model.elements, id)) {
          const hosted = model.elements[hostedId];
          if (hosted && cutKinds.includes(hosted.kind)) elements[hostedId] ??= hosted;
        }
      }
    }
  }
  // A part in the slice brings its level (and the level it is planned for), so an edit on it isn't
  // refused for an open "is hosted on level L1, which does not exist" issue the slice made up
  // (MutinyBench v3.3 LT-01, DL-02: the scripts read parts but not levels).
  for (const el of Object.values(elements)) {
    if (el.kind !== "part") continue;
    for (const levelId of [el.levelId, el.planned?.levelHint]) {
      if (levelId === undefined || elements[levelId]) continue;
      const level = model.elements[levelId];
      if (level?.kind === "level") elements[level.id] = level;
    }
  }
  // A run in the slice brings its system, so a kernel edit on it never reads the run as having
  // "no system" just because the caller omitted `"mep_system"` (MutinyBench trace review, #256).
  for (const el of Object.values(elements)) {
    if (!("systemId" in el) || typeof el.systemId !== "string" || elements[el.systemId]) continue;
    const system = model.elements[el.systemId];
    if (system?.kind === "mep_system") elements[system.id] = system;
  }
  // Runs and linked parts in the slice bring their level too, so an edit on them isn't refused for
  // an open "on level L1, which does not exist" issue the slice made up (MutinyBench ED-13: the
  // script read only mep_system, run_segment and run_fitting).
  for (const el of Object.values(elements)) {
    if ((el.kind !== "run_segment" && el.kind !== "run_fitting" && el.kind !== "part") || !("levelId" in el) || typeof el.levelId !== "string" || elements[el.levelId]) continue;
    const level = model.elements[el.levelId];
    if (level?.kind === "level") elements[level.id] = level;
  }
  // Editing a sheet validates every set that contains it. Discover those
  // sets before loading their members, using only the original sheets and
  // explicitly requested sets as roots. Overlapping sets must not recursively
  // pull the whole drawing register into a single-sheet read.
  if (!whole && !reads.kinds?.includes("sheet_set")) {
    const roots = new Set<string>();
    for (const el of Object.values(elements)) {
      if (el.kind === "sheet" && !el.deleted) roots.add(el.id);
      if (el.kind === "sheet_set" && !el.deleted) {
        for (const id of el.sheetIds) roots.add(id);
      }
    }
    if (roots.size) {
      // Use the same live membership index as sheet edits and undo. Discover
      // only one hop, even when a sibling is part of another set.
      const { sheetSetsBySheet } = documentIndex(model);
      for (const id of roots) {
        for (const set of sheetSetsBySheet.get(id) ?? []) elements[set.id] ??= set;
      }
    }
  }
  // Both requested and containing sets need their live members. Resolve these
  // before calculating unambiguous sheet references and loading review markups.
  for (const el of Object.values(elements)) {
    if (el.kind !== "sheet_set" || el.deleted) continue;
    for (const memberId of el.sheetIds) {
      if (elements[memberId]) continue;
      const sheet = model.elements[memberId];
      if (sheet?.kind === "sheet" && !sheet.deleted) elements[sheet.id] = sheet;
    }
  }
  const sheetIds = new Set<string>();
  const keys = whole || reads.kinds?.includes("sheet") ? undefined : new Set<string>();
  for (const el of Object.values(elements)) {
    if (el.kind !== "sheet" || el.deleted) continue;
    sheetIds.add(el.id);
    keys?.add(sheetReferenceKey(el.id));
    keys?.add(sheetReferenceKey(el.number));
  }
  let sheetReads: ModelSlice["sheetReads"];
  if (!whole && sheetIds.size > 0) {
    const docs = documentIndex(model);
    if (keys) {
      let omitted = false;
      for (const sheet of docs.sheets) {
        if (sheetIds.has(sheet.id)) continue;
        omitted = true;
        keys.delete(sheetReferenceKey(sheet.id));
        keys.delete(sheetReferenceKey(sheet.number));
      }
      sheetReads = omitted ? [...keys] : "all";
    }
    for (const id of sheetIds) {
      for (const item of docs.markupsBySheet.get(id) ?? []) elements[item.id] ??= item;
    }
    // A callout between two views here puts a number bubble on the title it points at, so titles measure as they print.
    for (const view of Object.values(elements)) {
      if (view.kind !== "view") continue;
      for (const item of docs.itemsByOwner.get(view.id) ?? []) {
        if (item.shape === "callout" && item.callout?.viewId && elements[item.callout.viewId]?.kind === "view") {
          elements[item.id] ??= item;
        }
      }
    }
  }
  // Always hydrate the model's singleton `site` element (true north, shared coordinates,
  // geographic location, climate/design-day conditions) so `building.siteLocation`,
  // partial `building.setSiteLocation` updates, and altitude/solar calcs never silently
  // read sea-level defaults just because a script omitted `"site"` from `reads.kinds`.
  const siteEl = model.elements["site"];
  if (siteEl?.kind === "site" && !elements[siteEl.id]) elements[siteEl.id] = siteEl;
  // Hydrate persisted project routing-zone policy rules so `checks.routingZones(ctx)` evaluates them
  // automatically without forcing scripts to include `"organization"` in `reads.kinds`.
  const routingZonesEl = model.elements[ORGANIZATION_ROUTING_ZONES_ID];
  if (routingZonesEl?.kind === "organization" && !routingZonesEl.deleted && !elements[routingZonesEl.id]) {
    elements[routingZonesEl.id] = routingZonesEl;
  }
  // The model's stored check rule settings (firm, project) come along by id, so `checks.clashes`,
  // `checks.rules` and `checks.configureRules` see the same rules whatever the script's reads name.
  // A narrow read of electrical equipment still needs the project's voltage standard.
  for (const settingsId of [LINT_SETTINGS_FIRM_ID, LINT_SETTINGS_PROJECT_ID, supplyStandardRecordId()]) {
    if (!settingsId) continue;
    const settingsEl = model.elements[settingsId];
    if (settingsEl?.kind === "service_catalog" && !elements[settingsEl.id]) elements[settingsEl.id] = settingsEl;
  }
  // Always hydrate model-level Code Study / jurisdiction / occupancy determinations (so calcs honor adopted
  // editions automatically) plus active determinations anchored to elements or systems already
  // present in the slice (so strict provenance, storybook(), why(), and dependsOn() stay complete
  // without forcing callers to dump every determination in large models).
  const sliceAnchors = new Set<string>(Object.keys(elements));
  for (const el of Object.values(elements)) {
    if ("systemId" in el && typeof el.systemId === "string" && el.systemId) sliceAnchors.add(el.systemId);
  }
  for (const el of Object.values(model.elements)) {
    if (el.kind !== "determination") continue;
    const det = el.determination;
    if (!det || det.status === "superseded" || det.status === "rejected") continue;
    // The building's own occupancy group sets code limits as its codes of record do. A room's comes with the room.
    const isModelCode = typeof det.key === "string" && (det.key === "jurisdiction" || det.key.startsWith("code_of_record.") || (det.key === "occupancy" && det.subject?.kind === "model"));
    const subjectId = det.subject?.id;
    const touchesSlice = typeof subjectId === "string" && sliceAnchors.has(subjectId);
    if (isModelCode || touchesSlice) {
      elements[el.id] = el;
    }
  }
  // Never mistake a custom phase for New construction in a partial read.
  // Use the existing dependency walk to carry the selected elements' phase
  // records (and any reordered default), without unrelated organization data.
  const addPhase = (id: string) => {
    const phase = model.elements[id];
    if (phase?.kind === "organization" && !phase.deleted && phase.entry.type === "phase") elements[id] = phase;
  };
  const addPhases = (el: BimElement) => {
    if (whole) return;
    // The schedule names a design phase independently of a member's own life.
    if (el.kind === "construction_stage" && el.stage.phaseId !== undefined) addPhase(el.stage.phaseId);
    if (el.phaseCreated === undefined && el.phaseDemolished === undefined) return;
    if (el.phaseCreated !== undefined) addPhase(el.phaseCreated);
    if (el.phaseDemolished !== undefined) addPhase(el.phaseDemolished);
    addPhase(DEFAULT_PHASE_ID);
  };
  // Hydrate elements referenced by `Reliance` on any governed record already in the slice so
  // `documents.recordValidity()` and `documents.unifiedStorybook()` never report false "was removed"
  // staleness merely because a script omitted `"slab"` or `"part"` from `reads.kinds`.
  const MAX_RELIANCE_HYDRATE = 250;
  let hydratedReliance = 0;
  for (const el of Object.values(elements)) {
    addPhases(el);
    const rel = relianceOfRecord(el);
    if (!rel) continue;
    for (const fact of rel.facts) {
      if (hydratedReliance >= MAX_RELIANCE_HYDRATE) break;
      if (elements[fact.id]) continue;
      const target = model.elements[fact.id];
      // A saved fact can outlive its subject. Reintroducing a deleted record
      // would count it as live and could even mask an omitted element.
      if (isLiveElement(target)) {
        elements[target.id] = target;
        addPhases(target);
        hydratedReliance += 1;
      }
    }
  }
  // Strip org/team-scoped `privateNote` by default (fail-closed) unless the host explicitly
  // authorized internal notes for this caller/agent via `options.includePrivateNotes: true` (#275).
  // Capture count-only withholding metadata before stripping so `documents.audienceWithheld`
  // reports true counts without ever exposing a byte of private note text.
  let sliceWithheld: ModelSlice["audienceWithheld"];
  if (!includePrivateNotes) {
    const slicedState: ModelState = { ...model, elements };
    const outside = withheldFor(slicedState, { readerPartyId: null });
    if (outside.notes > 0) {
      const partyIds = new Set<string>();
      for (const el of Object.values(elements)) {
        JSON.stringify(el, (key, value: unknown) => {
          if (key === "privateNotes" && Array.isArray(value)) {
            for (const pn of value) {
              if (pn && typeof pn === "object" && typeof (pn as { partyId?: unknown }).partyId === "string") {
                const id = (pn as { partyId: string }).partyId.trim();
                if (id) partyIds.add(id);
              }
            }
          }
          return value;
        });
      }
      const byParty: Record<string, AudienceWithheld> = {};
      for (const partyId of [...partyIds].sort()) {
        byParty[partyId] = withheldFor(slicedState, { readerPartyId: partyId });
      }
      sliceWithheld = { outside, ...(Object.keys(byParty).length > 0 ? { byParty } : {}) };
    }
    for (const id in elements) {
      const el = elements[id];
      if (el) elements[id] = withoutPrivateNote(el);
    }
  }
  const connections = whole ? [...model.connections] : model.connections.filter((c) => elements[c.a.elementId] !== undefined && elements[c.b.elementId] !== undefined);
  const removedFloorPlans = whole ? modelLevels(model).filter((level) => floorPlanRemoved(model, level)).map((level) => level.id) : [];
  const partLibrary: Record<string, PartTypeDefinition> = {};
  for (const [typeId, definition] of Object.entries(library)) {
    if (model.elements[typeId] || !reads.partTypes?.some((p) => globMatch(p, typeId))) continue;
    if (Object.keys(partLibrary).length >= MAX_SLICE_LIBRARY_PARTS) break;
    partLibrary[typeId] = definition;
  }
  // Partial reads may lack the organization records that hold the rows.
  let scheduleLockedIds: string[] = [];
  if (!whole && (reads.kinds?.includes("view") || ids.size > 0)) {
    const org = organizationOf(model);
    if (org.lockedElementIds.size || org.lockedCategories.size || org.groups.some((g) => g.entry.locked)) {
      scheduleLockedIds = organizationLocksForWrite(model.elements, Object.values(elements).map((el) => el.id)).map((lock) => lock.elementId);
    }
  }
  return {
    ...(scheduleLockedIds.length ? { scheduleLockedIds } : {}),
    format: SLICE_FORMAT,
    version: 1,
    modelId: model.modelId,
    revision: Number(model.revision),
    reads,
    selection: [...selection],
    elements,
    connections,
    settings: model.settings,
    features: [...features],
    ...(sheetReads ? { sheetReads } : {}),
    addOns: modelAddOns(model),
    // reads.all can cover a level or zone. Keep the stair evidence even when
    // the host cannot certify that this snapshot covers the entire model.
    ...(hasStairs ? { arrivalReads: { missingSlabs: [...missingArrivalSlabs], stories: implicitTop } } : {}),
    ...(Object.keys(partLibrary).length > 0 ? { partLibrary } : {}),
    ...(calcs.length > 0 ? { calcs: calcs.map((c) => c.id) } : {}),
    ...(Object.keys(elements).length === modelElementCount && connections.length === model.connections.length ? { complete: true } : {}),
    ...(removedFloorPlans.length > 0 ? { removedFloorPlans } : {}),
    // `complete` compares with the model given, which may itself be one area of a larger one.
    ...(options.areaOnly || model.partialRead ? { areaOnly: true as const } : {}),
    ...(includePrivateNotes ? { includePrivateNotes: true } : {}),
    ...(sliceWithheld ? { audienceWithheld: sliceWithheld } : {}),
    ...(options.branch !== undefined ? { branch: options.branch } : {}),
    ...(options.pullRequests !== undefined ? { pullRequests: options.pullRequests } : {}),
    ...(options.orderedVariants ? { orderedVariants: options.orderedVariants } : {}),
    ...(options.compareToBase ? { compareToBase: options.compareToBase } : {}),
    ...(reads.compareToBase?.metrics && options.compareToBaseSnapshots ? { compareToBaseSnapshots: options.compareToBaseSnapshots } : {}),
    ...(reads.optionCopies && options.optionCopies ? { optionCopies: options.optionCopies } : {}),
    ...(reads.savedVersionGuard && options.savedVersionGuard ? { savedVersionGuard: options.savedVersionGuard } : {}),
    ...(options.branchStatus !== undefined ? { branchStatus: options.branchStatus } : {}),
    ...(options.branchQuestions !== undefined ? { branchQuestions: options.branchQuestions } : {}),
    ...(options.coordination !== undefined ? { coordination: options.coordination } : {}),
    ...(options.branches !== undefined ? { branches: [...options.branches] } : {}),
    ...(options.seedRevision !== undefined ? { seedRevision: options.seedRevision } : {}),
    ...(options.moveLinkInventoryComplete ? { moveLinkInventoryComplete: true as const } : {}),
    ...(options.linkedSources && options.linkedSources.length > 0 ? { linkedSources: options.linkedSources } : {}),
    ...(options.linkedIncomplete ? { linkedIncomplete: true as const } : {}),
    ...(options.linkedUnread && options.linkedUnread.length > 0 ? { linkedUnread: options.linkedUnread } : {}),
    ...(reads.linkedPoints && options.linkedSamples ? { linkedSamples: options.linkedSamples } : {}),
    ...(reads.pointClouds && options.pointClouds ? { pointClouds: options.pointClouds } : {}),
    ...(undo ? { undo: "history" in undo ? { actorId: undo.actorId, history: undo.history.map((cs) => historyForSlice(cs, includePrivateNotes)) } : undo } : {}),
    ...(reads.issuedAgain && options.issuedAgain ? { issuedAgain: options.issuedAgain } : {}),
    ...(reads.versionDelta && options.versionDelta ? { versionDelta: options.versionDelta } : {}),
    ...(reads.asBuiltDifferences && options.asBuiltDifferences ? { asBuiltDifferences: options.asBuiltDifferences } : {}),
    ...(reads.stageAt && options.stageAt ? { stageAt: options.stageAt } : {}),
    ...(reads.metricsSeries && options.metricsSeries ? { metricsSeries: options.metricsSeries } : {}),
    ...(reads.riskTrend && options.riskTrend ? { riskTrend: options.riskTrend } : {}),
    ...(options.policy ? { policy: policyForModel(options.policy, model.modelId) } : {}),
  };
}

/** Every element id a changeset wrote, removed or holds a before-image of. */
function undoTouched(cs: Changeset): string[] {
  return [...cs.elements.map((el) => el.id), ...(cs.removedIds ?? []), ...Object.keys(cs.before ?? {})];
}

/** The same changeset with its notes taken out: only that it is still an object with its element list. */
const projectedChangeset = z.custom<Changeset>((v) => typeof v === "object" && v !== null && "elements" in v && Array.isArray(v.elements));

/** Project one revision at a time so a long history never needs a single large JSON string. */
function historyForSlice(cs: Changeset, includePrivateNotes: boolean): Changeset {
  if (includePrivateNotes && !cs.privateNoteOrigin) return cs;
  const frame = JSON.stringify(cs);
  const visible = withoutInternalNotesOnWire(frame, includePrivateNotes);
  return visible === frame ? cs : projectedChangeset.parse(JSON.parse(visible));
}
