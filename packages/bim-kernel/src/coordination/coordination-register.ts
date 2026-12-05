import { canonicalize as canonicalJson, sha256HexOf } from "../authorship/canonical";
import { findingRefId, findingSubjects, findingWords, type FindingRef } from "../findings/ref";
import type { ElementId, ModelState } from "../types";
import type { DrawingFeatureRef, DrawingReviewFrame, DrawingReviewPoint, DrawingRevisionPin } from "./drawing-diff";

export interface CoordinationElementRef {
  readonly modelId: string;
  readonly lineageId: string;
  readonly elementId: ElementId;
}

export type CoordinationInput =
  | ({ readonly kind: "element"; readonly modelRevision: number; readonly elementVersion: number } & CoordinationElementRef)
  | { readonly kind: "drawing"; readonly pin: DrawingRevisionPin; readonly feature?: DrawingFeatureRef };

export interface CoordinationLocation extends DrawingReviewFrame {
  readonly atMm: DrawingReviewPoint;
}

export interface CoordinationOpening {
  readonly mark: string;
  readonly host: CoordinationElementRef;
  readonly profile: { readonly kind: "rectangle"; readonly widthMm: number; readonly heightMm: number } | { readonly kind: "circle"; readonly diameterMm: number };
}

interface CoordinationItemFields {
  readonly id: string;
  readonly title: string;
  readonly location: CoordinationLocation;
  readonly ownerId: string;
  readonly discipline: string;
  readonly inputs: readonly CoordinationInput[];
  readonly origin?: { readonly reviewId: string; readonly changeId: string };
}

export type CoordinationItemDraft = CoordinationItemFields & (
  | { readonly kind: "finding" }
  | { readonly kind: "opening"; readonly opening: CoordinationOpening }
);

export interface CoordinationAction {
  readonly expectedBasisId: string;
  readonly expectedVersion: number;
  readonly decidedBy: string;
  readonly decidedAt: string;
  readonly note: string;
}

export interface CoordinationDecision extends CoordinationAction {
  readonly kind: "accepted" | "rejected" | "reopened";
  /** Preserve the whole reviewed basis, even after a later reopening changes the geometry or inputs. */
  readonly basis: CoordinationItemDraft;
}

export interface CoordinationRegisterItem {
  readonly basis: CoordinationItemDraft;
  readonly basisId: string;
  readonly version: number;
  readonly decisions: readonly CoordinationDecision[];
}

export interface CoordinationInputProblem {
  readonly input: CoordinationInput;
  readonly reason: "missing" | "changed" | "ambiguous";
  readonly observedVersions: readonly string[];
}

export interface CoordinationStanding {
  readonly status: "open" | "accepted" | "rejected" | "stale";
  readonly problems: readonly CoordinationInputProblem[];
  readonly latest?: CoordinationDecision;
}

export interface CoordinationOpeningRow {
  readonly id: string;
  readonly mark: string;
  readonly location: CoordinationLocation;
  readonly ownerId: string;
  readonly discipline: string;
  readonly host: CoordinationElementRef;
  readonly profile: CoordinationOpening["profile"];
  readonly basisId: string;
  readonly acceptedBy: string;
  readonly acceptedAt: string;
  readonly inputs: readonly CoordinationInput[];
}

const cmp = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const required = (...words: string[]) => words.every((word) => word.trim());
const nativeKey = (ref: CoordinationElementRef) => [ref.modelId, ref.lineageId, ref.elementId];
const snapshot = <T>(value: T): T => JSON.parse(canonicalJson(value)) as T;

function inputKey(ref: CoordinationInput): string {
  if (ref.kind === "element") return canonicalJson([ref.kind, ...nativeKey(ref)]);
  const { pin, feature } = ref;
  // An anonymous parser ordinal isn't the same feature in a replacement receipt.
  const featureKey = feature ? (feature.handle ? ["handle", feature.handle.toUpperCase()] : ["record", feature.receiptId, feature.featureId]) : null;
  return canonicalJson([ref.kind, pin.frame.modelId, pin.frame.levelId, pin.source.key, pin.source.format ?? null, featureKey]);
}

function inputVersion(ref: CoordinationInput): string {
  // A different model head alone is not a change to this input. The reviewed revision is still kept in the decision.
  return ref.kind === "element" ? String(ref.elementVersion) : canonicalJson([ref.pin, ref.feature?.featureId ?? null]);
}

/** Use the native record version rather than treating an unrelated model edit as a change to this input. */
export function coordinationElementInput(model: Pick<ModelState, "modelId" | "revision" | "elements">, lineageId: string, elementId: ElementId): (CoordinationInput & { readonly kind: "element" }) | null {
  const record = model.elements[elementId];
  if (!record || ("deleted" in record && record.deleted)) return null;
  return { kind: "element", modelId: model.modelId, lineageId, modelRevision: model.revision, elementId, elementVersion: record.version };
}

