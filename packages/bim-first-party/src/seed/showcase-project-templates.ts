// SPDX-License-Identifier: Apache-2.0
import { instantiateProjectTemplate, sealProjectTemplate, type Command } from "@permitzip/bim-kernel";

/** Real template preview output on a synthetic, unissued review sheet. */
export function showcaseProjectTemplatePlate(): readonly Command[] {
  const template = sealProjectTemplate({
    scope: "reference-template", key: "showcase-structure", revision: "v1", name: "Synthetic workspace structure",
    methodRefs: [],
    phases: [{ id: "design", number: "01", name: "Design" }],
    disciplines: [{ id: "survey", name: "Survey", optional: true }, { id: "structure", name: "Structure", optional: false }],
    folders: [
      { id: "survey", path: "01-survey", phaseId: "design", disciplineId: "survey" },
      { id: "structure", path: "02-structure", phaseId: "design", disciplineId: "structure" },
    ],
    deliverables: [
      { id: "survey", number: "D-01", phaseId: "design", disciplineId: "survey", folderId: "survey", kind: "report", review: "required" },
      { id: "structure", number: "D-02", phaseId: "design", disciplineId: "structure", folderId: "structure", kind: "drawing", review: "independent" },
    ],
    policy: { originalHandling: "link-original", modelWrites: "preview-and-approve", publishing: "manual-approval", draftDistribution: "by-audience" },
  });
  const a = instantiateProjectTemplate({ template, projectId: "sample-a", enableOptional: [] });
  const b = instantiateProjectTemplate({ template, projectId: "sample-b", enableOptional: ["survey"] });
  return [
    { type: "create_sheet", sheetId: "sheet-q001-project-template", number: "Q-001", name: "PROJECT REFERENCE TEMPLATE",
      discipline: "general", group: "Coordination" },
    { type: "create_text_note", itemId: "note-q001-project-template", ownerId: "sheet-q001-project-template", at: { x: 41, y: 52 }, width: 625,
      paragraphs: [
        { runs: [{ text: "PROJECT TEMPLATE · SYNTHETIC", bold: true }] },
        { runs: [{ text: `Survey off: ${a.deliverables.map((item) => `${item.number} ${item.state}`).join(", ")}.` }] },
        { runs: [{ text: `Survey on: ${b.deliverables.map((item) => `${item.number} ${item.state}`).join(", ")}.` }] },
        { runs: [{ text: `Live evidence copied: ${a.liveEvidence.length}. Project values copied: ${Object.keys(a.values).length}.` }] },
        { runs: [{ text: "Template previews are read-only. Scaffolding creates new folders only after an explicit command." }] },
      ],
    },
  ];
}
