// SPDX-License-Identifier: Apache-2.0
import { PDFDocument } from "pdf-lib";
import {
  asElementId, asRevision, buildSourceReconciliation, createTestIdentityProvider, DEFAULT_SETTINGS, IdentityProviderRegistry, payloadDigest,
  sourceDecisionBytes, sourceDecisionContents, utf8Bytes, type ClarificationDecision, type ClarificationRound, type CoordinationSource,
  type DeterminationElement, type ModelState, type Question, type ReferencePlan, type Sheet, type ViewElement, type Viewport,
} from "@permitzip/bim-kernel";
import { handoffApprovalBytes, prepareDisciplineHandoff, releaseDisciplineHandoff } from "../src/discipline-handoff";
import { nodeNoteFonts } from "../src/pdf";
import type { SheetApproval } from "../src/reissue-check";

const base = { version: 1, authoredRev: {} };
const authored = (id: string) => ({ ...base, id: asElementId(id) });
const sheet = (id: string, number: string): Sheet => ({ ...authored(id), kind: "sheet", number, title: `${number} synthetic coordination`, viewIds: [],
  partition: { level: "L1", zone: "documents", discipline: "general" } });
const question: Question = { ...authored("q7"), kind: "question", number: "Q-7", status: "answered", type: "question",
  askOf: "design review", text: "Private conversation is not portable evidence", anchor: { elementIds: [] } };

function decision(id: string, value: number, unit: string): DeterminationElement {
  return { ...authored(id), kind: "determination", determination: { subject: { kind: "model" }, key: "coordination.clearance",
    inputs: [], value, unit, reasoning: "Unpublished reasoning", privateNote: "Unpublished supplier price", decidedBy: "Example", confidence: "high", status: "recorded" } };
}

function fixture(): ModelState {
  const rows = [sheet("sheet-a", "A-101"), sheet("sheet-m", "M-301"), sheet("sheet-out", "S-900"), question,
    decision("d1", 48, "in"), decision("d2", 1000, "mm"), decision("d3", 1219.2, "mm")];
  return { modelId: "synthetic-coordination", revision: asRevision(5), settings: DEFAULT_SETTINGS, connections: [],
    elements: Object.fromEntries(rows.map((record) => [record.id, record])) };
}

const source = (key: string, discipline: string, classification: CoordinationSource["classification"] = "coordination"): CoordinationSource => ({
  key, discipline, classification, name: `${key}.pdf`, revision: "R-2", digest: payloadDigest(utf8Bytes(`synthetic ${key} content`)),
});

const [filing, query, response, revised, privateNote, costs] = [source("original", "architecture"), source("query", "mechanical"),
  source("response", "architecture"), source("revised", "mechanical"), source("secret-review", "architecture", "internal"), source("estimate", "mechanical", "commercial")] as const;
const inventory = [filing, query, response, revised, privateNote, costs];
const ref = ({ key, revision, digest }: CoordinationSource, page: number) => ({ key, revision, digest, page });
const evidence = [{ stage: "filing", ref: ref(filing, 2) }, { stage: "query", ref: ref(query, 1) },
  { stage: "response", ref: ref(response, 1) }, { stage: "revised_drawing", ref: ref(revised, 3) }] as const;
const selection = { targetDiscipline: "mechanical", sheets: ["sheet-a", "sheet-m"], sources: [ref(filing, 2), ref(revised, 3)] };
const print = { projectName: "Synthetic coordination", renderer: "test", noteFonts: nodeNoteFonts() };
const authority = createTestIdentityProvider([{ subject: "reviewer", displayName: "Review Person", keyId: "r1", secret: "test fixture" }]);
const identities = new IdentityProviderRegistry([authority.provider]);

function signed(model: ModelState, determinationId: string, sourceRef: ClarificationDecision["source"]): ClarificationDecision {
  const ref = { determinationId, source: sourceRef };
  return { ...ref, signature: authority.sign("reviewer", sourceDecisionBytes(model.modelId, "clarification-7", question.id, sourceDecisionContents(model, ref))) };
}

