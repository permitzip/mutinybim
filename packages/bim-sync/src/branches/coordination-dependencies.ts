// SPDX-License-Identifier: Apache-2.0
import {
  acceptedFromLines,
  captureWatch,
  differencesOn,
  eventTouches,
  fieldMetaForElement,
  findCoordinationDependency,
  lookupBagValue,
  mergedValues,
  MAIN_LINE_ID,
  recoveredValues,
  reviewDependency,
  reviewedValuesMoved,
  sameField,
  stillQuiet,
  watchedTypeIds,
  watchOf,
  type CoordinationActor,
  type CoordinationDependency,
  type CoordinationState,
  type LineReading,
  type ModelState,
  type ReviewAction,
  type SourceValues,
  type UpsertDependencyInput,
  type Watch,
  type WatchedModel,
  type WatchedValues,
} from "@permitzip/bim-kernel";
import { linesAbove, lineNow, type BoardLine, type LineReader } from "./coordination-lines";
import type { BranchClientMessage } from "./protocol";
import { BranchRefusal } from "./registry";

export type DependencyInput = Extract<BranchClientMessage, { type: "coordination_dependency_set" }>["items"][number];

export interface DependencySaveContext {
  /** The branch recording the dependency, and its name. */
  readonly line: string;
  readonly lineName: string;
  readonly actor: CoordinationActor;
  readonly canManage: boolean;
  readonly state: CoordinationState;
  readonly head: ModelState | null;
  readonly lines: ReadonlyMap<string, BoardLine>;
  readonly readable: ReadonlyMap<string, string>;
  readonly revisions: ReadonlyMap<string, number> | null;
  readonly reader: LineReader;
}

export interface PlannedDependencySave {
  readonly input: UpsertDependencyInput;
  /** The dependency this was worked out from. The save is worked out again if it changed meanwhile. */
  readonly basedOn?: CoordinationDependency;
  readonly notes: readonly string[];
  /** Ids of the other branches the notes name. */
  readonly namedLines: readonly string[];
}

/** A readable branch by id, name or "main". Null when there is none, which reads the same as one the caller can't open. */
export function readableLine(ref: string, readable: ReadonlyMap<string, string>): string | null {
  const wanted = ref.trim();
  if (readable.has(wanted)) return wanted;
  const lower = wanted.toLowerCase();
  if (lower === "main" && readable.has(MAIN_LINE_ID)) return MAIN_LINE_ID;
  for (const [id, name] of readable) if (name.trim().toLowerCase() === lower) return id;
  return null;
}

/** Fields that hold a whole element. Watching one is watching everything, so each value is compared and shown by itself. */
const WHOLE_ELEMENT = new Set(["definition", "values", "typeValues"]);

const notWhatWasReviewed = "What this dependency watches isn't what you reviewed: a review can't change it, and someone else may have. Read it again, then review it. To watch something else or another branch, save that first without reviewFromLine.";
const reload = "Refresh to inspect the latest values before marking reviewed.";

/** Works out what one saved dependency should hold: its accepted values, where they came from and what has been reviewed. */
export async function planDependencySave(item: DependencyInput, ctx: DependencySaveContext): Promise<PlannedDependencySave> {
  const named = new Set<string>();
  try {
    return await planSave(item, ctx, named);
  } catch (err: unknown) {
    // A refusal says which branches its words may name.
    named.delete(ctx.line);
    throw err instanceof BranchRefusal && named.size > 0 ? new BranchRefusal(err.message, [...named]) : err;
  }
}

