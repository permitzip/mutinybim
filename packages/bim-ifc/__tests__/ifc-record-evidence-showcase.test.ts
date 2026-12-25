/**
 * @jest-environment node
 *
 * Showcase G-930 names four records and the state an IFC export reports for each. Export the Showcase with those
 * IDs and hold the sheet's table to the writer's answer, so the sheet can't drift from what a script gets back.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { exportIfc, readStep } from "../src";
import { IFC_RECORD_EVIDENCE_ROWS, IFC_RECORD_EVIDENCE_SHOWCASE_SHEET } from "../../bim-first-party/src/seed/showcase-ifc-record-evidence";

const PROJECT = { id: "5c1e9a2b-7d40-4f63-9b18-2e6a4c8d0f71", name: "Showcase record evidence" };

test("the G-930 table says what the IFC writer reports for each record on the Showcase", () => {
  const model = createShowcaseDemoModel("showcase-g930");
  expect(model.elements[IFC_RECORD_EVIDENCE_SHOWCASE_SHEET]?.kind).toBe("sheet");
  const ids = IFC_RECORD_EVIDENCE_ROWS.map((r) => r.id);
  const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-23T00:00:00", recordEvidenceIds: ids });
  const evidence = out.report.recordEvidence;
  expect(evidence).toMatchObject({ modelId: model.modelId, revision: model.revision });
  expect(evidence?.rows.map((r) => [r.id, r.state])).toEqual(IFC_RECORD_EVIDENCE_ROWS.map((r) => [r.id, r.state]));
  const wall = evidence?.rows[0];
  if (wall?.state !== "checked") throw new Error("expected the wall to be checked");
  expect(wall.globalId).toBe(out.report.globalIds["w-l1-core"]);
  const written = [...readStep(out.text).entities.values()].filter((e) => e.args[0]?.kind === "string" && e.args[0].value === wall.globalId);
  expect(written.map((e) => e.type)).toEqual([expect.stringMatching(/^IFCWALL/)]);
});
