/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { generateKeyPairSync, sign, verify } from "node:crypto";
import { asElementId, asRevision, buildDeliverableMatrix, canonicalBytes, DEFAULT_SETTINGS, issuedSheetDeliverableReceipt,
  payloadDigest, utf8Bytes, type DeliverableApprovalBinding, type DeliverableArtifact, type DeliverableReceipt,
  type DeliverableScope, type DeliverableTemplate, type ModelState, type Sheet } from "../src";

const phase = "permit";
const scope = (discipline: string, deliverable: string, p = phase): DeliverableScope => ({ phase: p, discipline, deliverable });
const artifact = (version: string): DeliverableArtifact => ({ sourceId: "demo-evidence.pdf", revision: version,
  digest: payloadDigest(utf8Bytes("fixture file " + version)) });
const receipt = (at: DeliverableScope, version = "R1"): DeliverableReceipt => ({ ...at, artifact: artifact(version), receiptRef: "sample-intake-" + version });
const sheet: Sheet = { id: asElementId("plan-1"), version: 1, authoredRev: {}, kind: "sheet", number: "A-101", title: "Test plan", viewIds: [] };
const model: ModelState = { modelId: "sample", revision: asRevision(14), elements: { [sheet.id]: sheet }, connections: [], settings: DEFAULT_SETTINGS };

const template: DeliverableTemplate = {
  id: "permit-matrix", version: "2",
  rules: [
    { phases: [phase, "construction"], disciplines: ["architecture", "mechanical"],
      requirements: [{ id: "report", kind: "report", label: "Scope report", requiredStanding: "reviewed" }] },
    { phases: [phase], disciplines: ["architecture"], requirements: [
      { id: "plan", kind: "sheet", label: "Plan PDF", sheetId: String(sheet.id), requiredStanding: "reviewed" },
      { id: "editable", kind: "editable", label: "Editable design", requiredStanding: "received" },
    ] },
    { phases: [phase], disciplines: ["mechanical"],
      requirements: [{ id: "calculation", kind: "calculation", label: "Load calculation", requiredStanding: "signed" }] },
  ],
  waivers: [{ ...scope("mechanical", "report"), decisionRef: "waiver-1", reason: "Consolidated across disciplines" }],
};

it("expands the declared phases and disciplines without letting one waiver clear a general checklist row elsewhere", () => {
  const view = buildDeliverableMatrix(model, template);
  expect(view.rows).toHaveLength(7);
  expect(view.counts).toEqual({ missing: 6, waived: 1, received: 0, reviewed: 0, signed: 0 });
  expect(view.outstanding).not.toContainEqual(scope("mechanical", "report"));
  expect(view.outstanding).toContainEqual(scope("architecture", "report"));
  expect(view.outstanding).toContainEqual(scope("mechanical", "report", "construction"));
  expect(view.rows.find((row) => row.deliverable === "plan")).toMatchObject({ status: "missing", sheet: { id: "plan-1", number: "A-101" } });
});

it("never marks a revised artifact reviewed because the same filename was reviewed on an older revision", () => {
  const r = receipt(scope("architecture", "plan"), "R2");
  const latest = buildDeliverableMatrix(model, template, { receipts: [r, receipt(scope("architecture", "editable"))], reviews: [
    { ...scope("architecture", "plan"), artifact: artifact("R1"), reviewRef: "prior-review" },
  ] });
  expect(latest.rows.find((row) => row.deliverable === "plan")).toMatchObject({
    status: "received", requiredAction: "review", staleReviewRefs: ["prior-review"], receipt: r,
  });
  const reviewed = buildDeliverableMatrix(model, template, { receipts: [r], reviews: [
    { ...scope("architecture", "plan"), artifact: r.artifact, reviewRef: "matching-review" },
  ] });
  expect(reviewed.rows.find((row) => row.deliverable === "plan")).toMatchObject({ status: "reviewed", requiredAction: null, reviewRef: "matching-review" });
});

