// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";
import { RECORDED_HITCHES } from "./showcase-trailer-hitch.recorded";
import { showcaseTable } from "./showcase-table";

export const TRAILER_HITCH_SHEET = "sheet-g477-trailer-hitch";
export const TRAILER_HITCH_CHART = "view-g477-angle";
export const TRAILER_JOINTS_CHART = "view-g477-joints";
const ANSWERS = { within_declared_limit: "WITHIN", outside_declared_limit: "OUTSIDE", not_proven: "NOT PROVEN" } as const;
const degrees = (rad: number) => ((rad * 180) / Math.PI).toFixed(2);
/** How far a range reaches from straight, left or right. */
const size = ([lo, hi]: readonly [number, number]) => degrees(Math.max(Math.abs(lo), Math.abs(hi)));
const DASHES = ["dashed", "solid", "dotted", "dash_dot"] as const;

/** One line of a chart and one row of the table: a path at its hitch, or at its second joint. */
const JOINTS = RECORDED_HITCHES.flatMap(({ label, input, secondJoint, hitchVerdict, ...hitch }) => [
  { ...hitch, verdict: hitchVerdict ?? hitch.verdict, label: secondJoint ? `${label}: hitch` : label, input, start: input.initialAngleRad, limit: input.limitRad },
  ...(secondJoint && input.secondJoint ? [{ ...secondJoint, label: `${label}: second joint`, input, start: input.secondJoint.initialAngleRad, limit: input.secondJoint.limitRad }] : []),
]);
/** A chart draws one limit, so the paths are split by theirs. */
const isOriginal = ({ limit }: (typeof JOINTS)[number]) => limit === JOINTS[0]?.limit;
const moves = (segments: (typeof JOINTS)[number]["input"]["segments"]) =>
  segments.map(({ signedLengthM: m, curvaturePerM: k }) => `${Math.abs(m)} m ${m < 0 ? "back" : "forward"}${k ? `, ${1 / Math.abs(k)} m radius` : ""}`).join(", then ");

function chart(viewId: string, name: string, lines: typeof JOINTS): Command {
  const limit = lines[0]?.limit ?? 0;
  return {
    type: "create_view", viewId, name, viewType: "chart",
    props: {
      discipline: "general",
      chart: {
        v: 1, space: "xy", size: { x: 152, y: 92 },
        sources: lines.map(({ upper }, i) => ({
          id: `path-${i + 1}`, source: "table",
          params: { columns: [{ id: "travel", label: "Travel", unit: "m" }, { id: "angle", label: "Angle", unit: "rad" }], rows: upper.map((point) => [...point]) },
        })),
        axes: { x: { label: "Distance traveled, forward or back", unit: "m", min: 0 }, y: { label: "Largest angle", unit: "rad", min: 0 } },
        layers: lines.map(({ label }, i) => ({ id: `angle-${i + 1}`, source: `path-${i + 1}`, mark: "line", fields: { x: "travel", y: "angle" }, label, style: { dash: DASHES[i] ?? "solid", pen: "medium" } })),
        references: [{ id: "limit", axis: "y", at: { value: limit, unit: "rad" }, label: `DECLARED LIMIT ${limit} RAD` }],
      },
    },
  };
}

/** G-477: how far a trailer folds at its hitch, and a wagon at both its joints, along declared paths, from what `checks.trailerHitch` proves. */
export function showcaseTrailerHitchSheet(): Command[] {
  const sheetId = TRAILER_HITCH_SHEET;
  return [
    chart(TRAILER_HITCH_CHART, "Hitch over the axle", JOINTS.filter(isOriginal)),
    chart(TRAILER_JOINTS_CHART, "Hitch set back, and a second joint", JOINTS.filter((joint) => !isOriginal(joint))),
    { type: "create_sheet", sheetId, number: "G-477", name: "BACKING UP A TRAILER", discipline: "general", group: "Coordination", sortOrder: 8477, titleBlock: "ansi_b_mutinybim" },
    { type: "place_viewport", viewportId: "vp-g477-angle", sheetId, viewId: TRAILER_HITCH_CHART, center: { x: 99, y: 76 } },
    { type: "place_viewport", viewportId: "vp-g477-joints", sheetId, viewId: TRAILER_JOINTS_CHART, center: { x: 262, y: 76 } },
    showcaseTable(sheetId, "note-g477-answers", 2.6, 22, 143, 318, "EACH JOINT AGAINST ITS LIMIT", [
      "Path | Moves | Starts at | Largest | Ends at | Limit | Answer",
      ...JOINTS.map(({ label, input, start, limit, rangeRad, endRad, verdict }) =>
        `${label} | ${moves(input.segments)} | ${size(start)}° | ${size(rangeRad)}° | ${size(endRad)}° | ${degrees(limit)}° | ${ANSWERS[verdict]}`),
    ]),
    {
      type: "create_text_note", itemId: "note-g477-trailer-hitch", ownerId: sheetId, at: { x: 22, y: 206 }, width: 318, textSize: 2.6,
      paragraphs: [
        { runs: [{ text: "WHAT THIS SHOWS", bold: true }] },
        { runs: [{ text: "Left: pull a trailer forward and it straightens. Back it up and it folds. The second path ends about where it began, inside the limit, but it passed the limit on the way, so the answer is outside. The third starts exactly at the limit and reads not proven, since nothing separates the two." }] },
        { runs: [{ text: "Right: the same tight turn swings a trailer further when its hitch is 2.2 m behind the towing axle instead of over it. A wagon's front axle steers with its tongue, so it folds at two joints. Backing up, both run away." }] },
        { runs: [{ text: "Hitch to axle is 8 m on the left and 4.5 m in the turn. The wagon's hitch is 1 m behind the towing axle, then 2 m from its front axle, which is 3 m from its rear one. All made up, no maker's. Flat ground, no tire slip. Two fixed axles count as one midway between them only when they carry equal load. Only the angles are checked: not what the trailer sweeps, what it clears or what the hitch can take. Run check-trailer-hitch to replay these answers, or give checks.trailerHitch your own path." }] },
      ],
    },
  ];
}
