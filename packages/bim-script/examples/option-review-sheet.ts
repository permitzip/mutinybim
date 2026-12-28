// SPDX-License-Identifier: Apache-2.0
/**
 * One saved design option on a draft review sheet (#2353): a plan, the south
 * elevation, a 3D view and an areas schedule of the option, with a draft note
 * that ties the sheet to the option's saved version.
 *
 * Run it on the option's own branch, right after you save the option in the
 * Versions panel, and put that saved version's name or id in SAVED below.
 * `branches.current` says which branch and revision the script reads.
 * `schedule.stageAt` resolves SAVED through the same Versions panel read,
 * on this branch only: a version saved on Main or another branch is refused.
 * The note ties the sheet to the save only when the branch is still at the
 * saved revision, so what the sheet draws is what was saved. Otherwise, on
 * Main, or on a host without saved versions, the sheet is still drawn and
 * the note says, in words, why it is not tied. Nothing is issued, approved,
 * merged or published. Branches edited by someone else between two saves
 * are not checked yet.
 *
 * `compare-to-base` lists what each option changed against its base. Showcase
 * G-979 shows this sheet for the model as it stands.
 *
 * Run it: npm run example -- option-review-sheet --showcase
 */
import { branches, defineScript, documents, drafting, schedule, units } from "@permitzip/bim-script";

const { ft, mm } = units;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
const paper = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

/** The option's saved version: its id or exact name from the Versions panel. */
const SAVED = "West layout for review";
/** The rooms the option reviews: the Showcase's four on Level 1. */
const ROOMS = ["sp-101", "sp-102", "sp-103", "sp-104"];

export default defineScript({
  kind: "layout",
  // Reads are plain values (the host reads them before the script runs): the same rooms and saved version as above.
  reads: {
    all: true,
    stageAt: { ids: ["sp-101", "sp-102", "sp-103", "sp-104"], at: ["West layout for review"] },
  },
  notes: { publicNote: "Drew one design option on a draft review sheet and tied it to the option's saved version when the branch was still at it." },
  parameters: {
    number: { type: "text", label: "Sheet number", default: "G-983", maxLength: 20 },
  },
  run(ctx, { number }) {
    const branch = branches.current(ctx);
    const revision = branch?.revision ?? ctx.model.revision;
    let tie: { readonly tied: true; readonly name: string; readonly versionId: string } | { readonly tied: false; readonly why: string };
    if (!branch) {
      tie = { tied: false, why: "This run reads Main, not an option branch." };
    } else {
      try {
        const saved = schedule.stageAt(ctx, { at: SAVED });
        tie = saved.revision !== revision
          ? { tied: false, why: `The branch is at revision ${revision}, but "${SAVED}" was saved at revision ${saved.revision}. Save the option again and redraw.` }
          : { tied: true, name: saved.name ?? SAVED, versionId: saved.versionId ?? SAVED };
      } catch (err) {
        tie = { tied: false, why: err instanceof Error ? err.message : String(err) };
      }
    }

    const level = ctx.model.levels().find(({ id, name }) => id === "L1" || name === "Level 1")?.id;
    if (!level) {
      ctx.report("Option sheet not drawn", "This model has no Level 1. Change the level and the rooms at the top of the script.");
      return;
    }
    const label = branch ? branch.name : "Main";
    // The rooms are what is reviewed: their labels stay; tags, part marks and run labels are left off.
    const plan = documents.planView(ctx, {
      level, name: `${label}: Level 1`, scale: 48, crop: { from: at(-6, -5), to: at(62, 34) },
      hideDeviceMarks: true, showClearanceLabels: false, hideDrafting: ["callouts", "part_marks", "run_labels", "explicit_tags"],
    });
    const south = documents.elevationView(ctx, { name: `${label}: South`, referencingView: plan, from: at(-6, -8), to: at(62, -8), depth: ft(45), scale: 96, crop: { from: at(0, -1), to: at(68, 31) } });
    const rooms = ctx.model.ofKind("space").filter(({ id }) => ROOMS.includes(id));
    // Fitted to the reviewed rooms; a model without them shows all of itself.
    const model = documents.view3d(ctx, { name: `${label}: 3D`, lookFrom: "south_east", projection: "orthographic", ...(rooms.length ? { fitElements: rooms.map(({ id }) => id) } : {}), showCropBox: false });
    documents.setView(ctx, model, { visualStyle: "hidden_line" });
    // Only the reviewed rooms, by their numbers in this model. With none of them here, every room.
    const numbers = rooms.flatMap(({ number }) => (number ? [number] : []));
    const areas = documents.schedule(ctx, {
      name: `${label}: Areas`, classes: ["gen.space"], columns: ["number", "name", "level", "area"], sort: ["number"], totals: true,
      ...(numbers.length ? { filters: [{ path: "number", op: "in" as const, value: numbers }] } : {}),
    });

    const sheet = documents.sheet(ctx, { number, name: "DESIGN OPTION REVIEW (DRAFT)" });
    documents.place(ctx, sheet, plan, paper(240, 160));
    documents.place(ctx, sheet, south, paper(240, 455));
    documents.place(ctx, sheet, model, paper(640, 150), 96);
    documents.place(ctx, sheet, areas, paper(640, 300));
    drafting.note(ctx, {
      view: sheet, at: paper(470, 390), width: mm(300),
      text: tie.tied
        ? `DRAFT FOR OPTION REVIEW. Not issued or approved.\nOption branch ${label}, saved version "${tie.name}" (${tie.versionId}) at revision ${revision}. The branch had not changed since that save when this sheet was drawn. Redraw after the next save.`
        : `DRAFT, NOT TIED TO A SAVED OPTION. Not issued or approved.\n${tie.why}\nDrawn from ${label} at revision ${revision}. Do not pass it on as an option review.`,
    });

    ctx.report("Option sheet", { sheet: number, branch: label, revision, ...(tie.tied ? { savedVersion: tie.versionId, savedName: tie.name } : { notTied: tie.why }) });
    ctx.report("Areas", documents.scheduleRows(ctx, areas).rows.map(({ display }) => display));
    ctx.label(tie.tied ? `Option ${label} on draft review sheet ${number}, tied to its saved version` : `Draft review sheet ${number}, not tied to a saved option`);
  },
});
