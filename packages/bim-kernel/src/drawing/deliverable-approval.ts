// SPDX-License-Identifier: Apache-2.0
import { canonicalBytes, payloadDigest } from "../authorship/canonical";
import { readSignatureEnvelope, SIGNATURE_ENVELOPE_VERSION } from "../authorship/envelope";
import type { IdentityProviderRegistry } from "../authorship/registry";
import type { AuthorRef } from "../authorship/types";
import type { ModelState } from "../types";
import {
  buildDeliverableMatrix, type DeliverableApprovalBinding, type DeliverableEvidence, type DeliverableMatrix,
  type DeliverableScope, type DeliverableTemplate, type VerifiedDeliverableApproval,
} from "./deliverable-matrix";

export type HostedDeliverableApproval =
  | { readonly state: "active"; readonly approvalRef: string; readonly projectId: string; readonly binding: DeliverableApprovalBinding; readonly envelope: unknown }
  | { readonly state: "revoked"; readonly approvalRef: string; readonly projectId: string; readonly binding: DeliverableApprovalBinding };

export interface DeliverableApprovalHost {
  /** The project already authorized for this read by the host. This adapter does not authorize snapshot access. */
  readonly projectId: string;
  readonly identities: IdentityProviderRegistry;
  /** Resolve the exact binding from current host records, including revocation, never from script JSON. */
  readonly readCurrentApproval: (lookup: { readonly projectId: string; readonly binding: DeliverableApprovalBinding }) => Promise<HostedDeliverableApproval | null>;
  /** Recheck this approval and the person's current authority for its exact model, phase and discipline. */
  readonly currentStanding: (signer: AuthorRef, lookup: {
    readonly projectId: string; readonly binding: DeliverableApprovalBinding; readonly approvalRef: string; readonly payloadDigest: string;
  }) => Promise<"authorized" | "revoked" | "not_authorized"> | "authorized" | "revoked" | "not_authorized";
}

export interface DeliverableSignatureCheck extends DeliverableScope {
  readonly standing: "verified" | "not_found" | "revoked" | "wrong_record" | "invalid" | "unverifiable" | "not_authorized";
}

const named = (value: string): boolean => typeof value === "string" && value.length > 0 && value.length <= 240 && value === value.trim() && !/\p{Cc}/u.test(value);
const scopeOf = ({ phase, discipline, deliverable }: DeliverableScope): DeliverableScope => ({ phase, discipline, deliverable });
const bindingOf = ({ modelId, templateDigest, scope, artifact }: DeliverableApprovalBinding): DeliverableApprovalBinding => ({
  modelId, templateDigest, scope: scopeOf(scope), artifact: { sourceId: artifact.sourceId, revision: artifact.revision, digest: artifact.digest },
});
const bindingDigest = (binding: DeliverableApprovalBinding): string => payloadDigest(canonicalBytes(bindingOf(binding)));
function matchesRecord(record: HostedDeliverableApproval, projectId: string, digest: string): boolean {
  if (record.projectId !== projectId || !named(record.approvalRef) || (record.state !== "active" && record.state !== "revoked")) return false;
  try { return bindingDigest(record.binding) === digest; } catch { return false; }
}

/** Approval identity and project are part of what is signed, so a signature cannot move to another approval record. */
export function deliverableApprovalBytes(projectId: string, approvalRef: string, binding: DeliverableApprovalBinding): Uint8Array {
  if (!named(projectId) || !named(approvalRef)) throw new Error("Name the project and approval record before signing a deliverable.");
  return canonicalBytes({ kind: "mutiny.deliverable-approval/v1", projectId, approvalRef, binding: bindingOf(binding) });
}

/** Verify current host standing, then feed only exact, authorized signatures into the existing matrix. */
export async function buildHostedDeliverableMatrix(
  model: Pick<ModelState, "modelId" | "revision" | "elements">,
  template: DeliverableTemplate,
  evidence: DeliverableEvidence,
  host: DeliverableApprovalHost,
): Promise<{ readonly matrix: DeliverableMatrix; readonly signatureChecks: readonly DeliverableSignatureCheck[] }> {
  const { projectId } = host;
  if (!named(projectId)) throw new Error("An authorized project is required to verify deliverable approvals.");
  const preliminary = buildDeliverableMatrix(model, template, evidence);
  const verified = new Map<string, VerifiedDeliverableApproval>();
  const signatureChecks: DeliverableSignatureCheck[] = [];
  for (const row of preliminary.rows) {
    if (!row.receipt || row.status === "waived") continue;
    const scope = scopeOf(row);
    const binding = bindingOf({ modelId: preliminary.modelId, templateDigest: preliminary.template.digest, scope, artifact: row.receipt.artifact });
    const digest = bindingDigest(binding);
    const lookup = { projectId, binding };
    const approval = await host.readCurrentApproval(lookup);
    if (approval === null) { signatureChecks.push({ ...scope, standing: "not_found" }); continue; }
    if (!matchesRecord(approval, projectId, digest)) {
      signatureChecks.push({ ...scope, standing: "wrong_record" }); continue;
    }
    if (approval.state === "revoked") { signatureChecks.push({ ...scope, standing: "revoked" }); continue; }
    const envelope = readSignatureEnvelope(approval.envelope);
    if (!envelope.ok) { signatureChecks.push({ ...scope, standing: "invalid" }); continue; }
    if (envelope.value.v !== SIGNATURE_ENVELOPE_VERSION) { signatureChecks.push({ ...scope, standing: "unverifiable" }); continue; }
    const result = await host.identities.verifyEnvelope(envelope.value, deliverableApprovalBytes(projectId, approval.approvalRef, binding));
    if (result.status !== "valid") { signatureChecks.push({ ...scope, standing: result.status }); continue; }
    const standing = await host.currentStanding(result.signer, { ...lookup, approvalRef: approval.approvalRef, payloadDigest: envelope.value.payloadDigest });
    if (standing !== "authorized") { signatureChecks.push({ ...scope, standing: standing === "revoked" ? "revoked" : "not_authorized" }); continue; }
    verified.set(digest, { ...binding, approvalRef: approval.approvalRef, signer: result.signer });
    signatureChecks.push({ ...scope, standing: "verified" });
  }
  // Rebuild using the same requirement/receipt interpreter, never a parallel status implementation.
  return { matrix: buildDeliverableMatrix(model, template, evidence, (binding) => verified.get(bindingDigest(binding)) ?? null), signatureChecks };
}