it("uses the existing drawn-set manifest's exact page receipt and never infers a signature from issuance", () => {
  const at = scope("architecture", "plan");
  const page = utf8Bytes("synthetic emitted page");
  const digest = payloadDigest(page);
  const manifest = { kind: "drawing_set" as const, modelId: model.modelId, issueId: "sample-set", modelRevision: 11,
    sheetFiles: [{ sheetId: sheet.id, file: "picked-page.pdf", sha256: digest.slice(7) }] };
  const pageFile = { modelId: model.modelId, sheetId: sheet.id, digest };
  const issued = issuedSheetDeliverableReceipt(at, manifest, pageFile);
  expect(issued).toMatchObject({ receiptRef: "sample-set", artifact: { sourceId: "picked-page.pdf", revision: "11", digest } });
  expect(buildDeliverableMatrix(model, template, { receipts: [issued] }).rows.find((row) => row.deliverable === "plan")?.status).toBe("received");
  expect(() => issuedSheetDeliverableReceipt(at, manifest, { ...pageFile, digest: artifact("other").digest })).toThrow(/doesn't match one exact issued sheet/);
  expect(() => issuedSheetDeliverableReceipt(at, manifest, { ...pageFile, modelId: "other" })).toThrow(/exact model/);
  expect(() => buildDeliverableMatrix(model, template, { receipts: [{ ...issued, sheetId: "wrong" }] })).toThrow(/different sheet/);
});

it("separates cryptographically verified host signing from a caller's asserted label", () => {
  const r = receipt(scope("mechanical", "calculation"));
  const bare = { receipts: [r], signed: true };
  const plain = buildDeliverableMatrix(model, template, bare);
  expect(plain.rows.find((row) => row.deliverable === "calculation")?.status).toBe("received");
  expect(plain.approvalsChecked).toBe(false);
  const binding: DeliverableApprovalBinding = { modelId: model.modelId, templateDigest: plain.template.digest,
    artifact: r.artifact, scope: scope("mechanical", "calculation") };
  const signer = { provider: "test.fixture", subject: "reviewer", kind: "person" as const };
  const keys = generateKeyPairSync("ed25519");
  const proof = sign(null, canonicalBytes(binding), keys.privateKey);
  const check = (request: DeliverableApprovalBinding) => verify(null, canonicalBytes(request), keys.publicKey, proof)
    ? { ...binding, approvalRef: "synthetic-approval", signer } : null;
  const signed = buildDeliverableMatrix(model, template, bare, check);
  expect(signed.rows.find((row) => row.deliverable === "calculation")).toMatchObject({ status: "signed", requiredAction: null, approval: { approvalRef: "synthetic-approval", signer } });
  expect(signed.approvalsChecked).toBe(true);
  expect(buildDeliverableMatrix(model, template, { receipts: [{ ...r, artifact: artifact("R2") }] }, check).counts.signed).toBe(0);
  expect(buildDeliverableMatrix(model, { ...template, version: "3" }, bare, check).counts.signed).toBe(0);
  expect(buildDeliverableMatrix({ ...model, modelId: "wrong" }, template, bare, check).counts.signed).toBe(0);
  expect(() => buildDeliverableMatrix(model, template, bare, () => ({ ...binding, scope: scope("architecture", "plan"),
    approvalRef: "wrong", signer }))).toThrow(/did not identify this exact model, template, row and artifact/);
});

it("fails visibly on an ambiguous declaration or duplicate current file", () => {
  const one = receipt(scope("mechanical", "calculation"));
  expect(() => buildDeliverableMatrix(model, template, { receipts: [one, one] })).toThrow(/only one current receipt/);
  expect(() => buildDeliverableMatrix(model, { ...template, rules: [...template.rules, template.rules[0]!] })).toThrow(/Two template rules declare/);
  expect(() => buildDeliverableMatrix(model, { ...template, waivers: [{ ...scope("wrong", "report"), decisionRef: "missing", reason: "no" }] })).toThrow(/A waiver must name one declared/);
});
