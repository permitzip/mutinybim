/** @jest-environment node */
import { generateKeyPairSync, sign, verify } from "node:crypto";
import {
  asRevision, buildDeliverableMatrix, buildHostedDeliverableMatrix, DEFAULT_SETTINGS, deliverableApprovalBytes, IdentityProviderRegistry, payloadDigest,
  type AuthorRef, type DeliverableApprovalBinding, type DeliverableApprovalHost, type DeliverableReceipt, type DeliverableScope,
  type DeliverableTemplate, type HostedDeliverableApproval, type IdentityProviderDef, type ModelState, type SignatureEnvelope,
} from "../src";

const projectId = "campus-project";
const model: ModelState = { modelId: "library-model", revision: asRevision(14), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const scope: DeliverableScope = { phase: "permit", discipline: "mechanical", deliverable: "calculation" };
const waived = { ...scope, discipline: "architecture" };
const report = { ...scope, deliverable: "report" };
const editable = { ...scope, deliverable: "editable" };
const artifact = { sourceId: "loads.pdf", revision: "R-1", digest: `sha256:${"a".repeat(64)}` };
const template: DeliverableTemplate = {
  id: "submission", version: "V-1", rules: [
    { phases: ["permit", "construction"], disciplines: ["architecture", "mechanical"], requirements: [{ id: "calculation", label: "Calculation", kind: "calculation", requiredStanding: "signed" }] },
    { phases: ["permit"], disciplines: ["mechanical"], requirements: [
      { id: "report", label: "Scope report", kind: "report", requiredStanding: "reviewed" },
      { id: "editable", label: "Native file", kind: "editable", requiredStanding: "received" },
    ] },
  ], waivers: [{ ...waived, decisionRef: "not-needed", reason: "One reviewer covers the question." }],
};
const receipt = (at: DeliverableScope): DeliverableReceipt => ({ ...at, artifact, receiptRef: `${at.discipline}-${at.deliverable}-receipt` });
const evidence = { receipts: [receipt(scope), receipt(waived), receipt(report), receipt(editable)], reviews: [
  { ...scope, artifact, reviewRef: "engineering-review" }, { ...report, artifact, reviewRef: "scope-review" },
] };
const binding: DeliverableApprovalBinding = { modelId: model.modelId, templateDigest: buildDeliverableMatrix(model, template).template.digest, scope, artifact };
const approvalRef = "state-approved-123";
const reviewer: AuthorRef = { provider: "test.fixture", subject: "engineer-1", kind: "person" };
const keys = generateKeyPairSync("ed25519");
const provider: IdentityProviderDef = {
  id: reviewer.provider, label: "Test only", version: "1.0.0", algorithms: ["ed25519"], resolveAuthor: async () => ({ author: reviewer, licences: [] }),
  verify: async (env, bytes) => env.keyId === "engineer-key" && verify(null, bytes, keys.publicKey, Buffer.from(env.signature, "base64url"))
    ? { status: "valid", signer: reviewer } : { status: "invalid", reason: "Wrong key or signature" },
};
const identities = new IdentityProviderRegistry([provider]);

function envelope(project = projectId, ref = approvalRef, bound = binding): SignatureEnvelope {
  const bytes = deliverableApprovalBytes(project, ref, bound);
  return { v: 1, provider: reviewer.provider, keyId: "engineer-key", alg: "ed25519", signer: reviewer,
    payloadDigest: payloadDigest(bytes), signature: sign(null, bytes, keys.privateKey).toString("base64url") };
}
const active = (): Extract<HostedDeliverableApproval, { state: "active" }> => ({ state: "active", projectId, binding, approvalRef, envelope: envelope() });
const host = (approval: HostedDeliverableApproval | null = active()): DeliverableApprovalHost => ({
  projectId, identities, readCurrentApproval: async ({ binding }) => binding.scope.deliverable === scope.deliverable ? approval : null,
  currentStanding: async (signer, ctx) => signer.subject === reviewer.subject && ctx.projectId === projectId && ctx.binding.scope.discipline === "mechanical" ? "authorized" : "not_authorized",
});

it("keeps missing, waived, received, reviewed and currently signed distinct across phases and disciplines", async () => {
  const read = jest.fn(host().readCurrentApproval);
  const checkStanding = jest.fn(host().currentStanding);
  const result = await buildHostedDeliverableMatrix(model, template, evidence, { ...host(), readCurrentApproval: read, currentStanding: checkStanding });
  expect(result.matrix.counts).toEqual({ missing: 2, waived: 1, received: 1, reviewed: 1, signed: 1 });
  expect(result.matrix.rows.find((row) => row.status === "signed")).toMatchObject({ ...scope, approval: { approvalRef, signer: reviewer } });
  expect(result.matrix.outstanding).not.toContainEqual(waived);
  expect(result.matrix.outstanding).toContainEqual({ ...waived, phase: "construction" });
  expect(result.signatureChecks).toEqual(expect.arrayContaining([{ ...scope, standing: "verified" }, { ...report, standing: "not_found" }]));
  expect(read.mock.calls.map(([lookup]) => lookup.binding.scope)).not.toContainEqual(waived);
  expect(checkStanding).toHaveBeenCalledWith(reviewer, { projectId, binding, approvalRef, payloadDigest: envelope().payloadDigest });
});

it("demotes revoked, no-longer-authorized and cross-scope proof to reviewed without clearing the outstanding signature", async () => {
  const cases: readonly [DeliverableApprovalHost, string][] = [
    [host({ ...active(), state: "revoked" }), "revoked"],
    [{ ...host(), currentStanding: () => "revoked" as const }, "revoked"],
    [{ ...host(), currentStanding: () => "not_authorized" as const }, "not_authorized"],
    [host({ ...active(), projectId: "other-project" }), "wrong_record"],
    [host({ ...active(), approvalRef: "copied-envelope" }), "invalid"],
    [host({ ...active(), envelope: envelope("another-project") }), "invalid"],
    [host({ ...active(), envelope: { ...envelope(), v: 2 } }), "unverifiable"],
    [host({ ...active(), envelope: { ...envelope(), signature: "not-the-signature" } }), "invalid"],
  ];
  for (const [current, standing] of cases) {
    const result = await buildHostedDeliverableMatrix(model, template, evidence, current);
    expect(result.matrix.counts.signed).toBe(0);
    expect(result.matrix.rows.find((row) => row.discipline === scope.discipline && row.phase === scope.phase && row.deliverable === scope.deliverable))
      .toMatchObject({ status: "reviewed", requiredAction: "sign" });
    expect(result.signatureChecks).toContainEqual({ ...scope, standing });
  }
});

it("cannot replay a current approval against different received bytes or relabel its evidence locator", async () => {
  const revised = { ...receipt(scope), artifact: { ...artifact, digest: `sha256:${"b".repeat(64)}` } };
  const current = await buildHostedDeliverableMatrix(model, template, { receipts: [revised], reviews: evidence.reviews }, host());
  expect(current.signatureChecks).toEqual([{ ...scope, standing: "wrong_record" }]);
  expect(current.matrix.rows.find((row) => row.receipt)).toMatchObject({ status: "received", staleReviewRefs: ["engineering-review"] });
  const locator = { ...receipt(scope), evidence: { assetRef: "asset-key", digest: artifact.digest, reading: "direct" as const, locator: { kind: "pdf_page" as const, page: 1 } } };
  expect(buildDeliverableMatrix(model, template, { receipts: [locator] }).rows.find((row) => row.receipt)?.receipt?.evidence).toEqual(locator.evidence);
  const read = jest.fn(host().readCurrentApproval);
  await expect(buildHostedDeliverableMatrix(model, template, { receipts: [{ ...locator, artifact: revised.artifact }] }, { ...host(), readCurrentApproval: read }))
    .rejects.toThrow(/exact received file digest/);
  expect(read).not.toHaveBeenCalled();
});
