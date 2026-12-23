// SPDX-License-Identifier: Apache-2.0
import { unitSystemOf, type ModelState } from "@permitzip/bim-kernel";
import type { BlockDependencyDef } from "@permitzip/bim-pack/runtime";
import type { CalcSheetBuildRequest, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { printableCalcText } from "../calc-words";
import { floorFramingOf } from "./floor-framing-from-model";
import { floorCutList, floorSchedule } from "./floor-framing-members";
import { isFloorFraming } from "./floor-framing-settings";

/**
 * `struct.floor_framing_schedule` as a live block about a floor framing set:
 * its member schedule by role and size, its cut list, its openings and what
 * the framing reports. Worked out from the framing on every read, so the
 * sheet follows the floor. It sizes nothing.
 */

export const FLOOR_FRAMING_SHEET_ID = "struct.floor_framing_schedule";

const ftIn = (mm: number): string => {
  const inches = Math.round((mm / 25.4) * 8) / 8;
  const ft = Math.floor(inches / 12);
  const rest = inches - ft * 12;
  return `${ft}'-${Number.isInteger(rest) ? rest : rest.toFixed(3).replace(/0+$/, "")}"`;
};

export function floorFramingSheetSpec(model: ModelState, request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const el = request.subjectId ? model.elements[request.subjectId] : undefined;
  if (!el || !isFloorFraming(el)) return { refused: "Pick a floor framing set for this block." };
  const read = floorFramingOf(model.elements, el, unitSystemOf(model));
  if (!read) return { refused: "Pick a floor framing set for this block." };
  if (read.duplicateOf) return { refused: `${el.id} duplicates floor framing set ${read.duplicateOf} on the same floor and frames nothing.` };
  const schedule = floorSchedule(read.members);
  const cuts = floorCutList(read.members);
  const state = read.complete ? (read.stale ? "SAVED AND STALE: save it again" : read.saved ? "saved as parts" : "derived from the floor") : "INCOMPLETE: not every joist is framed";
  return {
    template: FLOOR_FRAMING_SHEET_ID,
    title: `Floor framing ${el.id}${read.floorId ? ` of ${read.floorId}` : ""}: ${state}`,
    inputs: [
      { key: "members", label: "Members", unit: "1", bind: { from: "typed", value: read.members.length }, basis: "worked out from the floor, its holes and the stated supports" },
      { key: "pieces", label: "Pieces to cut", unit: "1", bind: { from: "typed", value: cuts.reduce((a, c) => a + c.count, 0) }, basis: "one per ply" },
    ],
    lookups: [], steps: [], checks: [],
    citations: [{ section: "Framing layout only", note: "Nothing on this schedule is sized or checked for strength. Member designs are separate blocks, each needing licensed review." }],
    sections: [
      { title: "Member schedule", headers: ["Role", "Size", "Count", "Total length"], rows: schedule.map((r) => [r.role.replace("_", " "), r.size, String(r.count), ftIn(r.totalLengthMm)]) },
      { title: "Cut list (to the nearest 1/8 in.)", headers: ["Size", "Role", "Length", "Count"], rows: cuts.map((c) => [c.size, c.role.replace("_", " "), ftIn(c.lengthMm), String(c.count)]) },
      { title: "Openings", headers: ["Hole", "Header plies", "Trimmer plies"], rows: read.openings.map((o) => [o.id, String(o.headerPlies), String(o.trimmerPlies)]) },
      ...(read.findings.length ? [{ title: "Reported by the framing", headers: ["Severity", "Finding"], rows: read.findings.slice(0, 30).map((f) => [f.severity, printableCalcText(f.message)]) }] : []),
    ],
    result: { key: "members", label: "Framing members (layout only; not designed)" },
  };
}

export const FLOOR_FRAMING_SHEET: CalcSheetTemplateRow = {
  id: FLOOR_FRAMING_SHEET_ID,
  label: "Wood floor framing schedule and cut list (layout, not a design)",
  discipline: "structure",
  subjectKinds: ["component"],
  build: (model, request) => floorFramingSheetSpec(model, request),
};

/** The schedule follows the floor, its supports, the girders' posts and the framing's settings. */
export const FLOOR_FRAMING_BLOCK_DEPENDENCY: BlockDependencyDef = {
  id: FLOOR_FRAMING_SHEET_ID,
  collect(elements, id, out) {
    const el = elements[id];
    if (!el || !isFloorFraming(el)) return false;
    out.add(el.id);
    for (const dep of floorFramingOf(elements, el)?.dependsOn ?? []) if (elements[dep]) out.add(elements[dep].id);
    return true;
  },
};
