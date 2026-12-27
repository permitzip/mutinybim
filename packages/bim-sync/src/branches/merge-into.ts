import {
  ForkHistoryError,
  changedSettingsKeys,
  elementsOfKind,
  lastMergeInto,
  mergeIntoBase,
  planBranchMergeInto,
  NOTHING_RECEIVED,
  receivedThrough,
  settingsAt,
  stateAt,
  withUpgradePolicy,
  type Actor,
  type BimElement,
  type BranchMergeIntoPlan,
  type BranchRef,
  type BranchStart,
  type CarryingLine,
  type Changeset,
  type ElementId,
  type MergeIntoBase,
  type MergeIntoResolutionInput,
  type ModelSettings,
  type ModelState,
  type ReceivedThrough,
  type UpgradePolicy,
} from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { connectionChangesSinceFork, netConnectionChanges } from "@permitzip/bim-kernel/lineages";
import { thisServerReads } from "../upgrade-policy";
import type { LineageRow } from "../lineages/rights";
import type { HistoryReader } from "./history";

/**
 * Host-independent branch-to-branch merge (#1339). Reads only the
 * changesets since the merge base on each line and only the records they
 * touched; never a whole-model diff. The host lands the plan on the target
 * (one revision carrying the source's head) after a person approved it.
 */

/** A copy's line: its head and its history over its whole chain (the same revision names the same state on every line through it). */
export interface BranchLine {
  readonly head: () => Promise<ModelState>;
  readonly history: HistoryReader;
}

/** What a host gives the branch service to serve `branch_merge_into` (#1339). */
export interface BranchMergeIntoHost {
  /** The line of a branch, by id. */
  line(branchId: string): Promise<BranchLine>;
  /** What everyone on a branch can store, as its own landings are checked. Absent or undefined (not open here): what this server reads. */
  upgradePolicy?(branchId: string): Promise<UpgradePolicy | undefined>;
  /** Wait for any rebase already running on a branch, so its record and its line agree. */
  decided(branchId: string): Promise<void>;
  /** After landing, close only the previewed source, in its own queue. Null leaves the target merge intact. */
  closeSource?(source: BranchRef, revision: number, mayClose: (rows: readonly LineageRow[]) => boolean): Promise<BranchRef | null>;
  /** Land a plan on the target as one revision attributed to `actor`, recording the source and its head. */
  land(input: {
    readonly target: BranchRef;
    readonly source: BranchRef;
    readonly actor: Actor;
    readonly plan: BranchMergeIntoPlan;
    /** Partial landings leave the whole-branch merge base at its previous revision. */
    readonly sourceRevision?: number;
    readonly targetHead: number;
    readonly label: string;
    /** Ask this in the target's commit queue, just before the write. A reason means nothing is written. */
    readonly recheck: () => Promise<string | null>;
  }): Promise<{ readonly ok: true; readonly revision: number } | { readonly ok: false; readonly message: string }>;
}

/** A branch that merged into the target, or into Main before the target started: work of the source may have come through it. */
export interface CarryingBranch {
  /** Where its revisions start now. */
  readonly start: BranchStart;
  /** The newest source revision its line holds from where the two split. */
  readonly sharedRevision: number;
  readonly history: HistoryReader;
}

/** How many branches' histories one merge follows to find where the target's records came from. */
export const MAX_CARRYING_BRANCHES = 8;

export interface ComputeBranchMergeIntoInput {
  readonly source: BranchRef;
  readonly target: BranchRef;
  /** The two branches' common ancestor revision (from the copies' parent pins). */
  readonly ancestorRevision: number;
  readonly sourceLine: BranchLine;
  readonly targetLine: BranchLine;
  readonly resolutions?: readonly MergeIntoResolutionInput[];
  readonly includeIds?: readonly ElementId[];
  /** What the target's peers can store: a selection tries its landing under it. Absent: what this server reads. */
  readonly upgradePolicy?: UpgradePolicy | undefined;
  /** A branch named by a landing on the target's line, by model id. Null: it is gone or can't be read. Asked once for each, and only when a record needs it. Absent: a branch these two started from may have been renumbered since, so nothing on their lines is taken as proof. */
  readonly carrying?: (modelId: string) => Promise<CarryingBranch | null>;
}

export interface ComputedBranchMergeInto {
  readonly base: MergeIntoBase;
  readonly sourceHead: number;
  readonly targetHead: number;
  readonly plan: BranchMergeIntoPlan;
  /** Following where the target's records came from stopped at `MAX_CARRYING_BRANCHES`. */
  readonly cutShort: boolean;
}

function touched(changes: readonly Changeset[]): ElementId[] {
  const ids = new Set<ElementId>();
  for (const cs of changes) {
    for (const el of cs.elements) ids.add(el.id);
    for (const id of cs.removedIds ?? []) ids.add(id);
  }
  return [...ids];
}

async function readAt(model: ModelState, history: HistoryReader, revision: number, after: readonly Changeset[], ids: readonly ElementId[]): Promise<Record<string, BimElement | null>> {
  if (ids.length === 0) return {};
  try {
    return stateAt(model, revision, after, ids);
  } catch (err) {
    if (!(err instanceof ForkHistoryError)) throw err;
    return history.elementsAt(revision, ids);
  }
}