it("keeps distinct PDF records in one round and surfaces contradictory signed native decisions without editing them", async () => {
  const model = fixture();
  const round: ClarificationRound = { id: "clarification-7", questionId: question.id, evidence, decisions: [
    signed(model, "d1", evidence[2].ref), signed(model, "d2", evidence[3].ref), signed(model, "d3", evidence[3].ref),
  ] };
  const result = await buildSourceReconciliation(model, [round], inventory, identities);
  expect(result.rounds).toHaveLength(1);
  expect(result.rounds[0]).toMatchObject({ question: { id: "q7", status: "answered" }, evidence, missingStages: [] });
  const differences = result.rounds[0]!.differences;
  expect(differences).toHaveLength(2); // 48 in agrees with 1219.2 mm, but not with 1000 mm.
  expect(differences[0]).toMatchObject({ status: "signed_conflict", left: { value: 48, source: { key: "response", page: 1 } }, right: { value: 1000, source: { key: "revised", page: 3 } } });
  expect(JSON.stringify(result)).not.toMatch(/supplier price|Private conversation|Unpublished reasoning/);
  expect(model.elements.d1).toMatchObject({ determination: { value: 48, status: "recorded" } });
  const moved = { ...round, id: "another-round" };
  const replay = await buildSourceReconciliation(model, [moved], inventory, identities);
  expect(replay.rounds[0]?.decisions.every((d) => d.signature === "invalid")).toBe(true);
  expect(replay.rounds[0]?.differences[0]?.status).toBe("needs_review");
  await expect(buildSourceReconciliation(model, [round], inventory.filter((item) => item.key !== revised.key), identities)).rejects.toThrow(/unavailable/);
});

