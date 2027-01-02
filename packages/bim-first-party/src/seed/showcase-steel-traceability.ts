// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { framePackage, readIdentityMap, saveFabricationJob, type FramePackage, type IdentityMap, type IdentityThing } from "@permitzip/bim-pack-structural";
import { z } from "zod";
import { SHEAR_PLATE_GROUP, SHEAR_PLATE_IDS } from "./showcase-shear-plate-fabrication";
import { STEEL_FRAME_JOB } from "./showcase-steel-frame-fabrication";

/**
 * S-548: the S-545 beam followed into its fabrication files. Nothing on the sheet is typed in: the seed makes the files
 * of that beam and its two columns as revision A, makes them again as revision B from A's record with a thicker end
 * plate, and fills the tables from B's identity map and record. They say what those files held when the Showcase was made.
 *
 * No issue is kept in the model and no GlobalId is printed: both come from the model's own ID, so a copy of the Showcase
 * would carry another project's. The job is kept, so a script can make the same files and follow them live.
 */
export const STEEL_TRACE_SHEET = "sheet-s548";
export const STEEL_TRACE_JOB_NAME = "S-548 traced beam";
const BEAM = SHEAR_PLATE_IDS.beam, MEMBERS: readonly string[] = [BEAM, SHEAR_PLATE_IDS.start, SHEAR_PLATE_IDS.end], IN = 25.4;
type Request = Readonly<Record<string, unknown>>;

/** The beam's end plates, as S-546 states them, with the plate thickness of one issue. */
function request(plateIn: number): Request & { readonly members: readonly string[] } {
  const frame = STEEL_FRAME_JOB.request as Request, designs = frame["specifications"] as Readonly<Record<string, Request>>;
  return {
    members: MEMBERS, columnBases: "not_in_this_job", fabricator: frame["fabricator"], specifications: { "END PLATE": { ...designs["END PLATE"], plateThickness: plateIn * IN } },
    joints: (["start", "end"] as const).map((end) => ({ beam: BEAM, end, specification: "END PLATE" })),
  };
}

const ISSUES = [{ plate: 0.5, revision: "A", date: "2026-12-30", note: "First issue" }, { plate: 0.625, revision: "B", date: "2026-12-31", note: "End plate 5/8 in" }] as const;
const text = (made: FramePackage, end: string): string => String(made.files.find((f) => f.name.endsWith(end))?.data);
const parsed = (json: string): unknown => JSON.parse(json);
/** What the revision table takes from a job record the export has just written. */
const ISSUED_RECORD = z.looseObject({
  revisions: z.array(z.looseObject({ revision: z.string(), date: z.string(), note: z.string() })),
  sheets: z.array(z.looseObject({ number: z.string(), rev: z.string() })),
});
type IssuedRecord = z.output<typeof ISSUED_RECORD>;
function issue(model: ModelState, { plate, revision, date, note }: (typeof ISSUES)[number], previous?: unknown): FramePackage {
  const made = withModelStatePacks(model, () => framePackage(model, { ...request(plate), output: "complete_job", issue: { revision, date, note }, ...(previous ? { previous } : {}) }, { timeStamp: `${date}T00:00:00Z` }));
  if ("problems" in made) throw new Error(`S-548: ${made.problems.join(". ")}`);
  return made;
}

/** The edit that keeps the job as revision B has it. */
export const showcaseSteelTraceJob = (): ReturnType<typeof saveFabricationJob> => saveFabricationJob(STEEL_TRACE_JOB_NAME, request(ISSUES[1].plate));

