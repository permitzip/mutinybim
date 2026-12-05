// SPDX-License-Identifier: Apache-2.0
import { convert, isUnitCode } from "@permitzip/bim-units";
import { canonicalBytes, payloadDigest } from "../authorship/canonical";
import type { IdentityProviderRegistry } from "../authorship/registry";
import type { SignatureEnvelope } from "../authorship/types";
import { isDeterminationRecord } from "../graph/records";
import { questionAt } from "../questions/element";
import type { ModelState } from "../types";

/** Host-resolved, immutable evidence. Digests refer to the original file bytes, not its extracted text. */
export interface CoordinationSource {
  readonly key: string;
  readonly revision: string;
  readonly digest: string;
  readonly discipline: string;
  readonly name: string;
  readonly classification: "coordination" | "internal" | "commercial";
}

export interface CoordinationSourceRef {
  readonly key: string;
  readonly revision: string;
  readonly digest: string;
  readonly page?: number;
  readonly mark?: string;
}

const SHA256 = /^sha256:[a-f0-9]{64}$/;
const word = (s: unknown, limit = 200): s is string => typeof s === "string" && s.length > 0 && s.length <= limit && s.trim() === s && !/\p{Cc}/u.test(s);
const stageOrder = ["filing", "query", "response", "revised_drawing"] as const;
export type ClarificationStage = (typeof stageOrder)[number];

export function exactCoordinationSource(source: CoordinationSource, ref: CoordinationSourceRef): boolean {
  return source.key === ref.key && source.revision === ref.revision && source.digest === ref.digest;
}

export function checkCoordinationSourceRef(ref: CoordinationSourceRef): void {
  if (!word(ref.key) || !word(ref.revision) || !SHA256.test(ref.digest) ||
      (ref.page !== undefined && (!Number.isSafeInteger(ref.page) || ref.page < 1)) ||
      (ref.mark !== undefined && !word(ref.mark))) throw new Error("Name an exact source file, revision and SHA-256, with a valid page or mark.");
}

/** Pick the allowlisted fields so caller metadata and names do not hitch a ride on references. */
export function copyCoordinationSourceRef(ref: CoordinationSourceRef): CoordinationSourceRef {
  checkCoordinationSourceRef(ref);
  return { key: ref.key, revision: ref.revision, digest: ref.digest,
    ...(ref.page !== undefined ? { page: ref.page } : {}), ...(ref.mark !== undefined ? { mark: ref.mark } : {}) };
}

export interface ClarificationEvidence { readonly stage: ClarificationStage; readonly ref: CoordinationSourceRef }
export interface ClarificationDecision {
  readonly determinationId: string;
  readonly source: CoordinationSourceRef;
  /** A signature over sourceDecisionBytes, independently verified by the identity provider. */
  readonly signature?: SignatureEnvelope;
}

/** Round membership is authored, never inferred from filenames, dates or document count. */
export interface ClarificationRound {
  readonly id: string;
  readonly questionId: string;
  readonly evidence: readonly ClarificationEvidence[];
  readonly decisions: readonly ClarificationDecision[];
}

type Scalar = number | string | boolean;
export interface ReconciledValue {
  readonly determinationId: string;
  readonly version: number;
  readonly key: string;
  readonly subjectKind: string;
  readonly subjectId: string | null;
  readonly value: Scalar;
  readonly unit?: string;
  readonly status: string;
  readonly supersedes?: string;
  readonly source: CoordinationSourceRef;
  readonly signature: "valid" | "invalid" | "unverifiable" | "not_signed";
}

type DecisionContents = Omit<ReconciledValue, "signature">;

export function sourceDecisionBytes(modelId: string, roundId: string, questionId: string, decision: DecisionContents): Uint8Array {
  return canonicalBytes({ kind: "source-decision/v1", modelId, roundId, questionId, decision });
}

/** Read the decision value from the actual native determination, not from caller-supplied values. */
export function sourceDecisionContents(model: ModelState, decision: ClarificationDecision): DecisionContents {
  const record = model.elements[decision.determinationId];
  if (!isDeterminationRecord(record)) throw new Error("The referenced decision is not a determination in this model.");
  const d = record.determination;
  return { determinationId: record.id, version: record.version, key: d.key, subjectKind: d.subject.kind,
    subjectId: d.subject.id ?? null, value: d.value, ...(d.unit !== undefined ? { unit: d.unit } : {}), status: d.status,
    ...(d.supersedes !== undefined ? { supersedes: d.supersedes } : {}), source: copyCoordinationSourceRef(decision.source) };
}

function agreement(a: ReconciledValue, b: ReconciledValue): "same" | "different" | "uncomparable" {
  if (typeof a.value !== typeof b.value) return "different";
  if (a.unit === b.unit) return a.value === b.value ? "same" : "different";
  if (typeof a.value !== "number" || typeof b.value !== "number" || !a.unit || !b.unit || !isUnitCode(a.unit) || !isUnitCode(b.unit)) return "uncomparable";
  try {
    const comparable = convert(b.value, b.unit, a.unit);
    return Math.abs(a.value - comparable) <= Number.EPSILON * 8 * Math.max(1, Math.abs(a.value), Math.abs(comparable)) ? "same" : "different";
  } catch { return "uncomparable"; }
}