function validateInput(ref: CoordinationInput): void {
  if (ref.kind === "element") {
    if (!required(...nativeKey(ref)) || ![ref.modelRevision, ref.elementVersion].every((v) => Number.isSafeInteger(v) && v >= 0)) throw new Error("Pin the model copy, revision and element version for every coordination input.");
  } else {
    const { pin, feature } = ref;
    if (!required(pin.source.key, pin.source.revision, pin.source.digest, pin.receiptId, pin.coordinateSetupId, pin.frame.modelId, pin.frame.levelId)
      || (feature && (!required(feature.featureId, feature.receiptId, feature.localKey) || feature.receiptId !== pin.receiptId))) throw new Error("Pin each drawing input to its exact receipt and accepted coordinates.");
  }
}

function basisIdOf(basis: CoordinationItemDraft): string {
  return `sha256:${sha256HexOf(canonicalJson(["coordination-item-v1", basis]))}`;
}

function prepareBasis(draft: CoordinationItemDraft): CoordinationItemDraft {
  const { location, inputs } = draft;
  if (!required(draft.id, draft.title, draft.discipline, draft.ownerId, location.modelId, location.levelId) || ![location.atMm.x, location.atMm.y, location.atMm.z].every(Number.isFinite)) throw new Error("Give the coordination item a title, owner, discipline and finite model location.");
  if (draft.origin && !required(draft.origin.reviewId, draft.origin.changeId)) throw new Error("Name the drawing review and change that produced this item.");
  if (!inputs.length) throw new Error("Pin at least one drawing or model input to the coordination item.");
  const keys = new Set<string>();
  inputs.forEach((input) => {
    validateInput(input);
    const key = inputKey(input);
    if (keys.has(key)) throw new Error("Pin each coordination input once.");
    keys.add(key);
  });
  if (draft.kind === "opening") {
    const { mark, host, profile } = draft.opening;
    const measured = profile.kind === "rectangle" ? [profile.widthMm, profile.heightMm] : [profile.diameterMm];
    if (!required(mark, ...nativeKey(host)) || !measured.every((mm) => Number.isFinite(mm) && mm > 0) || host.modelId !== location.modelId
      || !inputs.some((input) => input.kind === "element" && canonicalJson(nativeKey(input)) === canonicalJson(nativeKey(host)))) throw new Error("Give the opening a mark, positive dimensions and a pinned host in its model.");
  }
  return snapshot({ ...draft, inputs: [...inputs].sort((a, b) => cmp(inputKey(a), inputKey(b))) });
}

export function trackCoordinationItem(draft: CoordinationItemDraft): CoordinationRegisterItem {
  const basis = prepareBasis(draft);
  return { basis, basisId: basisIdOf(basis), version: 0, decisions: [] };
}

function evidenceIndex(current: readonly CoordinationInput[]): ReadonlyMap<string, readonly CoordinationInput[]> {
  const index = new Map<string, CoordinationInput[]>();
  for (const ref of current) {
    validateInput(ref);
    const key = inputKey(ref);
    const rows = index.get(key);
    if (rows) rows.push(ref);
    else index.set(key, [ref]);
  }
  return index;
}

function standingOf(item: CoordinationRegisterItem, current: ReadonlyMap<string, readonly CoordinationInput[]>): CoordinationStanding {
  const problems: CoordinationInputProblem[] = [];
  for (const input of item.basis.inputs) {
    const matches = current.get(inputKey(input)) ?? [];
    const observedVersions = matches.map(inputVersion).sort(cmp);
    if (matches.length === 0) problems.push({ input, reason: "missing", observedVersions });
    else if (matches.length !== 1) problems.push({ input, reason: "ambiguous", observedVersions });
    else if (inputVersion(input) !== observedVersions[0]) problems.push({ input, reason: "changed", observedVersions });
  }
  const latest = item.decisions.at(-1);
  const basisMatches = item.basisId === basisIdOf(item.basis) && (!latest || (latest.expectedVersion === item.version - 1 && basisIdOf(latest.basis) === item.basisId && (latest.expectedBasisId === item.basisId || latest.kind === "reopened")));
  const status = !basisMatches || problems.length ? "stale" : !latest || latest.kind === "reopened" ? "open" : latest.kind;
  return { status, problems, ...(latest ? { latest } : {}) };
}

export function coordinationStanding(item: CoordinationRegisterItem, current: readonly CoordinationInput[]): CoordinationStanding {
  return standingOf(item, evidenceIndex(current));
}

