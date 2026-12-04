// SPDX-License-Identifier: Apache-2.0
import { exportProjectReference, instantiateProjectTemplate, sealProjectTemplate, type ProjectReferenceTemplate } from "../src/coordination/project-template";

export const structure: ProjectReferenceTemplate = {
  scope: "reference-template", key: "clinic-reference", revision: "v1", name: "Synthetic project structure",
  methodRefs: [{ scope: "shared-method", key: "shared-review", revision: "v3", sha256: `sha256:${"a".repeat(64)}` }],
  phases: [{ id: "design", name: "Design", number: "01" }],
  disciplines: [{ id: "architecture", name: "Architecture", optional: false }, { id: "survey", name: "Survey", optional: true },
    { id: "structure", name: "Structure", optional: false }],
  folders: [
    { id: "design", path: "01-design", phaseId: "design", disciplineId: null },
    { id: "architecture", path: "01-design/01-architecture", phaseId: "design", disciplineId: "architecture" },
    { id: "survey", path: "01-design/02-survey", phaseId: "design", disciplineId: "survey" },
    { id: "structure", path: "01-design/03-structure", phaseId: "design", disciplineId: "structure" },
  ],
  deliverables: [
    { id: "plan", number: "A-101", phaseId: "design", disciplineId: "architecture", folderId: "architecture", kind: "drawing", review: "required" },
    { id: "survey", number: "S-201", phaseId: "design", disciplineId: "survey", folderId: "survey", kind: "report", review: "required" },
    { id: "structure", number: "S-301", phaseId: "design", disciplineId: "structure", folderId: "structure", kind: "calculation", review: "independent" },
  ],
  policy: { originalHandling: "retain-immutable-copy", modelWrites: "preview-and-approve", publishing: "manual-approval", draftDistribution: "by-audience" },
};

test("instantiates two projects with stable numbering and an explicit reserved hole", () => {
  const reference = sealProjectTemplate(structure);
  const left = instantiateProjectTemplate({ template: reference, projectId: "left", enableOptional: [] });
  const right = instantiateProjectTemplate({ template: reference, projectId: "right", enableOptional: ["survey"] });
  expect(left.deliverables.map((item) => item.number)).toEqual(right.deliverables.map((item) => item.number));
  expect(left.deliverables.map((item) => item.state)).toEqual(["expected", "reserved-disabled", "expected"]);
  expect(right.deliverables.map((item) => item.state)).toEqual(["expected", "expected", "expected"]);
  expect(left.folders.map((folder) => folder.id)).toEqual(["design", "architecture", "structure"]);
  expect(right.folders.map((folder) => folder.id)).toEqual(["design", "architecture", "survey", "structure"]);
});

test("exports only the retained reference methods and never imports the previous live project's data", () => {
  const reference = sealProjectTemplate(structure);
  const previous = { scope: "project-workspace/v1", referenceTemplate: reference, projectId: "previous",
    history: ["fixture-user-decided"], liveEvidence: [{ id: "previous-photo" }],
    values: { client: "fictional-client-sensitive", notes: "private-fake-note" },
    geometry: { polygon: "fixture-polygon" }, credentials: { token: "fixture-token-value" } };
  const next = instantiateProjectTemplate({ template: exportProjectReference(previous), projectId: "new", enableOptional: [] });
  expect(next.referenceTemplate).toEqual(reference);
  expect(next).toMatchObject({ scope: "project-workspace/v1", projectId: "new", values: {}, liveEvidence: [], history: [] });
  expect(JSON.stringify(next)).not.toMatch(/fictional-client-sensitive|fixture-token-value|previous-photo|private-fake-note|fixture-polygon|fixture-user-decided/);
  expect(() => sealProjectTemplate({ ...structure, credentials: previous.credentials })).toThrow();
  expect(() => sealProjectTemplate({ ...structure, methodRefs: [{ ...structure.methodRefs[0], scope: "live-project-evidence" }] })).toThrow();
});

test("refuses drift in persisted template bytes and requires a declared destination for each deliverable", () => {
  const reference = sealProjectTemplate(structure);
  expect(() => instantiateProjectTemplate({ template: { ...reference, template: { ...structure, name: "other name" } }, projectId: "next", enableOptional: [] })).toThrow(/no longer matches/);
  expect(() => sealProjectTemplate({ ...structure, folders: structure.folders.filter((folder) => folder.id !== "design") })).toThrow(/declared ancestors/);
  expect(() => sealProjectTemplate({ ...structure, deliverables: [{ ...structure.deliverables[0], folderId: "survey" }] })).toThrow(/declared phase and discipline/);
  expect(() => instantiateProjectTemplate({ template: reference, projectId: "next", enableOptional: ["structure"] })).toThrow(/optional disciplines/);
});
