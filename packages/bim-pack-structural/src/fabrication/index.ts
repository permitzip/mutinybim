// SPDX-License-Identifier: Apache-2.0
import { utf8Bytes } from "@permitzip/bim-kernel";
import { ExportTargetError, type ExportTargetDef } from "@permitzip/bim-kernel/formats";
import { storedZip } from "@permitzip/bim-kernel/stored-zip";
import type { PackReadDef } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { FABRICATION_ISSUE, fabricationIssues } from "./issue-record";
import { readIdentityMap, traceIdentity } from "./frame-identity-map";
import { DELETE_FABRICATION_JOB, FABRICATION_JOB, fabricationJobId, fabricationJobs, saveFabricationJob } from "./job-record";
import { roomWords } from "./frame-clearance";
import { framePackage, type FramePackage } from "./frame-package";
import { FABRICATION_TEXT } from "./request";
import { FABRICATION_LABEL, shearPlatePackage } from "./shear-plate";

export const SHEAR_PLATE_FABRICATION_ID = "struct.shear_plate_fabrication";
const said = (problems: readonly string[]): string => problems.map((p) => (p.endsWith(".") ? p : `${p}.`)).join(" ");

const zipped = (files: FramePackage["files"]): Uint8Array => storedZip(files.map(({ name, data }) => ({ name, data: typeof data === "string" ? utf8Bytes(data) : data })));
const stemOf = (name: string, other: string): string => name.replace(/\.zip$/i, "").replace(/^NOT[-_ ]FOR[-_ ]FABRICATION/i, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[._-]+|[.-]+$/g, "") || other;

/** The report a script reads before it asks for the files. It makes and checks every file, then leaves them out. */
export const SHEAR_PLATE_FABRICATION_READ: PackReadDef = {
  id: SHEAR_PLATE_FABRICATION_ID,
  label: "Structural: checks an experimental fabrication package, not for fabrication, for a beam with a single plate at each end",
  run(model, input, scope) {
    if (!scope) return { refused: "The host must confirm which kinds of element the script holds before this can look for other members on the beam." };
    const made = shearPlatePackage(model, input, { scope });
    return "problems" in made ? { refused: said(made.problems) } : { ...made.report, files: made.files.map((f) => f.name) };
  },
};

/** The same package as one ZIP. Any problem is an error, so there is never a ZIP with a part missing or unchecked. */
export const SHEAR_PLATE_FABRICATION_EXPORT_TARGET: ExportTargetDef = {
  id: SHEAR_PLATE_FABRICATION_ID,
  label: "Shear plate fabrication files, experimental (ZIP)",
  extension: ".zip",
  mediaType: "application/zip",
  scopes: ["elements"],
  write({ model, scope, options, fileName, timeStamp }) {
    const input = options ?? {}, ids: readonly unknown[] = scope.kind === "elements" ? scope.ids : [];
    if (ids.length !== 3 || ![input.beam, input.startColumn, input.endColumn].every((id) => ids.includes(id))) throw new ExportTargetError("Choose the beam and its two columns. Nothing was written.");
    const made = shearPlatePackage(model, input, { timeStamp });
    if ("problems" in made) throw new ExportTargetError(`${said(made.problems)} Nothing was written.`);
    const { report, files } = made;
    return {
      bytes: zipped(files),
      fileName: `NOT-FOR-FABRICATION_${stemOf(fileName ?? `${report.members.beam.name}-shear-plates`, "shear-plates")}.zip`,
      summary: `${FABRICATION_LABEL}: 1 beam, 2 plates and ${report.bolts.count} bolts, 2 drawings and 2 NC1 files`,
      warnings: [`${FABRICATION_LABEL}. ${report.note}`, ...report.warnings],
      counts: { drawings: 2, nc1: 2, bolts: report.bolts.count },
    };
  },
};

export const FRAME_FABRICATION_ID = "struct.steel_frame_fabrication";

