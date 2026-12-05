/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { resolve } from "node:path";
import {
  asElementId, asRevision, decideCoordinationItem, DEFAULT_SETTINGS, trackCoordinationItem,
  type CoordinationInput, type DrawingRevisionPin,
} from "@permitzip/bim-kernel";
import { KIT_EXAMPLE_SOURCES } from "@permitzip/bim-script";
import { runScriptThroughCoreTools } from "../src/examples";

it("creates an example handoff scope and portable ledger through the existing core script tools", async () => {
  const result = await runScriptThroughCoreTools({ modelId: "coordination-review-example", revision: asRevision(0),
    settings: DEFAULT_SETTINGS, elements: {}, connections: [] }, KIT_EXAMPLE_SOURCES["coordination-review"]!, {
    repoRoot: resolve(__dirname, "../../.."), apply: true,
  });
  expect(result).toMatchObject({ ok: true, stage: "bim_apply_output" });
  expect(result.preview?.report).toEqual(expect.arrayContaining([
    { label: "Review scope only", value: expect.objectContaining({ kind: "handoff_review_scope", targetDiscipline: "mechanical", approvalRequired: true,
      sheets: [expect.objectContaining({ number: "A-101" }), expect.objectContaining({ number: "M-301" })] }) },
    { label: "Unsigned source-to-decision ledger", value: expect.objectContaining({ schema: "source-reconciliation/v1",
      rounds: [expect.objectContaining({ id: "sample-round-1", missingStages: [], decisions: [expect.objectContaining({ value: 1000, signature: "not_signed" })] })] }) },
  ]));
  expect(Object.values(result.model.elements).filter((el) => el.kind === "sheet")).toHaveLength(2);
  expect(Object.values(result.model.elements).filter((el) => el.kind === "question")).toHaveLength(1);
}, 120_000);

it("reads a real accepted register item across the script realm without changing its schedule", async () => {
  const modelId = "coordination-register-preview";
  const frame = { modelId, levelId: "level-1" };
  const before: DrawingRevisionPin = {
    frame, receiptId: "receipt-01", coordinateSetupId: "setup-01",
    source: { key: "structure-plan", revision: "01", digest: `sha256:${"a".repeat(64)}`, format: "dxf" },
  };
  const after: DrawingRevisionPin = { ...before, receiptId: "receipt-02", coordinateSetupId: "setup-02",
    source: { ...before.source, revision: "02", digest: `sha256:${"b".repeat(64)}` } };
  const host = { modelId, lineageId: "main", elementId: asElementId("wall") };
  const current: CoordinationInput[] = [{ kind: "element", ...host, modelRevision: 7, elementVersion: 4 }, { kind: "drawing", pin: before }];
  const future: CoordinationInput[] = [current[0]!, { kind: "drawing", pin: after }];
  const proposed = trackCoordinationItem({ kind: "opening", id: "opening-proof", title: "Opening for review", ownerId: "coordinator",
    discipline: "structure", location: { ...frame, atMm: { x: 5, y: 7, z: 0 } }, inputs: current,
    opening: { mark: "O-01", host, profile: { kind: "circle", diameterMm: 25 } } });
  const accepted = decideCoordinationItem(proposed, { kind: "accepted", expectedBasisId: proposed.basisId, expectedVersion: proposed.version,
    decidedBy: "Reviewer", decidedAt: "2027-01-19T10:00:00Z", note: "Reviewed fictional opening." }, current);
  const payload = JSON.stringify(JSON.stringify({ items: [accepted], current, future }));
  const source = `
    import { defineScript, documents } from "@permitzip/bim-script";
    export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) {
      const { items, current, future } = JSON.parse(${payload});
      ctx.report("Impact", documents.coordinationRegisterImpact(items, current, future));
      ctx.report("Current schedule", documents.coordinatedOpenings(items, current));
    } });
  `;
  const start = { modelId, revision: asRevision(0), settings: DEFAULT_SETTINGS, elements: {}, connections: [] };
  const result = await runScriptThroughCoreTools(start, source, { repoRoot: resolve(__dirname, "../../.."), apply: false });
  expect(result.preview).toMatchObject({
    status: "reported",
    report: [
      { label: "Impact", value: { scheduleWouldExclude: [{ openingMark: "O-01", current: "accepted", afterReplacement: "stale" }] } },
      { label: "Current schedule", value: [{ mark: "O-01" }] },
    ],
  });
  expect(result.preview?.apply_with).toBeUndefined();
  expect(result.model).toEqual(start);
}, 120_000);
