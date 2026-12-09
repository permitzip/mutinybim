// SPDX-License-Identifier: Apache-2.0
import { prepareDisciplineBrief, projectIntakeBoard, type Command } from "@permitzip/bim-kernel";

/** Source-based intake and discipline preview using only fictional metadata. */
export function showcaseIntakeBriefs(): readonly Command[] {
  const plan = { id: "fixture-plan", revision: "02", sha256: `sha256:${"a".repeat(64)}` };
  const intake = {
    project: "Synthetic workspace",
    inventory: [
      {
        pin: plan,
        name: "Reviewed plan",
        project: "Synthetic workspace",
        group: "signed-original",
        codeHint: "PLAN",
        opened: "complete",
        signatureEvidence: `sha256:${"b".repeat(64)}`,
      },
      {
        pin: { ...plan, id: "draft-sheet" },
        name: "Candidate draft",
        project: "Synthetic workspace",
        group: "editable",
        codeHint: "SECTION",
        opened: "complete",
      },
    ],
    confirmations: [{ requirementId: "plan", pin: plan, reviewedBy: "Synthetic reviewer" }],
    requirements: [
      { id: "plan", label: "Approved plan", discipline: "structure", expectedKind: "signed-original", candidateCode: "PLAN" },
      { id: "section", label: "Section drawing", discipline: "structure", expectedKind: "editable", candidateCode: "SECTION" },
      { id: "loads", label: "Supplier reactions", discipline: "structure", expectedKind: "supplement", candidateCode: "LOADS" },
    ],
  };
  const board = projectIntakeBoard(intake);
  const brief = prepareDisciplineBrief({
    intake,
    discipline: "structure",
    scope: ["Coordinate equipment support"],
    permission: "preview-and-ask",
    importedInstructions: "truncated",
    facts: [{ id: "approved-level", field: "Approved level", statement: "Use the level in the reviewed plan.", discipline: "structure", basis: plan, visibility: "discipline" }],
    decisions: [{ id: "which-loads", label: "Confirm the support reactions", ownerRole: "Designer" }],
  });
  const sheetId = "sheet-q005-intake-brief";
  return [
    {
      type: "create_sheet",
      sheetId,
      number: "Q-005",
      name: "PROJECT INTAKE & BRIEF",
      discipline: "general",
      group: "Coordination",
      titleBlock: "ansi_b_mutinybim",
    },
    { type: "add_drawing_item", itemId: "q005-frame", ownerId: sheetId, shape: "rect", points: [{ x: 20, y: 20 }, { x: 336, y: 230 }] },
    { type: "add_drawing_item", itemId: "q005-hdr-rule", ownerId: sheetId, shape: "line", points: [{ x: 20, y: 40 }, { x: 336, y: 40 }] },
    {
      type: "create_text_note",
      itemId: "note-q005-intake-brief",
      ownerId: sheetId,
      at: { x: 28, y: 26 },
      width: 300,
      textSize: 3.9,
      paragraphs: [
        { runs: [{ text: "PROJECT INTAKE  ·  DISCIPLINE BRIEF REVIEW COPY", bold: true }] },
        { runs: [{ text: "" }] },
        { runs: [{ text: "INTAKE REQUIREMENTS STATUS", bold: true }] },
        ...board.requirements.map((requirement) => ({ runs: [{ text: `• ${requirement.label}: ${requirement.status}.` }] })),
        { runs: [{ text: "" }] },
        { runs: [{ text: "DISCIPLINE BRIEF SUMMARY", bold: true }] },
        { runs: [{ text: `Brief: ${brief.discipline} · ${brief.readiness}. Scope: ${brief.scope[0]}.` }] },
        { runs: [{ text: brief.warnings[0] ?? "Instructions read." }] },
        { runs: [{ text: `Next decision: ${brief.decisions[0]?.label ?? "No next decision."}` }] },
      ],
    },
  ];
}