/** Why a job cannot be written the way it was asked for, or null. A complete job lacks nothing. Ready pieces need one. */
function withheldBecause({ report, files }: FramePackage, output: unknown): string | null {
  if (output !== "validated_job" && output !== "complete_job" && output !== "ready_pieces") return "Say output: \"validated_job\", \"complete_job\", or \"ready_pieces\" to leave out what is not ready.";
  if (output === "validated_job" && report.complete && report.purpose !== "validated") {
    const why = report.boltRoom.open.flatMap((j) => j.says.map((says) => `${j.joint}: ${says}`));
    return `The job cannot be validated, because its bolts do not all have room as stated. ${said(why.slice(0, 12))}${why.length > 12 ? ` And ${why.length - 12} more.` : ""} Ask for "complete_job" to get a preview that says so.`;
  }
  if (report.complete || (output === "ready_pieces" && files.length)) return null;
  const open = [...report.joints, ...report.bases].filter((j) => j.geometry !== "ready"), blocked = report.members.filter((m) => m.reasons.length && !open.some((j) => j.reasons.some((r) => r.includes(`${m.id} is not ready`))) && !open.some((j) => m.reasons.includes(`${j.id} is not ready`)));
  const why = [...report.missing.map((m) => `The job does not state ${m}`), ...open.map((j) => `${j.id} (${j.geometry}): ${j.reasons.join(". ")}`), ...blocked.map((m) => `${m.id}: ${m.reasons.join(". ")}`)];
  return `${output !== "ready_pieces" ? "The job is not complete" : "No piece is ready"}. ${said(why.slice(0, 12))}${why.length > 12 ? ` And ${why.length - 12} more.` : ""}`;
}

/** Every joint of a frame with what it still needs and, once there are pieces to make, the checked package without its files. */
export const FRAME_FABRICATION_READ: PackReadDef = {
  id: FRAME_FABRICATION_ID,
  label: "Structural: lists the joints and column bases of a steel frame with what each still needs for fabrication files, and checks an experimental package, not for fabrication",
  run(model, input, scope) {
    if (!scope) return { refused: "The host must confirm which kinds of element the script holds before this can look for other members that meet the job's." };
    const made = framePackage(model, input, { scope });
    if ("problems" in made) return { refused: said(made.problems) };
    const asked = typeof input === "object" && input !== null && "output" in input && input.output !== undefined ? withheldBecause(made, input.output) : null;
    return asked ? { refused: asked } : { ...made.report, files: made.files.map((f) => f.name) };
  },
};

/** The issues of a job that the model keeps, oldest first. */
export const FRAME_ISSUES_READ: PackReadDef = {
  id: "struct.steel_frame_issues",
  label: "Structural: lists the issues of a steel frame's fabrication files that the model keeps, with every drawing, member mark and file digest of each",
  run(model, input, scope) {
    const asked = z.strictObject({ keepAs: z.string().min(1) }).safeParse(input);
    if (!asked.success) return { refused: "Name the job in keepAs." };
    if (!scope?.holdsAll(FABRICATION_ISSUE)) return { refused: `Add "${FABRICATION_ISSUE}" to the script's reads.kinds.` };
    const line = fabricationIssues(model, asked.data.keepAs);
    if ("problems" in line) return { refused: said(line.problems) };
    return { issues: line.issues.map(({ id, record }) => {
      const { revision, date, note, modelRevision } = record.revisions.at(-1) ?? { revision: "", date: "", note: "", modelRevision: 0 }, drawings = new Map(record.sheets.map((s) => [s.sheet, { number: s.number, revision: s.rev, date: s.date }]));
      return { id, revision, date, note, modelRevision, purpose: record.purpose ?? null, drawings: [...drawings.values()], members: record.members.map((m) => ({ id: m.id, mark: m.mark, assembly: m.assembly })), files: record.files.map((f) => ({ name: f.name, revision: f.rev, sha384: f.sha384 })) };
    }) };
  },
};

/**
 * What one piece, bolt, weld, hole, assembly or connection of a job is from and with: its model element, its assembly and
 * all in it, its connections, its drawings and its issue. Without `about` it gives the whole identity map.
 */
export const FRAME_IDENTITY_READ: PackReadDef = {
  id: "struct.steel_frame_identity",
  label: "Structural: follows one piece, bolt, weld or GlobalId of a steel frame's fabrication files to its model element, assembly, connections and drawings, or lists them all",
  run(model, input, scope) {
    const asked = z.looseObject({ about: z.string().min(1).optional() }).safeParse(input);
    if (!asked.success) return { refused: "Give about as the ID or GlobalId of one thing, or leave it out." };
    if (!scope) return { refused: "The host must confirm which kinds of element the script holds before this can look for other members that meet the job's." };
    const { about, ...job } = asked.data, made = framePackage(model, job, { scope });
    if ("problems" in made) return { refused: said(made.problems) };
    const own = made.files.find((f) => f.name.endsWith("_identity-map.json"))?.data;
    if (typeof own !== "string") return { refused: "Nothing of this job is ready, so it has no files to follow anything in. Read it with structural.checkSteelFrameFabrication." };
    const map = readIdentityMap(own);
    if ("problems" in map) return { refused: said(map.problems) };
    if (about === undefined) return { map };
    const trace = traceIdentity(map, about);
    return trace ? { trace } : { refused: `Nothing in this job's files has the ID or GlobalId "${about}".` };
  },
};