async function settingsOn(model: ModelState, history: HistoryReader, revision: number, after: readonly Changeset[]): Promise<ModelSettings> {
  try {
    return settingsAt(model, revision, after);
  } catch (err) {
    if (!(err instanceof ForkHistoryError) || !history.settingsAt) throw err;
    return history.settingsAt(revision);
  }
}

/** What the target already received from the source through other branches. Reads each branch's history once, and none when no record needs it. */
async function receivedByTarget(input: ComputeBranchMergeIntoInput, sides: Pick<Parameters<typeof receivedThrough>[0], "source" | "target">): Promise<{ readonly received: ReceivedThrough; readonly cutShort: boolean }> {
  if (!input.carrying) return { received: NOTHING_RECEIVED, cutShort: false };
  const lines = new Map<string, CarryingLine | null>();
  let followed = 0;
  let cutShort = false;
  for (;;) {
    const received = receivedThrough({ ...sides, lines });
    if (received.missing.length === 0) return { received, cutShort };
    for (const modelId of received.missing) {
      if (followed === MAX_CARRYING_BRANCHES) cutShort = true;
      const carrying = cutShort ? null : await input.carrying(modelId);
      if (!carrying) {
        lines.set(modelId, null);
        continue;
      }
      followed++;
      const { start, sharedRevision, history } = carrying;
      const head = await history.headRevision();
      lines.set(modelId, { start, head, sharedRevision, changes: await history.changesBetween(sharedRevision, head) });
    }
  }
}

/** Plans merging `source` into `target`: base, both sides' changes since it, and the field-level three-way merge. */
export async function computeBranchMergeInto(input: ComputeBranchMergeIntoInput): Promise<ComputedBranchMergeInto> {
  const [sourceModel, targetModel] = await Promise.all([input.sourceLine.head(), input.targetLine.head()]);
  const sourceHead = sourceModel.revision;
  const targetHead = targetModel.revision;
  const ancestor = Math.min(input.ancestorRevision, sourceHead, targetHead);
  const targetSince = await input.targetLine.history.changesBetween(ancestor, targetHead);
  const last = lastMergeInto(targetSince, input.source.modelId);
  const base = mergeIntoBase(ancestor, last, { head: sourceHead, fork: input.source });
  const sourceChanges = await input.sourceLine.history.changesBetween(base.sourceRevision, sourceHead);
  const targetChanges = targetSince.filter((cs) => cs.revision > base.targetFrom);
  const onSource = touched(sourceChanges);
  const onTarget = touched(targetChanges);
  const all = [...new Set<ElementId>([...onSource, ...onTarget])];
  const atBase = await readAt(sourceModel, input.sourceLine.history, base.sourceRevision, sourceChanges, all);
  const baseSettings = await settingsOn(sourceModel, input.sourceLine.history, base.sourceRevision, sourceChanges);
  const from = base.sourceRevision;
  const { received, cutShort } = await receivedByTarget(input, {
    source: { modelId: input.source.modelId, start: input.source, head: sourceHead, from, base: (id) => atBase[id] ?? null, changes: sourceChanges, now: (id) => sourceModel.elements[id] ?? null },
    target: { sharedRevision: ancestor, changes: targetSince, after: base.targetFrom, now: (id) => targetModel.elements[id] ?? null },
  });
  const { records } = received;
  const reviewReverts = last !== null && base.kind === "fork";
  // The model's own add-ons say what its catalog records are named by.
  const plan = withUpgradePolicy(input.upgradePolicy ?? thisServerReads, () => withModelStatePacks(targetModel, () => planBranchMergeInto({
    base: (id) => (records.has(id) ? records.get(id) : atBase[id]) ?? null,
    settled: received.settled,
    target: (id) => targetModel.elements[id] ?? null,
    source: (id) => sourceModel.elements[id] ?? null,
    changedOnSource: onSource,
    ...(input.includeIds !== undefined ? { includeIds: input.includeIds } : {}),
    changedOnTarget: onTarget,
    reviewReverts,
    ...(reviewReverts ? { targetSettingsTouched: new Set(targetChanges.flatMap(cs =>
      cs.settings ? changedSettingsKeys(baseSettings, cs.settings) : [],
    )) } : {}),
    connections: {
      source: connectionChangesSinceFork(netConnectionChanges(sourceChanges, from, sourceHead), received.connections),
      target: connectionChangesSinceFork(netConnectionChanges(targetChanges, base.targetFrom, targetHead), received.connections),
    },
    targetDocuments: elementsOfKind(targetModel.elements, "view", "viewport", "drawing_item"),
    ...(input.resolutions && input.resolutions.length > 0 ? { resolutions: input.resolutions } : {}),
    settings: { base: baseSettings, target: targetModel.settings, source: sourceModel.settings },
    // The landing runs on this head: its locks refuse what they hold, so the plan names them before anyone approves.
    targetModel,
    // Conflict words name both branches, never Main (a branch-to-branch merge never touches Main).
    sides: { receiving: `"${input.target.name}"`, incoming: `"${input.source.name}"` },
  })));
  return { base, sourceHead, targetHead, plan, cutShort };
}