/** Both issues, and the identity map and job record of the second. */
export function showcaseSteelTraceRecords(model: ModelState): { readonly map: IdentityMap; readonly record: IssuedRecord } {
  const a = issue(model, ISSUES[0]), b = issue(model, ISSUES[1], parsed(text(a, "job-record.json"))), map = readIdentityMap(text(b, "identity-map.json"));
  if ("problems" in map) throw new Error(`S-548: ${map.problems.join(". ")}`);
  const record = ISSUED_RECORD.safeParse(parsed(text(b, "job-record.json")));
  if (!record.success) throw new Error("S-548: the job record of revision B cannot be read");
  return { map, record: record.data };
}
/** The beam, its assembly, its plates, and the first bolt, hole and weld of each connection. The rest are alike. */
function followed(map: IdentityMap): readonly IdentityThing[] {
  const joints = new Set([`${BEAM}:start`, `${BEAM}:end`]), seen = new Set<string>();
  return map.things.filter((t) => {
    if (t.id === BEAM || t.id === `${BEAM}/assembly`) return true;
    if (t.connection === null || !joints.has(t.connection)) return false;
    if (t.kind === "plate" || t.ifc?.entity === "IFCPLATE") return true;
    const first = `${t.connection} ${t.ifc?.entity}`;
    return !seen.has(first) && !!seen.add(first);
  });
}

const table = (viewId: string, name: string, columns: readonly (readonly [string, string, number])[], rows: readonly Readonly<Record<string, string>>[], footerNotes: readonly string[]): Command => {
  const scheduleV2: ScheduleDefinitionV2 = {
    name, source: { kind: "static", columns: columns.map(([key, label, widthMm]) => ({ key, label, widthMm })), rows },
    columns: columns.map(([key, heading, widthMm]) => ({ id: key, kind: "field" as const, path: key, heading, widthMm })),
    filters: [], sort: [], groups: [], grandTotals: false, itemize: true, presentation: { kind: "list" }, display: { textSizeMm: 2.2, emptyText: "NONE" }, footerNotes: [...footerNotes],
  };
  return { type: "create_view", viewId, name, viewType: "schedule", props: { discipline: "structure", scheduleV2 } };
};
/** The table prints in capitals, so a piece drawing (b1) and an assembly drawing (B1) are named apart. */
const drawing = (number: string): string => (number.startsWith("E-") ? number : `${number === number.toUpperCase() ? "ASSEMBLY" : "PIECE"} ${number}`);
const short = (v: readonly string[], most = 4): string => (v.length > most ? `${v.slice(0, most).join(", ")} +${v.length - most}` : v.join(", "));

/** The steel the tables follow, drawn live from the model, each member with its mark. */
function source(model: ModelState): readonly Command[] {
  const beam = model.elements[BEAM as keyof ModelState["elements"]], placement = beam && "placement" in beam ? beam.placement : undefined;
  if (placement?.kind !== "line") throw new Error("S-548: the S-545 beam is not in the model");
  const FT = 304.8, { start, end } = placement, view = "view-s548-source", at = (x: number, y: number) => ({ x: x * FT, y: y * FT });
  const tag = (elementId: string, x: number, y: number): Command => ({ type: "add_drawing_item", itemId: `tag-${view}-${elementId}`, ownerId: view, shape: "tag", points: [at(x, y)], tag: { elementId, template: "mark", leader: false, mask: true } });
  return [
    {
      type: "create_view", viewId: view, name: "The members the tables follow", viewType: "section", crop: { min: at(0, -1), max: at(26, 16) },
      props: { scale: 24, discipline: "structure", detailLevel: "fine", groupDisplay: { [SHEAR_PLATE_GROUP]: "show" }, section: { start: { x: start.x - 3 * FT, y: start.y - 2 * FT }, end: { x: end.x + 3 * FT, y: end.y - 2 * FT }, depthMm: 4 * FT, direction: 1, showInDisciplines: [] } },
    },
    tag(SHEAR_PLATE_IDS.start, 3, 15), tag(SHEAR_PLATE_IDS.beam, 13, 13.5), tag(SHEAR_PLATE_IDS.end, 23, 15),
  ];
}