async function planSave(item: DependencyInput, ctx: DependencySaveContext, namedLines: Set<string>): Promise<PlannedDependencySave> {
  const { line, lines, readable, reader, state } = ctx;
  if (item.kind === "question" && !item.questionId) throw new BranchRefusal('A "question" dependency requires questionId.');
  if (item.kind === "decision" && !item.decisionId) throw new BranchRefusal('A "decision" dependency requires decisionId.');
  if (item.kind === "element" && !item.elementIds?.length) throw new BranchRefusal('An "element" dependency requires elementIds: what should it watch?');
  if ((item.kind === "question" || item.kind === "decision") && item.elementIds?.length) {
    throw new BranchRefusal(`A "${item.kind}" dependency waits for the ${item.kind === "question" ? "answer" : "decision"} only. Leave elementIds out, and record what you use of the elements as its own "element" dependency.`);
  }
  const nameOf = (id: string) => {
    namedLines.add(id);
    return readable.get(id) ?? (id === MAIN_LINE_ID ? "Main" : "that branch");
  };
  const seqNow = Math.max(0, state.nextSeq - 1);
  const seenSeq = Math.min(item.expectedEventSeq ?? seqNow, seqNow);
  const notes: string[] = [];
  const noteNames: string[] = [];

  const lineFor = (ref: string, what: string): string => {
    const found = readableLine(ref, readable);
    if (!found) throw new BranchRefusal(`${what} branch "${ref}" was not found or is not readable from your access.`);
    return found;
  };
  let target = item.targetLine === undefined || item.targetLine.trim().toLowerCase() === "any" ? undefined : lineFor(item.targetLine, "Target");
  if (target === line) target = undefined;

  const { reviewFromLine, keepBaseline, expectedAssumption, expectedBaseline, expectedPresence, expectedSourceRevision, expectedEventSeq, baseline: given, baselineRevision, targetLine: _target, ...asked } = item;
  const whole = asked.fields?.find((field) => WHOLE_ELEMENT.has(field));
  // A part type prints its values under `definition`, so a name copied from there means the same value.
  const rest = { ...asked, ...(asked.fields ? { fields: whole === undefined ? asked.fields.map((field) => field.replace(/^definition\./, "")) : undefined } : {}) };
  const input = { ...rest, origin: item.origin ?? (item.id ? state.dependencies.find((dep) => dep.id === item.id)?.origin : undefined) ?? "declared", ...(target ? { targetLine: target } : {}) } satisfies UpsertDependencyInput;
  const existing = findCoordinationDependency(state.dependencies, line, ctx.actor, input, ctx.canManage);
  const based = existing ? { basedOn: existing } : {};
  const watch = watchOf(input);
  const preserve = existing ? { preserveBaselineSeq: true } : {};

  if (existing && item.id === undefined && existing.assumption !== item.assumption.trim()) notes.push(`Note: this replaces "${existing.assumption}", recorded for the same thing. To keep both, give each its own id.`);

  // Someone may have changed this since its reader looked. Their change stays, and the reader looks again.
  /** The reader was shown this dependency and is answering what they saw. */
  const shown = expectedAssumption !== undefined;
  const reviewing = shown || (existing !== undefined && (reviewFromLine !== undefined || expectedBaseline !== undefined || expectedPresence !== undefined));
  if (reviewing && !existing) throw new BranchRefusal("This dependency was removed since you read it, so there is nothing to review. Read the board again.");
  if (reviewing && existing) {
    if (expectedAssumption !== undefined && expectedAssumption.trim() !== existing.assumption) throw new BranchRefusal(`Someone reworded this dependency since you read it: "${existing.assumption}". Read it again, then review it.`);
    const targetGone = existing.targetLine !== undefined && existing.targetLine !== "any" && lineNow(lines, existing.targetLine) === undefined;
    const watched = watchOf(existing);
    // A review written by hand may leave out the branch it watches: a review can't change it.
    if (!targetGone && item.targetLine === undefined && expectedAssumption === undefined) target = existing.targetLine;
    if (existing.kind !== item.kind || existing.decisionId !== item.decisionId || (watched === null) !== (watch === null) || (!targetGone && existing.targetLine !== target)) throw new BranchRefusal(notWhatWasReviewed);
  }

  if (!watch) {
    if (keepBaseline || reviewFromLine !== undefined) throw new BranchRefusal("Only a dependency on an element or a question is reviewed against another branch.");
    const decision = state.decisions.find((d) => d.id === item.decisionId);
    if (item.kind === "decision" && (!decision || !readable.has(decision.line) || (decision.questionLine !== undefined && !readable.has(decision.questionLine)))) throw new BranchRefusal(`Decision "${item.decisionId}" was not found or is not readable from your access.`);
    // Saving it again is how its reader says they have read the decision, up to what they were shown. New words alone show nobody anything.
    const read = existing && decision && (shown || expectedEventSeq !== undefined);
    return { input: { ...input, ...preserve, ...(read ? { reviewedEventSeqs: { [decision.line]: seenSeq } } : {}) }, ...based, notes, namedLines: [] };
  }

  const head: WatchedModel = ctx.head ?? { elements: {}, settings: {} as ModelState["settings"] };
  let own = captureWatch(head, watch);
  const labelOf = (id: string, field: string) => fieldMetaForElement(head, id, field)?.label;
  if (whole !== undefined && !existing) notes.push(`Note: this watches every value, because "${whole}" holds them all. To hear only about what your work uses, name those values in fields.`);
  if (target === MAIN_LINE_ID && !existing) notes.push("Note: this watches Main only, so it stays quiet about open branches until they merge. Leave targetLine out to hear when any branch changes it.");
  if (given) own = withGiven(own, given, watch);

  const from = reviewFromLine === undefined ? undefined : lineFor(reviewFromLine, "Review source");
  if (keepBaseline && !existing) throw new BranchRefusal("keepBaseline: true can only acknowledge an existing dependency by id; omit keepBaseline when recording a new dependency.");
  /** This branch, for values accepted from a branch that has since merged here: the branch has to agree with them now. */
  const here: SourceValues | undefined = existing && from === line ? { line, answersFor: new Set([line, ...[...acceptedFromLines(existing)].filter((id) => lineNow(lines, id) === line)]), live: own, start: own, direct: false } : undefined;
  const hereDiffers = existing !== undefined && here !== undefined && differencesOn(existing, watch, here).length > 0;
  if (keepBaseline && (from === undefined || (from === line && !hereDiffers))) throw new BranchRefusal("keepBaseline: true requires reviewFromLine naming another readable branch whose change you are acknowledging.");
  if (reviewing && existing && !sameWatch(existing, watch, head)) throw new BranchRefusal(notWhatWasReviewed);

  const closed = new Set([...(existing ? acceptedFromLines(existing) : []), ...(existing?.targetLine ? [existing.targetLine] : [])].filter((id) => id !== "any" && id !== line && lineNow(lines, id) === undefined));
  if (target && lineNow(lines, target) === undefined) {
    if (!existing) throw new BranchRefusal(`"${nameOf(target)}" was closed without merging, so nothing can depend on it. Name an open branch, or leave targetLine out.`);
    if (from !== undefined || expectedEventSeq !== undefined || expectedBaseline || expectedPresence) {
      notes.push(`Note: "${nameOf(target)}" was closed without merging, so this now watches every open branch.`);
      noteNames.push(target);
      target = undefined;
    }
  }
  const newTarget = target !== undefined && existing?.targetLine !== target ? target : undefined;

  // The branch whose values are being reviewed or first recorded, and the one that answers for it now.
  const named = from ?? newTarget;
  const answering = named === undefined ? undefined : named === line ? line : lineNow(lines, named);
  if (named !== undefined && answering === undefined) {
    throw new BranchRefusal(`"${nameOf(named)}" was closed without merging, so its values can't be accepted. Save this dependency again from your own branch's values.`);
  }
  const mergedHere = named !== undefined && named !== line && answering === line;

  const moved = (live: WatchedValues, where: string, ignore?: (id: string, field: string) => boolean, only: Watch = watch) => {
    const change = reviewedValuesMoved({
      watch: only,
      live,
      ...(expectedBaseline ? { expected: expectedBaseline } : {}),
      ...(expectedPresence ? { expectedPresence } : {}),
      labelOf,
      ...(ignore ? { ignore } : {}),
      unitsShown: shown,
    });
    if (!change) return;
    if (change.field === null) throw new BranchRefusal(`Watched element "${change.elementId}" ${change.present ? "appeared" : "was removed"} on ${where} while you were reviewing. ${reload}`);
    throw new BranchRefusal(`Watched value "${change.field}" on ${where} changed while you were reviewing. ${reload}`);
  };

  let action: ReviewAction | undefined;
  let reviewed: LineReading | undefined;
  if (mergedHere && named !== undefined) {
    const reading = await reader.read(named, watch.ids);
    if (!reading) throw new BranchRefusal(`Could not read ${nameOf(named)} to capture the reviewed baseline. Try again in a moment.`);
    const live = captureWatch(reading.live, watch);
    moved(live, nameOf(named));
    const start = reading.started ? captureWatch(reading.started, watch) : live;
    const merged = keepBaseline ? live : mergedValues(live, start, own);
    action = { how: keepBaseline ? "keep" : "adopt", source: { line: named, answersFor: new Set([named]), live: merged, start, direct: false }, at: { revision: reading.revision, start: reading.start }, shown };
  } else if (here && hereDiffers) {
    moved(own, ctx.lineName);
    action = { how: keepBaseline ? "keep" : "adopt", source: here, at: { revision: 0, start: 0 }, shown };
  } else if (answering === line && closed.size > 0 && existing) {
    takeBack(existing);
  } else if (answering === line) {
    moved(own, ctx.lineName);
    // Sent again after it was saved, a review has nothing left to take: starting over from this branch would drop what was kept from others.
    if (!shown) action = { how: "adopt", source: { line, answersFor: new Set([line]), live: own, start: own, direct: false }, at: { revision: 0, start: 0 } };
  } else if (answering !== undefined) {
    const reading = await reader.read(answering, watch.ids);
    if (!reading) throw new BranchRefusal(`Could not read ${nameOf(answering)} to capture the reviewed baseline. Try again in a moment.`);
    reviewed = reading;
    const live = captureWatch(reading.live, watch);
    moved(live, nameOf(answering));
    if (!expectedBaseline && expectedSourceRevision !== undefined && reading.revision !== expectedSourceRevision) {
      throw new BranchRefusal(`${nameOf(answering)} changed from Rev ${expectedSourceRevision} to Rev ${reading.revision} while you were reviewing. ${reload}`);
    }
    if (expectedEventSeq !== undefined) refuseUnseenChange(answering, expectedEventSeq);
    const start = existing?.startValues?.[answering] ?? (reading.started ? captureWatch(reading.started, watch) : undefined);
    const source: SourceValues = {
      line: answering,
      answersFor: new Set([answering, ...(existing ? acceptedFromLines(existing) : [])].filter((id) => lineNow(lines, id) === answering)),
      live,
      ...(start ? { start } : {}),
      direct: target !== undefined,
    };
    action = { how: keepBaseline ? "keep" : "adopt", source, at: { revision: reading.revision, start: reading.start }, shown };
  } else if (closed.size > 0 && existing && (expectedEventSeq !== undefined || expectedBaseline || expectedPresence)) {
    takeBack(existing);
  }

  /** Values from a branch that closed without merging come back from this branch. The rest stay as accepted. */
  function takeBack(existing: CoordinationDependency): void {
    if (!watch) return;
    const recovering = recoveredValues(existing, watch, own, closed);
    moved(own, ctx.lineName, (id, field) => recovering[id] === undefined || (recovering[id] !== null && !lookupBagValue(recovering[id], field, (name) => labelOf(id, name)).found));
    action = { how: "recover", closed };
  }

  /** A caller who saw the feed but not the values is told when the source changed after that. */
  function refuseUnseenChange(source: string, since: number): void {
    if (!watch) return;
    const unshown: Watch = { ...watch, ids: watch.ids.filter((id) => expectedBaseline?.[id] === undefined && expectedPresence?.[id] === undefined) };
    if (unshown.ids.length === 0) return;
    const newer = state.events.find((ev) => ev.seq > since && lineNow(lines, ev.sourceLine) === source && eventTouches(ev, unshown, input.kind === "element" ? watchedTypeIds(head.elements, unshown.ids) : [], labelOf));
    if (newer) throw new BranchRefusal(`A newer cross-branch change (#${newer.seq} on ${nameOf(source)}) landed while you were reviewing. ${reload}`);
  }

  // Values fixed when first watched: what each branch above showed, and anything this branch doesn't have itself.
  const grew = !existing || widened(existing, watch, head) || linesAbove(lines, line).some((above) => existing.startValues?.[above.line] === undefined);
  const starts: Record<string, WatchedValues> = {};
  if (grew) {
    try {
      for (const [above, model] of await reader.startsAbove(line, watch.ids)) starts[above] = captureWatch(model, watch);
    } catch (err: unknown) {
      console.error("[bim-sync] reading where a branch started failed", { lineId: line, err });
      throw new BranchRefusal("Could not read the branches above this one, so the dependency wasn't saved. Try again in a moment.");
    }
  }
  const known = new Set(existing ? watchOf(existing)?.ids : []);
  const missing = target || from ? [] : watch.ids.filter((id) => own[id] === null && !known.has(id));
  const elsewhere = missing.length > 0 ? await reader.find(line, missing, ctx.revisions) : new Map<string, { readonly line: string; readonly reading: LineReading }>();
  const found = new Map([...elsewhere].map(([id, at]) => [id, { line: at.line, values: captureWatch(at.reading.live, { ...watch, ids: [id] })[id] ?? null }]));

  // Watching everything after naming some: a value this branch lacks is named by the branch it was accepted from.
  const elsewhereNamed: Record<string, Record<string, unknown>> = {};
  if (existing && watchOf(existing)?.fields && !watch.fields) {
    for (const from of new Set([...acceptedFromLines(existing)].map((id) => lineNow(lines, id)))) {
      const reading = from === undefined || from === line ? null : await reader.read(from, watch.ids);
      if (reading) for (const [id, bag] of Object.entries(captureWatch(reading.live, watch))) if (bag) elsewhereNamed[id] = { ...elsewhereNamed[id], ...bag };
    }
  }

  const worked = reviewDependency({
    line,
    watch,
    ...(existing ? { existing } : {}),
    own,
    ownModel: head,
    found,
    named: elsewhereNamed,
    startValues: { ...existing?.startValues, ...starts },
    closedLines: new Set([...lines.values()].filter((each) => each.state !== "open" && lineNow(lines, each.id) !== line).map((each) => each.id)),
    ...(action ? { action } : {}),
  });

  // What a branch merged here brought is this branch's own now.
  const planned = mergedHere && worked.baselineFieldLines
    ? { ...worked, baselineFieldLines: Object.fromEntries(Object.entries(worked.baselineFieldLines).map(([id, owners]) => [id, Object.fromEntries(Object.entries(owners).map(([field, owner]) => [field, owner === named ? line : owner]))])) }
    : worked;
  let review = planned;
  if (existing && action?.how === "adopt" && !target) {
    const others = await reader.readFor(line, { ...state, dependencies: [existing] }, () => true, ctx.revisions);
    const after: CoordinationDependency = { ...existing, ...planned, elementIds: watch.ids, ...(watch.fields ? { fields: watch.fields } : {}) };
    const quiet = stillQuiet(existing, after, watch, [...others].flatMap(([id, reading]) => {
      if (!reading || id === (mergedHere ? named : answering)) return [];
      const start = after.startValues?.[id] ?? (reading.started ? captureWatch(reading.started, watch) : undefined);
      const answersFor = new Set([id, ...[...acceptedFromLines(existing)].filter((each) => lineNow(lines, each) === id)]);
      return [{ source: { line: id, answersFor, live: captureWatch(reading.live, watch), ...(start ? { start } : {}), direct: false }, at: { revision: reading.revision, start: reading.start } }];
    }));
    review = { ...planned, ...(quiet && Object.keys(quiet).length > 0 ? { reviewedLines: quiet } : {}) };
  }

  const absent = watch.ids.filter((id) => review.baselinePresence?.[id] === false && review.reviewedAbsentIds?.includes(id) !== true);
  if (absent.length > 0) notes.push(`Note: ${absent.slice(0, 3).map((id) => `"${id}"`).join(", ")} ${absent.length === 1 ? "isn't" : "aren't"} on any open branch you can read, so this stays unverified until ${absent.length === 1 ? "it is" : "they are"} added.`);
  const unset = watch.fields && item.kind !== "question" ? watch.fields.filter((field) => watch.ids.every((id) => review.baseline?.[id] !== undefined && (review.baseline[id][field] ?? null) === null)) : [];
  if (!existing && unset.length > 0) notes.push(`Note: ${unset.map((field) => `"${field}"`).join(", ")} ${unset.length === 1 ? "has" : "have"} no value yet, so this tells you when one is set. Check the spelling if you expected one.`);

  const model = reviewed?.live ?? [...elsewhere.values()][0]?.reading.live ?? head;
  const types = item.elementIds ? [...new Set([...watchedTypeIds(head.elements, item.elementIds), ...watchedTypeIds(model.elements, item.elementIds)])] : [];
  const owners = new Set(Object.values(review.baselineFieldLines ?? {}).flatMap((each) => Object.values(each)));
  // Reviewing a branch that changed nothing here takes nothing from it, so it isn't named as the source.
  const cameFrom = [answering, [...elsewhere.values()][0]?.line, line].find((id) => id !== undefined && owners.has(id) && (id !== line || !existing || action !== undefined));
  // Reviewing one branch reads its handoffs and those of branches merged into it, never another branch's.
  const read = named === undefined || named === line ? [] : mergedHere ? [named] : [...lines.keys()].filter((id) => lineNow(lines, id) === answering);
  const acknowledged = Object.fromEntries(existing || from ? read.map((id) => [id, Math.max(seenSeq, existing?.reviewedEventSeqs?.[id] ?? 0)]) : []);
  return {
    input: {
      ...input,
      ...(target ? { targetLine: target } : { targetLine: undefined }),
      ...(types.length > 0 ? { derivedElementIds: types } : {}),
      review,
      ...(Object.keys(acknowledged).length > 0 ? { reviewedEventSeqs: acknowledged } : {}),
      ...(cameFrom ? { baselineLine: cameFrom, baselineRevision: baselineRevision ?? (cameFrom === line ? Number(ctx.head?.revision ?? 0) : (reviewed ?? elsewhere.values().next().value?.reading)?.revision) } : {}),
      ...(action ? {} : preserve),
    },
    ...based,
    notes,
    namedLines: noteNames.filter((id) => id !== line),
  };
}