export interface SourceReconciliation {
  readonly schema: "source-reconciliation/v1";
  readonly modelId: string;
  readonly modelRevision: number;
  readonly rounds: readonly {
    readonly id: string;
    readonly question: { readonly id: string; readonly version: number; readonly number: string; readonly status: string };
    readonly evidence: readonly ClarificationEvidence[];
    readonly missingStages: readonly ClarificationStage[];
    readonly decisions: readonly ReconciledValue[];
    readonly differences: readonly { readonly left: ReconciledValue; readonly right: ReconciledValue; readonly status: "signed_conflict" | "needs_review" | "uncomparable" }[];
  }[];
  readonly digest: string;
}

/** Derive reported disagreements both from the model and when replaying a signed portable ledger. */
export function reconciliationDifferences(decisions: readonly ReconciledValue[]): SourceReconciliation["rounds"][number]["differences"] {
  const differences: SourceReconciliation["rounds"][number]["differences"][number][] = [];
  for (let i = 0; i < decisions.length; i++) for (const right of decisions.slice(i + 1)) {
    const left = decisions[i]!;
    if (left.key !== right.key || left.subjectKind !== right.subjectKind || left.subjectId !== right.subjectId ||
        left.status === "superseded" || right.status === "superseded") continue;
    const same = agreement(left, right);
    if (same === "same") continue;
    differences.push({ left, right, status: same === "uncomparable" ? "uncomparable" :
      left.signature === "valid" && right.signature === "valid" ? "signed_conflict" : "needs_review" });
  }
  return differences;
}

/** Returns a portable, content-addressed ledger. No edit, publication, decision, or issue is made. */
export async function buildSourceReconciliation(
  model: ModelState,
  rounds: readonly ClarificationRound[],
  authorizedSources: readonly CoordinationSource[],
  identities?: Pick<IdentityProviderRegistry, "verifyEnvelope">,
): Promise<SourceReconciliation> {
  if (rounds.length === 0 || rounds.length > 50) throw new Error("Select one to fifty clarification rounds.");
  if (rounds.reduce((n, r) => n + r.decisions.length, 0) > 100) throw new Error("Select at most 100 decisions per reconciliation.");
  const namespaced = (ref: CoordinationSourceRef) => JSON.stringify([ref.key, ref.revision, ref.digest]);
  const sourceSet = new Map<string, boolean>();
  for (const source of authorizedSources) {
    const key = namespaced(source);
    sourceSet.set(key, !sourceSet.has(key) && source.classification === "coordination");
  }
  const ids = new Set<string>();
  const result = await Promise.all(rounds.map(async (round) => {
    if (!word(round.id) || ids.has(round.id)) throw new Error("Give each clarification round a unique id.");
    ids.add(round.id);
    if (round.evidence.length > 100 || round.decisions.length > 32) throw new Error("Select fewer sources or decisions in this clarification round.");
    const q = questionAt(model.elements, round.questionId);
    if (!q) throw new Error("The clarification round must name a question in this model.");
    const seen = new Set<string>();
    const evidence = round.evidence.map(({ stage, ref }) => {
      const exact = copyCoordinationSourceRef(ref);
      if (!stageOrder.includes(stage) || sourceSet.get(namespaced(exact)) !== true) throw new Error("A clarification source revision is unavailable for this review.");
      const id = JSON.stringify([stage, exact]);
      if (seen.has(id)) throw new Error("Remove the repeated evidence reference from this round.");
      seen.add(id);
      return { stage, ref: exact };
    }).sort((a, b) => stageOrder.indexOf(a.stage) - stageOrder.indexOf(b.stage));
    const cited = new Set(evidence.map(({ ref }) => JSON.stringify(ref)));
    const citedDecisions = new Set<string>();
    const decisions = await Promise.all(round.decisions.map(async (decision): Promise<ReconciledValue> => {
      const contents = sourceDecisionContents(model, decision);
      if (!cited.has(JSON.stringify(contents.source))) throw new Error("A decision source must be cited at the same page or mark in this round.");
      const citation = JSON.stringify([contents.determinationId, contents.source]);
      if (citedDecisions.has(citation)) throw new Error("A decision and its exact source may appear only once in a clarification round.");
      citedDecisions.add(citation);
      const checked = decision.signature && identities
        ? await identities.verifyEnvelope(decision.signature, sourceDecisionBytes(model.modelId, round.id, q.id, contents)) : null;
      return { ...contents, signature: checked?.status ?? (decision.signature ? "unverifiable" : "not_signed") };
    }));
    return { id: round.id, question: { id: q.id, version: q.version, number: q.number, status: q.status }, evidence,
      missingStages: stageOrder.filter((stage) => !evidence.some((item) => item.stage === stage)), decisions, differences: reconciliationDifferences(decisions) };
  }));
  const entry = { schema: "source-reconciliation/v1" as const, modelId: model.modelId, modelRevision: model.revision, rounds: result };
  return { ...entry, digest: payloadDigest(canonicalBytes(entry)) };
}