/** The three tables, the elevation and the note. Run after `showcaseSteelTraceJob`. */
export function showcaseSteelTraceSheet(model: ModelState): readonly Command[] {
  const { map, record } = showcaseSteelTraceRecords(model), things = followed(map), ids = new Set(things.map((t) => t.id));
  const parts = things.map((t) => ({ id: t.id, kind: t.kind, from: short(t.elements.length ? t.elements : [BEAM], 2), mark: t.mark ?? "", sheets: short(t.drawings.map(drawing), 3), entity: t.ifc?.entity ?? "" }));
  const relations = map.relations.filter((r) => [r.relating, r.related, ...r.by].some((id) => ids.has(id))).map((r) => ({ kind: r.kind, relating: r.relating, related: r.related }));
  // Every time each drawing was given out, as the record of revision B lists them.
  const revisions = record.revisions.map((r) => ({ revision: r.revision, date: r.date, note: r.note, sheets: short(record.sheets.filter((s) => s.rev === r.revision).map((s) => drawing(s.number)), 12) }));
  return [
    table("view-s548-parts", "BEAM SP-B1: SOURCE TO FABRICATION (IDENTITY MAP, REVISION B)", [["id", "MUTINY ID", 52], ["kind", "KIND", 24], ["from", "MODEL ELEMENTS", 38], ["mark", "MARK", 14], ["sheets", "DRAWINGS", 52], ["entity", "IFC CLASS", 50]], parts,
      ["One bolt, hole and weld of each connection is listed. identity-map.json in the export has them all.", "Marks and drawing numbers are provisional and can change. The Mutiny ID does not."]),
    table("view-s548-relations", "IFC RELATIONSHIPS OF THAT ASSEMBLY", [["kind", "KIND", 30], ["relating", "RELATING", 55], ["related", "RELATED", 55]], relations, []),
    table("view-s548-issues", "DRAWINGS GIVEN OUT AT EACH REVISION", [["revision", "REV", 12], ["date", "DATE", 22], ["note", "NOTE", 38], ["sheets", "DRAWINGS NEW OR CHANGED", 140]], revisions,
      ["A drawing that did not change keeps the revision it had."]),
    ...source(model),
    { type: "create_sheet", sheetId: STEEL_TRACE_SHEET, number: "S-548", name: "STEEL FABRICATION TRACEABILITY", discipline: "structure", group: "Structural", sortOrder: 368.97 },
    { type: "place_viewport", viewportId: "vp-s548-parts", sheetId: STEEL_TRACE_SHEET, viewId: "view-s548-parts", center: { x: 280, y: 150 } },
    { type: "place_viewport", viewportId: "vp-s548-relations", sheetId: STEEL_TRACE_SHEET, viewId: "view-s548-relations", center: { x: 280, y: 320 } },
    { type: "place_viewport", viewportId: "vp-s548-issues", sheetId: STEEL_TRACE_SHEET, viewId: "view-s548-issues", center: { x: 280, y: 430 } },
    { type: "place_viewport", viewportId: "vp-s548-source", sheetId: STEEL_TRACE_SHEET, viewId: "view-s548-source", center: { x: 590, y: 340 } },
    {
      type: "create_text_note", itemId: "note-s548-basis", ownerId: STEEL_TRACE_SHEET, at: { x: 560, y: 90 }, width: 200, textSize: 3,
      paragraphs: [
        { runs: [{ text: "STEEL FABRICATION TRACEABILITY (EXPERIMENTAL, NOT FOR FABRICATION)", bold: true }] },
        { runs: [{ text: "1. BEAM SP-B1 AND ITS COLUMNS ARE ON S-545. THE TABLES COME FROM THE FILES THE EXPORT MADE OF THEM, AS THE SHOWCASE WAS MADE. THEY DO NOT FOLLOW LATER EDITS." }] },
        { runs: [{ text: "2. THE JOB IS KEPT AS S-548 TRACED BEAM. STRUCTURAL.TRACESTEELFRAME FOLLOWS ANY PIECE, BOLT OR GLOBALID OF ITS FILES BACK TO ITS MEMBERS. STRUCTURAL.STEELFRAMEISSUES LISTS THE ISSUES A MODEL KEEPS." }] },
        { runs: [{ text: "3. NO ROOM FOR BOLTS IS STATED HERE, SO BOTH ISSUES ARE PREVIEWS. NO CONNECTION STRENGTH IS CHECKED." }] },
      ],
    },
  ];
}
