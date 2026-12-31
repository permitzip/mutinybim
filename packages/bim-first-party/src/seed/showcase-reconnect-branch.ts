// SPDX-License-Identifier: Apache-2.0
import { measuredRuns, nominalDnText, planBranchReconnect, type Command, type ModelState } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
const STACK_IN = 4, BRANCH_IN = 2;
const TOP_FT = 10, LOWERED_FT = 7, REJOINED_FT = 2;
const pipeName = (inches: number) => `NPS ${inches} (${nominalDnText(inches * IN)})`;
// Far outside the campus, clear of the other demonstration corners.
const X0 = 800_000;
const Y0 = 720_000;

export const RECONNECT_BRANCH_SYSTEM = "sys-p171-sanitary";
export const RECONNECT_BRANCH_SHEET = "sheet-p171";
export const RECONNECT_BRANCH_SECTION = "view-p171-reconnect-branch";
/** A stands as drawn; B's top branch was lowered on its stack; C's was joined to the stack beside it. */
export const RECONNECT_BRANCH_SETS = [["p171-a", 0], ["p171-b", 24], ["p171-c", 48]] as const;

const pipe = { type: "route_run" as const, levelId: "L1", domain: "pipe" as const, system: { id: RECONNECT_BRANCH_SYSTEM, kind: "sanitary" as const, name: "Sanitary (P-171 demo)" } };
const pvc = (nominalIn: number) => ({ shape: "pipe" as const, nominalMm: nominalIn * IN, material: "pvc" as const });

// The stacks stop below Level 2 (12'-6"), so none is split at that floor. The right ones start above 2 ft, so C's branch passes under the one it left.
/** P-171 (#379): three alike pairs of stacks, each first stack with two graded branches. Synthetic, on their own system. */
export function showcaseReconnectBranchRuns(): readonly Command[] {
  return RECONNECT_BRANCH_SETS.flatMap(([set, east]): Command[] => {
    const x = X0 + east * FT;
    const stack = (id: string, at: number, foot: number): Command => ({ ...pipe, idPrefix: id, size: pvc(STACK_IN), elevationMm: foot * FT, points: [{ ...pt(at, Y0), elevationMm: foot * FT }, { ...pt(at, Y0), elevationMm: 12 * FT }] });
    const branch = (id: string, height: number): Command => ({ ...pipe, idPrefix: id, size: pvc(BRANCH_IN), elevationMm: height * FT, points: [pt(x + 5 * FT, Y0), pt(x + 15 * FT, Y0)], from: { kind: "run_branch", segmentId: `${set}-st1-s1` } });
    return [stack(`${set}-st1`, x + 5 * FT, 3), stack(`${set}-st2`, x, 1), branch(`${set}-top`, TOP_FT), branch(`${set}-low`, 4)];
  });
}

/** What `routes.reconnectBranch` sends: B's top branch down to 7 ft on its stack; C's low one over to the other stack at 2 ft. */
export function showcaseReconnectBranch(model: ModelState): readonly Command[] {
  return ([["p171-b-top-s1", "p171-b-st1-s1", LOWERED_FT], ["p171-c-low-s1", "p171-c-st2-s1", REJOINED_FT]] as const).flatMap(([branch, into, feet]) => {
    const plan = planBranchReconnect(model, { branch, into, heightMm: feet * FT, idPrefix: `${branch.slice(0, -3)}-join` });
    if ("refusal" in plan) throw new Error(`showcase: P-171 refused: ${plan.refusal}`);
    return plan.commands;
  });
}

export function showcaseReconnectBranchSheet(model: ModelState): readonly Command[] {
  const groupId = "group-p171-reconnect-branch";
  const ids = Object.values(model.elements).filter((el) => (el.kind === "run_segment" || el.kind === "run_fitting") && el.systemId === RECONNECT_BRANCH_SYSTEM).map((el) => el.id);
  return [
    { type: "create_group", groupId, name: "P-171 Branch Moved, Pieces Kept", description: "Three pairs of sanitary stacks, two with a branch moved; shown only on P-171.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view", viewId: RECONNECT_BRANCH_SECTION, name: "A as drawn (left), B lowered (middle), C on the other stack (right)", viewType: "section",
      crop: { min: pt(0, 0), max: pt(68 * FT, 13 * FT) },
      props: { discipline: "plumbing", scale: 48, groupDisplay: { [groupId]: "show" }, section: { start: pt(X0 - 2 * FT, Y0 - 3 * FT), end: pt(X0 + 66 * FT, Y0 - 3 * FT), depthMm: 8 * FT, direction: 1 } },
    },
    { type: "create_sheet", sheetId: RECONNECT_BRANCH_SHEET, number: "P-171", name: "BRANCH MOVED ON ITS STACK", discipline: "plumbing", group: "Plumbing", sortOrder: 671 },
    { type: "place_viewport", viewportId: "vp-p171-reconnect-branch", sheetId: RECONNECT_BRANCH_SHEET, viewId: RECONNECT_BRANCH_SECTION, center: { x: 330, y: 340 }, scale: 48 },
    {
      type: "create_text_note", itemId: "note-p171-reconnect-branch", ownerId: RECONNECT_BRANCH_SHEET, at: { x: 45, y: 55 }, width: 520,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: MOVE A BRANCH ON ITS STACK WITHOUT REDRAWING IT (SECTION BELOW)", bold: true }] },
        { runs: [{ text: `Three pairs of ${pipeName(STACK_IN)} stacks, each with two ${pipeName(BRANCH_IN)} graded branches on the right stack. A stands as drawn.` }] },
        { runs: measuredRuns`B: routes.reconnectBranch lowered the top branch from ${TOP_FT * FT} to ${LOWERED_FT * FT}. It kept the pipe and takeoff. The low branch stayed in place.` },
        { runs: measuredRuns`C: the low branch now joins the left stack at ${REJOINED_FT * FT}, passing under the one it left. The same pipe was extended. Only the takeoff is new.` },
      ],
    },
  ];
}
