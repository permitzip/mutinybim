/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase sheet G-942 shows what checks.assemblyFireEvidence reads on the seeded model. This runs the
 * fire-evidence example on the Showcase and fails when the sheet's table, or the example's rows, drift apart.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  FIRE_EVIDENCE_DIGEST, FIRE_EVIDENCE_ROWS, FIRE_EVIDENCE_SHEET, FIRE_EVIDENCE_TABLE, FIRE_EVIDENCE_UNDERLAY, fireEvidenceTableRows,
} from "@permitzip/bim-first-party/seed";
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import { runScript, sliceModel, type AssemblyFireEvidenceReport } from "../src";
import fireEvidence from "../examples/fire-evidence";

installFirstPartyAddOns();
const showcase = withShowcaseFixture();

it("G-942's table is what the fire-evidence example reads on the Showcase", async () => {
  const model = showcase();
  const page = model.elements[FIRE_EVIDENCE_UNDERLAY];
  expect(page?.kind === "drawing_underlay" ? page.source.sourceDigest : null).toBe(FIRE_EVIDENCE_DIGEST);
  expect(model.elements[FIRE_EVIDENCE_SHEET]?.kind).toBe("sheet");
  const table = model.elements[FIRE_EVIDENCE_TABLE];
  if (table?.kind !== "view") throw new Error("G-942 needs its table");
  const before = JSON.stringify(model.elements);
  const out = await runScript(fireEvidence, { slice: sliceModel(model, fireEvidence.manifest.reads, [], []), values: {}, scriptHash: "sha256:g942" });
  if (out.kind !== "edits") throw new Error("expected a read-only report");
  expect(out.steps).toBe(0);
  const report = out.report?.find((r) => r.label === "Full fire evidence report")?.value as AssemblyFireEvidenceReport | undefined;
  if (!report) throw new Error("expected the full report");
  expect(report.rows.map((r) => r.id)).toEqual(FIRE_EVIDENCE_ROWS.map((r) => r.id));
  expect(report.rows.map((r) => [r.id, r.state, r.requirement?.basis.status, r.evidence.map((e) => e.source.status)])).toEqual([
    ["W-1", "unverified", "pinned", ["stale"]],
    ["W-R1", "unverified", "pinned", []],
    ["F-2", "unverified", "missing", []],
  ]);
  // Nothing on the east parapet, its roof or the Level 2 floor carries a fire rating in the model yet.
  expect(report.rows.flatMap((r) => r.participants.map((p) => p.modelValue))).toEqual([null, null, null, null]);
  const props = (table as { props?: { scheduleV2?: { source?: { rows?: unknown } } } }).props;
  expect(props?.scheduleV2?.source?.rows).toEqual(fireEvidenceTableRows(report.rows));
  expect(JSON.stringify(model.elements)).toBe(before);
});