/** Project register and schedule consequences without applying the proposed inputs. */
export function previewCoordinationRegisterImpact(
  items: readonly CoordinationRegisterItem[], current: readonly CoordinationInput[], proposed: readonly CoordinationInput[],
) {
  const before = evidenceIndex(current), after = evidenceIndex(proposed);
  const affected = items.flatMap((item) => {
    const previous = standingOf(item, before), next = standingOf(item, after);
    if (previous.status === next.status && canonicalJson(previous.problems) === canonicalJson(next.problems)) return [];
    return [{
      id: item.basis.id, title: item.basis.title, ownerId: item.basis.ownerId, discipline: item.basis.discipline,
      openingMark: item.basis.kind === "opening" ? item.basis.opening.mark : null,
      current: previous.status, afterReplacement: next.status, inputsToReview: next.problems,
    }];
  });
  return {
    affected,
    scheduleWouldExclude: affected.filter((row) => row.openingMark !== null && row.current === "accepted" && row.afterReplacement !== "accepted"),
  };
}

function checkAction(item: CoordinationRegisterItem, action: CoordinationAction): void {
  if (!required(action.decidedBy, action.decidedAt, action.note)) throw new Error("Record a person, time and reason for the coordination decision.");
  if (action.expectedVersion !== item.version || action.expectedBasisId !== item.basisId || item.basisId !== basisIdOf(item.basis)) throw new Error("That coordination item changed. Review it again before recording a decision.");
}

export function decideCoordinationItem(item: CoordinationRegisterItem, action: CoordinationAction & { readonly kind: "accepted" | "rejected" }, current: readonly CoordinationInput[]): CoordinationRegisterItem {
  checkAction(item, action);
  const standing = coordinationStanding(item, current);
  if (standing.status === "stale") throw new Error("A pinned coordination input has changed or is no longer available. Reopen the item with current evidence before deciding.");
  if (standing.status !== "open") throw new Error("This coordination item already has a decision. Reopen it before making another.");
  return { ...item, version: item.version + 1, decisions: [...item.decisions, { ...action, basis: snapshot(item.basis) }] };
}

export function reopenCoordinationItem(item: CoordinationRegisterItem, next: CoordinationItemDraft, action: CoordinationAction, current: readonly CoordinationInput[]): CoordinationRegisterItem {
  checkAction(item, action);
  if (next.id !== item.basis.id || next.kind !== item.basis.kind) throw new Error("Reopening keeps the same coordination item and kind.");
  const basis = prepareBasis(next);
  const reopened: CoordinationRegisterItem = { basis, basisId: basisIdOf(basis), version: item.version + 1, decisions: [...item.decisions, { ...action, kind: "reopened", basis: snapshot(basis) }] };
  if (coordinationStanding(reopened, current).status !== "open") throw new Error("Reopen the item using current, unambiguous coordination evidence.");
  return reopened;
}

/** Use the existing findings read shape for work that still needs a decision. */
export function coordinationFindings(items: readonly CoordinationRegisterItem[], current: readonly CoordinationInput[], at: { readonly lineageId: string; readonly revision: number }): FindingRef[] {
  const known = evidenceIndex(current);
  return [...items].sort((a, b) => cmp(a.basis.id, b.basis.id)).flatMap((item) => {
    const { status, problems } = standingOf(item, known);
    if (status !== "open" && status !== "stale") return [];
    const version = sha256HexOf(canonicalJson([item.basisId, item.version, status, problems.map(({ input, reason, observedVersions }) => [inputKey(input), reason, observedVersions])]));
    const source = { kind: "coordination.drawing", id: item.basis.origin?.changeId ?? item.basis.id, version };
    const subjects = findingSubjects(item.basis.inputs.flatMap((ref) => ref.kind === "element" ? [ref.elementId] : []));
    const words = status === "stale" ? `${item.basis.title} needs review because its pinned inputs changed.` : `${item.basis.title} needs a coordination decision.`;
    return [{ ...at, id: findingRefId(source.kind, item.basis.id), source, severity: "warning", subjects, words: findingWords(words) }];
  });
}

/** The common schedule never reads pending, rejected, or stale opening proposals as accepted work. */
export function acceptedCoordinationOpenings(items: readonly CoordinationRegisterItem[], current: readonly CoordinationInput[]): CoordinationOpeningRow[] {
  const known = evidenceIndex(current);
  return items.flatMap((item): CoordinationOpeningRow[] => {
    if (item.basis.kind !== "opening") return [];
    const standing = standingOf(item, known);
    if (standing.status !== "accepted" || !standing.latest) return [];
    const { id, opening, location, ownerId, discipline, inputs } = item.basis;
    return [snapshot({ id, ...opening, location, ownerId, discipline, inputs, basisId: item.basisId, acceptedBy: standing.latest.decidedBy, acceptedAt: standing.latest.decidedAt })];
  }).sort((a, b) => cmp(a.mark, b.mark) || cmp(a.id, b.id));
}
