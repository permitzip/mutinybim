// SPDX-License-Identifier: Apache-2.0
import { disciplineBriefMarkdown, prepareDisciplineBrief, projectIntakeBoard, type PortableDisciplineBriefInput } from "../src/coordination/project-intake";

const original = { id: "original", revision: "02", sha256: `sha256:${"a".repeat(64)}` };
const incoming = {
  project: "Synthetic project",
  inventory: [
    { pin: original, name: "Signed plan", project: "Synthetic project", group: "signed-original", codeHint: "A-01", opened: "complete", signatureEvidence: `sha256:${"a".repeat(64)}` },
    { pin: { ...original, id: "editable" }, name: "Editable design", project: "Synthetic project", group: "editable", codeHint: "A-01", opened: "complete" },
    { pin: { ...original, id: "supplement" }, name: "Clarification", project: "Synthetic project", group: "supplement", opened: "truncated" },
    { pin: { ...original, id: "template" }, name: "Reusable design structure", project: "shared-reference", group: "template", opened: "complete" },
    { pin: { ...original, id: "external" }, name: "Foreign synthetic name", project: "Other project", group: "signed-original", codeHint: "A-01", opened: "complete" },
    { pin: { ...original, id: "unknown" }, name: "Unknown input", project: "Synthetic project", group: "undefined", opened: "not-read" },
  ],
  requirements: [
    { id: "plan", label: "Signed plan", discipline: "structure", expectedKind: "signed-original", candidateCode: "a-01", expectedRevision: "02" },
    { id: "section", label: "Missing section", discipline: "structure", expectedKind: "editable", candidateCode: "S-02" },
  ],
  confirmations: [],
} satisfies PortableDisciplineBriefInput["intake"];

test("groups actual received documents and never treats a candidate or empty deliverable as confirmed", () => {
  const result = projectIntakeBoard(incoming);
  expect(result.documents.map((d) => d.category)).toEqual(["signed-original", "editable", "supplement", "template", "out-of-project", "undefined"]);
  expect(JSON.stringify(result)).not.toContain("Foreign synthetic name");
  expect(result.requirements).toMatchObject([
    { status: "candidate", candidates: [original], confirmed: null },
    { status: "missing", candidates: [], confirmed: null },
  ]);
});

test("a stale receipt and truncated read each remain non-confirmed", () => {
  const confirmation = { requirementId: "plan", pin: original, reviewedBy: "Synthetic reviewer" };
  const edited = { ...incoming.inventory[0]!, pin: { ...original, sha256: `sha256:${"b".repeat(64)}` } };
  expect(projectIntakeBoard({ ...incoming, confirmations: [confirmation], inventory: [edited] }).requirements[0]?.status).toBe("stale-review");
  const result = projectIntakeBoard({ ...incoming, confirmations: [confirmation], inventory: [{ ...incoming.inventory[0], opened: "truncated" }] });
  expect(result.requirements[0]?.status).toBe("incomplete-read");
});

test("brief exports reviewed in-scope facts, exact sources and a truncation warning, excluding private and unmatched values", () => {
  const result = prepareDisciplineBrief({
    intake: { ...incoming, confirmations: [{ requirementId: "plan", pin: original, reviewedBy: "Synthetic reviewer" }] },
    discipline: "structure",
    scope: ["Review stair opening"],
    permission: "preview-and-ask",
    facts: [
      { id: "confirmed", field: "Approved opening", statement: "Opening is centred on A-01.", discipline: "structure", basis: original, visibility: "discipline" },
      { id: "unreviewed", field: "Depth", statement: "UNREVIEWED SYNTHETIC VALUE", discipline: "structure", basis: { ...original, revision: "00" }, visibility: "discipline" },
      { id: "private", field: "Notes", statement: "PRIVATE SYNTHETIC NOTE", discipline: "structure", basis: original, visibility: "internal" },
      { id: "other", field: "Notes", statement: "OTHER SYNTHETIC DISCIPLINE", discipline: "civil", basis: original, visibility: "discipline" },
    ],
    decisions: [{ id: "confirm-frame", label: "Confirm frame layout", ownerRole: "Designer" }],
    importedInstructions: "truncated",
  });
  expect(result).toMatchObject({ readiness: "needs-review", permission: "preview-and-ask",
    facts: [{ id: "confirmed" }], missing: [{ id: "section" }], outstandingFacts: [{ id: "unreviewed", field: "Depth" }] });
  const markdown = disciplineBriefMarkdown(result);
  expect(markdown).toContain(original.sha256);
  expect(markdown).toContain("Unseen instructions were not reviewed.");
  expect(markdown).toContain("Confirm frame layout");
  expect(markdown).not.toMatch(/PRIVATE SYNTHETIC|UNREVIEWED SYNTHETIC|OTHER SYNTHETIC/);
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE SYNTHETIC|UNREVIEWED SYNTHETIC|OTHER SYNTHETIC/);
});