/** The caller's own words for the values it relies on, over what the branch shows for the rest. */
function withGiven(own: WatchedValues, given: Readonly<Record<string, Readonly<Record<string, unknown>>>>, watch: Watch): WatchedValues {
  return Object.fromEntries(watch.ids.map((id) => [id, given[id] ? { ...own[id], ...given[id] } : (own[id] ?? null)]));
}

function sameWatch(existing: CoordinationDependency, watch: Watch, head: WatchedModel): boolean {
  const before = watchOf(existing);
  if (!before || widened(existing, watch, head) || before.ids.some((id) => !watch.ids.includes(id))) return false;
  if (!watch.fields || !before.fields) return watch.fields === before.fields;
  return before.fields.every((had) => watch.ids.some((id) => watch.fields?.some((field) => sameField(had, field, (name) => fieldMetaForElement(head, id, name)?.label))));
}

/** Whether `watch` covers anything the dependency didn't, under any of a field's names. */
function widened(existing: CoordinationDependency, watch: Watch, head: WatchedModel): boolean {
  const before = watchOf(existing);
  if (!before || watch.ids.some((id) => !before.ids.includes(id))) return true;
  if (!before.fields) return false;
  if (!watch.fields) return true;
  return watch.ids.some((id) => watch.fields?.some((field) => !before.fields?.some((had) => sameField(had, field, (name) => fieldMetaForElement(head, id, name)?.label))));
}