/** The jobs a model keeps for its fabrication view, or the edit that keeps one, changes it or removes it. */
export const FRAME_JOBS_READ: PackReadDef = {
  id: "struct.steel_frame_jobs",
  label: "Structural: lists the steel fabrication jobs a model keeps for its 3D fabrication view, and gives the edit that saves or removes one",
  run(model, input, scope) {
    const asked = z.strictObject({ save: z.strictObject({ name: FABRICATION_TEXT, request: z.looseObject({ members: z.array(z.string()).min(1) }) }).optional(), remove: FABRICATION_TEXT.optional() }).safeParse(input);
    if (!asked.success) return { refused: "Give the job a short name of plain letters and at least one member." };
    const { save, remove } = asked.data;
    if (save) return { edit: saveFabricationJob(save.name, save.request) };
    if (!scope?.holdsAll(FABRICATION_JOB)) return { refused: `Add "${FABRICATION_JOB}" to the script's reads.kinds.` };
    if (remove !== undefined) {
      const id = fabricationJobId(remove);
      return model.elements[id] ? { edit: { type: DELETE_FABRICATION_JOB, id } } : { refused: `The model keeps no steel fabrication job named "${remove}".` };
    }
    const { jobs, damaged } = fabricationJobs(model);
    if (damaged.length) return { refused: `These fabrication jobs are damaged: ${damaged.join(", ")}. Remove them, or save them again.` };
    return { jobs: jobs.map(({ id, job, request }) => ({ id, name: job, members: request.members, specifications: Object.keys(typeof request.specifications === "object" && request.specifications !== null ? request.specifications : {}) })) };
  },
};

const REQUEST_PIECES = z.array(z.string());
/** An export's options are flat and short, so the request travels as JSON text cut into pieces: request1, request2 and on. */
function requestFrom(options: Readonly<Record<string, unknown>>): unknown {
  const parts = Object.keys(options).map((_key, i) => REQUEST_PIECES.safeParse(options[`request${i + 1}`])), pieces = parts.flatMap((p) => p.data ?? []);
  if (!pieces.length || !parts.every((p) => p.success)) throw new ExportTargetError("Ask for these files with structural.exportSteelFrameFabrication. Nothing was written.");
  try { return JSON.parse(pieces.join("")); } catch { throw new ExportTargetError("The request for these files is damaged. Nothing was written."); }
}

/** The whole package as one ZIP. A failed check leaves none. Pieces that are not ready are left out only where that was asked for. */
export const FRAME_FABRICATION_EXPORT_TARGET: ExportTargetDef = {
  id: FRAME_FABRICATION_ID,
  label: "Steel frame fabrication files, experimental (ZIP)",
  extension: ".zip",
  mediaType: "application/zip",
  scopes: ["elements"],
  write({ model, scope, options, fileName, timeStamp }) {
    const input = requestFrom(options ?? {}), made = framePackage(model, input, { timeStamp });
    if ("problems" in made) throw new ExportTargetError(`${said(made.problems)} Nothing was written.`);
    const { report, files } = made, ids = new Set<string>(scope.kind === "elements" ? scope.ids : []);
    if (ids.size !== report.members.length || !report.members.every((m) => ids.has(m.id))) throw new ExportTargetError("Choose the job's own members. Nothing was written.");
    const why = withheldBecause(made, typeof input === "object" && input !== null && "output" in input ? input.output : undefined);
    if (why) throw new ExportTargetError(`${why} Nothing was written.`);
    const partial = report.complete ? "" : "PARTIAL_", drawings = files.filter((f) => f.name.endsWith(".pdf")).length, nc1 = files.filter((f) => f.name.endsWith(".nc1")).length, out = report.members.filter((m) => m.state === "withheld");
    return {
      bytes: zipped(files),
      fileName: `NOT-FOR-FABRICATION_${partial}${stemOf(fileName ?? "steel-frame", "steel-frame").replace(/^PARTIAL[._-]*/i, "")}.zip`,
      summary: `${FABRICATION_LABEL}${partial ? ", PARTIAL" : ""}, ${report.purpose === "validated" ? "room for bolts validated" : "preview"}: ${report.totals.pieces} pieces, ${report.totals.bolts} bolts, ${report.totals.anchorRods ? `${report.totals.anchorRods} anchor rods, ` : ""}${drawings} drawings and ${nc1} NC1 files`,
      warnings: [`${FABRICATION_LABEL}. ${report.note}`, ...(out.length ? [`PARTIAL. Withheld: ${out.map((m) => m.id).join(", ")}`] : []), `${report.purpose === "validated" ? "Validated for room for bolts alone" : "Preview, not validated"}. ${roomWords(report.boltRoom)}`, ...report.warnings],
      counts: { drawings, nc1, bolts: report.totals.bolts, anchor_rods: report.totals.anchorRods, withheld: out.length },
    };
  },
};
