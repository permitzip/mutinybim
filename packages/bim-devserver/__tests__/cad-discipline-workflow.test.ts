/** @jest-environment node */
import { execFileSync } from "node:child_process";
import path from "node:path";

it("carries a real saved drawing pair through replacement, accepted opening schedule, narrowed handoff and a dated federation", () => {
  const cwd = path.resolve(__dirname, "../../..");
  const stdout = execFileSync(process.execPath, ["--import", "tsx", "packages/bim-devserver/__tests__/cad-discipline-workflow.proof.mts"], {
    cwd, encoding: "utf8", timeout: 125_000,
  });
  expect(JSON.parse(stdout.trim().split("\n").at(-1)!)).toMatchObject({
    sourceUnchanged: true,
    reviewedNotApplied: true,
    revisedUnderlays: 2,
    retainedUnderlays: 2,
    impacts: ["bearing-wall", "service-point"],
    acceptedOpenings: 1,
    previewedAffectedOpening: "OPEN-01",
    rejectedChangedPdf: true,
    independentSharedGridsMatch: true,
    approvedArchiveVerified: true,
    handoffPages: 1,
    handoffBytesMatch: true,
    retainedParent: true,
    plannedCount: 1,
    observedCount: 1,
  });
}, 130_000);