it("prepares exact selected PDFs, then releases only the same frozen bytes after authorized signature", async () => {
  const model = fixture();
  const prepared = await prepareDisciplineHandoff(model, selection, inventory, [], print);
  const manifest = prepared.manifest;
  expect(manifest.sheets.map((page) => page.number)).toEqual(["A-101", "M-301"]);
  expect(manifest.sources.map((row) => row.discipline)).toEqual(["architecture", "mechanical"]);
  expect(JSON.stringify(manifest)).not.toMatch(/estimate|secret-review|S-900|supplier price/);
  expect((await PDFDocument.load(prepared.reviewFiles[0]!.bytes)).getPageCount()).toBe(2);
  expect(prepared.reviewFiles.every((file) => file.name.endsWith(".pdf"))).toBe(true);
  const vote = authority.sign("reviewer", handoffApprovalBytes(manifest, prepared.manifestDigest));
  const review = { signature: vote, identities, canApprove: () => true };
  const current = { model, sources: inventory, sheetApprovals: [] };
  const files = await releaseDisciplineHandoff(prepared, current, review);
  expect(files.map((file) => file.name)).toEqual(["manifest.json", "handoff.pdf", "page-1.pdf", "page-2.pdf"]);
  expect(payloadDigest(files[0]!.bytes)).toBe(prepared.manifestDigest);
  expect(payloadDigest(files[1]!.bytes)).toBe(manifest.packagePdf.digest);
  expect(files[1]!.bytes).not.toBe(prepared.reviewFiles[0]!.bytes);

  const staleApproval: SheetApproval = { sheetId: "sheet-a", recordId: "signoff-1", signer: "reviewer", signerName: "Review Person",
    standing: { state: "older", sourceVersion: "rule-v2", words: "Checked against an older rule", items: [] } };
  await expect(releaseDisciplineHandoff(prepared, { ...current, sheetApprovals: [staleApproval] }, review)).rejects.toThrow(/approval.*older rule/);
  await expect(releaseDisciplineHandoff(prepared, current, { ...review, canApprove: () => false })).rejects.toThrow(/authorized person/);
  await expect(releaseDisciplineHandoff(prepared, { ...current, model: { ...model, revision: asRevision(6) } }, review)).rejects.toThrow(/model changed/);
  await expect(releaseDisciplineHandoff(prepared, { ...current, sources: [filing, { ...revised, revision: "R-3" }] }, review)).rejects.toThrow(/reviewed revision/);
  const wrongPdf = { ...prepared, reviewFiles: [{ name: "handoff.pdf", bytes: utf8Bytes("different PDF") }, ...prepared.reviewFiles.slice(1)] };
  await expect(releaseDisciplineHandoff(wrongPdf, current, review)).rejects.toThrow(/no longer matches/);
  await expect(prepareDisciplineHandoff(model, { ...selection, sources: [ref(privateNote, 1)] }, inventory, [], print)).rejects.toThrow(/isn't available/);
  await expect(prepareDisciplineHandoff(model, { ...selection, sources: [ref(costs, 1)] }, inventory, [], print)).rejects.toThrow(/isn't available/);
  await expect(prepareDisciplineHandoff(model, { ...selection, sheets: [] }, inventory, [], print)).rejects.toThrow(/Select/);
});

it("keeps two PDF revisions in one round even when each file carries two stages", async () => {
  const model = fixture();
  const round: ClarificationRound = { id: "clarification-two-files", questionId: question.id, decisions: [], evidence: [
    { stage: "filing", ref: ref(filing, 1) }, { stage: "query", ref: ref(filing, 2) },
    { stage: "response", ref: ref(revised, 1) }, { stage: "revised_drawing", ref: ref(revised, 3) },
  ] };
  const ledger = await buildSourceReconciliation(model, [round], inventory);
  expect(ledger.rounds).toHaveLength(1);
  expect(ledger.rounds[0]!.evidence.map((entry) => entry.ref.page)).toEqual([1, 2, 1, 3]);
  expect(new Set(ledger.rounds[0]!.evidence.map((entry) => entry.ref.digest)).size).toBe(2);
});

it("does not silently approve sheets whose visible linked linework was missing or came from a different source", async () => {
  const start = fixture();
  const existing = start.elements["sheet-a"] as Sheet;
  const view: ViewElement = { ...authored("linked-plan"), kind: "view", name: "Linked coordination plan", viewType: "floor_plan",
    cropMin: { x: 0, y: 0 }, cropMax: { x: 6000, y: 6000 }, partition: existing.partition, props: { references: { [filing.key]: { visible: true, halftone: false } } } };
  const vp: Viewport = { ...authored("linked-vp"), kind: "viewport", sheetId: existing.id, viewId: view.id,
    partition: existing.partition, center: { x: 250, y: 250 }, size: { x: 125, y: 125 }, scale: 48 };
  const model = { ...start, elements: { ...start.elements, [existing.id]: { ...existing, viewIds: [view.id] }, [view.id]: view, [vp.id]: vp } };
  await expect(prepareDisciplineHandoff(model, selection, inventory, [], print)).rejects.toThrow(/without a loaded background/);
  const plan: ReferencePlan = { id: filing.key, source: { file: "sample.ifc", sha256: "1".repeat(64) },
    level: { name: "L1", elevationMm: 0 }, cutHeightMm: 1200, bounds: { min: view.cropMin, max: view.cropMax },
    layers: [{ id: "linked-wall", discipline: "architecture", kind: "cut", category: "IFCWALL", segments: [300, 300, 3600, 3600] }], labels: [] };
  const background = (sha256: string) => ({ [view.id]: [{ plan: { ...plan, source: { ...plan.source, sha256 } }, pen: "medium" as const, tone: "ink" as const }] });
  await expect(prepareDisciplineHandoff(model, selection, inventory, [], { ...print, backgrounds: background(plan.source.sha256) })).rejects.toThrow(/doesn't match a pinned source revision/);
  const prepared = await prepareDisciplineHandoff(model, selection, inventory, [], { ...print, backgrounds: background(filing.digest.slice(7)) });
  expect(prepared.manifest.sources[0]).toMatchObject({ key: filing.key, digest: filing.digest });
  expect((await PDFDocument.load(prepared.reviewFiles[0]!.bytes)).getPageCount()).toBe(2);
});
