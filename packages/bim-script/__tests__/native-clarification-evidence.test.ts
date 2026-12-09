/** @jest-environment node */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  DEFAULT_SETTINGS, asRevision, planCommit, withUpgradePolicy, type Command, type DocumentEvidenceAnchor, type ModelState,
} from "@permitzip/bim-kernel";
import { building, defineScript, documents, runScript, sliceModel, units, type ScriptContext } from "../src";

const FEATURES = ["graph:determinations", "graph:document_evidence", "questions:threads"];
const READS = { levels: true, kinds: ["question", "determination"] };
const EMPTY: ModelState = { modelId: "clarification-review-demo", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const pdf = readFileSync(resolve(__dirname, "../examples/fixtures/g19-synthetic-drawing.pdf"));
const sheet = readFileSync(resolve(__dirname, "../examples/fixtures/g19-synthetic-clearances.csv"));
const digest = (bytes: Uint8Array) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const page: DocumentEvidenceAnchor = {
  assetRef: "synthetic-filing", digest: digest(pdf), reading: "direct", locator: { kind: "pdf_page", page: 2 },
};
const cell: DocumentEvidenceAnchor = {
  assetRef: "synthetic-response", digest: digest(sheet), reading: "direct", locator: { kind: "worksheet_cells", sheet: "Clearances", range: "B2" },
};

async function preview(model: ModelState, run: (ctx: ScriptContext) => void) {
  const script = defineScript({ kind: "layout", reads: READS, parameters: {}, run });
  return runScript(script, { slice: sliceModel(model, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:native-clarification" });
}

function commit(model: ModelState, command: Command): ModelState {
  const outcome = withUpgradePolicy((feature) => FEATURES.includes(feature), () =>
    planCommit(model, [], {
      baseRevision: model.revision, idempotencyKey: `test-clarification-${model.revision}`,
      actor: { id: "sample-reviewer", kind: "human", name: "Sample reviewer" }, command,
    }, () => "2026-12-05T12:00:00.000Z"));
  if (!outcome.ok) throw new Error(outcome.error.message);
  return outcome.model;
}

it("keeps conflicting saved claims and their exact locators without accepting pending, unrelated or different bytes", async () => {
  const seeded = await preview(EMPTY, (ctx) => {
    const levelId = building.level(ctx, { id: "L1", name: "Sample level", elevation: units.mm(0) });
    const questionId = documents.addQuestion(ctx, { id: "rfi-1", number: "RFI-1", text: "Confirm the opening width.", askOf: "Sample reviewer", point: { levelId, position: { x: 0, y: 0 } } });
    const claims = [
      { id: "a-filing", value: 304.8, unit: "mm", anchor: page },
      { id: "b-equivalent", value: 12, unit: "in", anchor: page },
      { id: "c-response", value: 310, unit: "mm", anchor: cell },
      { id: "d-incompatible", value: 310, unit: "W", anchor: cell },
      { id: "e-pending", value: 300, unit: "mm", anchor: { ...page, reading: "ocr_pending" as const } },
      { id: "f-unrelated", value: 950, unit: "mm", anchor: cell },
    ];
    for (const claim of claims) {
      ctx.edit({
        type: "record_determination", determinationId: claim.id, subject: { kind: "model" }, key: "sample.opening_width",
        reasoning: "Sample comparison of the source’s stated width.", privateNote: "private-fixture-only",
        value: claim.value, unit: claim.unit, decidedBy: "Sample reviewer", confidence: "medium",
        inputs: [{ key: "source", evidence: claim.anchor }],
        ...(claim.id !== "f-unrelated" ? { links: [{ target: { kind: "question", id: questionId }, relation: "decided_from" }] } : {}),
        status: claim.anchor.reading === "ocr_pending" ? "draft" : "recorded",
      });
    }
  });
  if (seeded.kind !== "edits") throw new Error("expected editable preview");
  const saved = seeded.batches.reduce((model, batch) => commit(model, batch), EMPTY);
  const original = JSON.stringify(saved);
  const output = await preview(saved, (ctx) => {
    ctx.report("Review", documents.reviewClarificationEvidence(ctx, {
      round: "First clarification",
      questionId: "rfi-1",
      decisionIds: ["a-filing", "b-equivalent", "c-response", "d-incompatible", "e-pending", "f-unrelated"],
      stages: [
        { stage: "filing", recordId: "a-filing", anchor: page },
        { stage: "query", recordId: "e-pending", anchor: page },
        { stage: "response", recordId: "c-response", anchor: cell },
        { stage: "revised_drawing", recordId: "a-filing", anchor: { ...page, digest: digest(pdf.subarray(0, -1)) } },
      ],
    }));
  });
  if (output.kind === "edits") expect(output.batches).toHaveLength(0);
  const value = output.report?.find((row) => row.label === "Review")?.value;
  expect(value).toMatchObject({
    modelRevision: saved.revision, question: { id: "rfi-1", number: "RFI-1", status: "open" },
    stages: [
      { stage: "filing", status: "direct_pin", anchor: page },
      { stage: "query", status: "pending_read", anchor: { reading: "ocr_pending" } },
      { stage: "response", status: "direct_pin", anchor: cell },
      { stage: "revised_drawing", status: "unavailable" },
    ],
    unstaged: ["query", "revised_drawing"],
    unavailableDecisionIds: ["f-unrelated"],
    sourceBytes: "not_opened",
    signatures: "not_checked",
    differences: [
      { leftId: "a-filing", rightId: "c-response", kind: "disagreement" },
      { leftId: "a-filing", rightId: "d-incompatible", kind: "units_uncomparable" },
      { leftId: "b-equivalent", rightId: "c-response", kind: "disagreement" },
      { leftId: "b-equivalent", rightId: "d-incompatible", kind: "units_uncomparable" },
      { leftId: "c-response", rightId: "d-incompatible", kind: "units_uncomparable" },
    ],
  });
  expect(JSON.stringify(value)).not.toContain("private-fixture-only");
  expect(JSON.stringify(saved)).toBe(original);
});
