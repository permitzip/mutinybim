// SPDX-License-Identifier: Apache-2.0
/**
 * The one door to the copied files in `third-party/`, whose license and notice are beside them. It runs their build, marks, shop drawing,
 * list and NC1 code on a plain state and returns plain data. Every value comes from the caller: nothing here
 * reads a clock, a file or the network. `core.d.ts` types it.
 */
import * as i18n from "./third-party/app/i18n.js";
import EN from "./third-party/app/lang/en.js";
import { build } from "./third-party/app/build.js";
import { clashCheck } from "./third-party/app/clash.js";
import { SHEARTAB_DEFAULTS } from "./third-party/app/connections.js";
import { sectionsCsv } from "./third-party/app/csv.js";
import { drawingSet } from "./third-party/app/drawings.js";
import { bomTables, markParts } from "./third-party/app/marks.js";
import { ncRefusal, writeNc1 } from "./third-party/app/nc1.js";
import { textWidth, toPdfNow } from "./third-party/app/pdf.js";
import { toWorld } from "./third-party/app/geom.js";
import { getProfile } from "./third-party/app/profiles.js";
import { lenText, setSheetUnits, sizeText } from "./third-party/app/sheet-units.js";
import { shopSet } from "./third-party/app/shop.js";

/** The settings a shear plate has. The adapter must give each one, so none of the copied code's own values is ever used. */
export const SHEAR_PLATE_SETTINGS = Object.freeze(Object.keys(SHEARTAB_DEFAULTS));

/** A section as the copied tables have it, mm and kg/m, or null. */
export function coreSection(name) {
  const p = getProfile(name);
  return p && p.kind === "I" ? { depth: p.d, flangeWidth: p.bf, webThickness: p.tw, flangeThickness: p.tf, rootRadius: p.r || 0, massKgPerM: p.mass } : null;
}

const hole = (p) => (h) => ({ x: h.x, y: h.y, diameter: h.d, face: h.face, round: !h.slot && !h.cone, world: worldOf(p, h) });
function worldOf(p, h) {
  const [u, v] = h.face === "web" ? [0, h.y] : h.face === "plate" ? [h.y, 0] : [h.y, h.face === "top" ? p.profile.depth / 2 : -p.profile.depth / 2];
  return toWorld(p.frame, h.x, u, v, p.voff);
}

/** What was built, as plain data. */
function plain(built) {
  return {
    errors: built.problems.filter((q) => q.hard).map((q) => q.text),
    warnings: built.problems.filter((q) => !q.hard).map((q) => ({ ref: q.ref, text: q.text })),
    faces: [...built.infos].map(([connection, info]) => ({ connection, face: info.face })),
    parts: built.parts.map((p) => ({
      id: p.id, connection: p.conn || null, type: p.type, profile: p.profileName, material: p.material, lengthMm: p.length, weightKg: p.weight,
      thicknessMm: p.profile.kind === "PL" ? p.profile.t : null, widthMm: p.profile.kind === "PL" ? p.profile.b : null,
      cuts: (p.cuts || []).length + (p.preps || []).length + (p.endCuts ? 1 : 0) + (p.outline ? 1 : 0) + (p.bends ? 1 : 0) + (p.curve ? 1 : 0),
      holes: p.holes.map(hole(p)),
    })),
    bolts: built.bolts.map((b) => ({ diameter: b.d, length: b.length, grip: b.grip, grade: b.grade })),
    welds: built.welds.map((w) => ({ kind: w.kind, size: w.size, length: w.length, between: [...w.between], where: w.where })),
  };
}

/**
 * The copied numbering rounds places to 1 mm when it compares parts, so these marks are not good enough to build by.
 * Every one is written "TEMP-", and the package for one beam gives no assembly mark at all.
 */
function provisional(marks) {
  const temp = (m) => `TEMP-${m}`;
  return { ...marks, parts: marks.parts.map((q) => ({ ...q, mark: temp(q.mark) })), partMark: new Map([...marks.partMark].map(([id, m]) => [id, temp(m)])), asmMark: new Map() };
}

/** Builds the state once and writes the sheets, machine files and lists of the two parts asked for. */
export function runCore({ state, beamId, units, paper, label, note, origin, date }) {
  // Set again on every call: the copied code keeps its text and sheet units in module variables.
  const footer = `${label}. ${note}`;
  i18n.init({ strings: { ...EN, "shopdwg.tb.footer": footer, "shopdwg.tb.footer.ft": footer, "shopdwg.sheet-of": "Sheet 1 of 1" } }); // each PDF holds one sheet; the copied set also counts the columns
  setSheetUnits(units);
  const built = build(state), base = plain(built), hard = base.errors;
  const plates = built.parts.filter((p) => p.conn), beam = built.byId.get(beamId);
  if (hard.length || !plates.length || !beam) return { ...base, marks: [], sheets: null, lists: "", missingText: i18n.missing() };
  const marks = provisional(markParts(built)), rowOf = (p) => marks.parts.find((r) => r.ids.includes(p.id));
  const weldText = (p) => { const w = built.welds.find((q) => p.conn && q.between.includes(p.id)); return w ? `${sizeText(w.size)}${units === "mm" ? " mm" : ""} ${w.kind}, ${w.where}` : ""; };
  const set = shopSet(built, marks, { model: label, date: date ? date.slice(0, 10) : "", paper, weld: weldText });
  const write = (part, name) => {
    const row = rowOf(part), sheet = set.sheets.find((q) => q.mark === row.mark), refused = ncRefusal(part);
    if (!sheet || refused) return { mark: row.mark, refused: refused || `no sheet for ${row.mark}` };
    const stamp = [[label, 6, true, 0], [note, 2.5, false, 5], [origin, 2.5, false, 9]].map(([s, h, bold, down]) => ({ k: "text", s, x: sheet.w - 16, y: sheet.h - 22 - down, h, bold, align: "right", rot: 0 }));
    return {
      mark: row.mark,
      pdf: toPdfNow([{ ...sheet, items: [...sheet.items, ...stamp] }], { title: `${label} ${name} ${row.mark}`, date: date ? new Date(date) : null }),
      nc1: writeNc1(part, { order: label, mark: row.mark, count: row.count, comment: `${label} ${row.mark}` }),
    };
  };
  const lists = bomTables({ ...marks, parts: marks.parts.filter((q) => q.type !== "column"), assemblies: [] }, built.bolts);
  return {
    ...base,
    marks: marks.parts.map((r) => ({ mark: r.mark, type: r.type, profile: r.profile, material: r.material, lengthMm: r.length, count: r.count, ids: [...r.ids] })),
    sheets: { beam: write(beam, "beam"), plate: write(plates[0], "plate") },
    lists: sectionsCsv([[`${label}. ${note}`, []], ["Material", lists.parts], ["Bolts", lists.bolts]]),
    missingText: i18n.missing(),
  };
}

/**
 * Pieces are compared in steps of 1/1600 in. Every half and quarter of a sixteenth, and every half of a hundredth, is a
 * whole number of steps, and no quarter millimeter falls halfway between two. Halfway, the last digit of a number would
 * give two like pieces two marks.
 */
const MARK_STEP = 0.015875;
/** No dimension line runs through a figure. */
const CLEAR = { clear: true }, ONE_SHEET = "1 of 1";

/**
 * Builds a whole frame once and writes a sheet and a machine file for each kind of piece, a sheet for each kind of
 * assembly with something welded to it, a plan and the lists. Pieces named in `withheld` are built, so the plan can show
 * where they are, and get no mark, sheet, machine file or line in a list.
 */
export function runFrameCore({ state, withheld, names, units, paper, label, note, origin, gaps, listGaps, date, legible }) {
  const footer = `${label}. ${note}`, tab = "both sides of the plate to its support";
  i18n.init({ strings: {
    ...EN, "shopdwg.tb.footer": footer, "shopdwg.tb.footer.ft": footer, "shopdwg.sheet-of": `Sheet ${ONE_SHEET}`, "sheet.tb.footer": footer, "sheet.tb.footer.ft": footer, "sheet.tb.sheet-of": ONE_SHEET,
    "conn.weld.tab": tab, "sheet.loose.title": "Field bolts through these plates. They are counted once for the job, in the bolt list",
    "sheet.plan.sub": "Looking down. Each member has its name in the model, then its provisional assembly mark. Nothing here is dimensioned.",
  } });
  setSheetUnits(units);
  const whole = build(state), out = new Set(withheld), built = { ...whole, parts: whole.parts.filter((p) => !out.has(p.id)) }, base = {
    ...plain(built),
    placed: built.parts.map((p) => ({ id: p.id, start: toWorld(p.frame, 0, 0, 0, p.voff), middle: toWorld(p.frame, p.length / 2, 0, 0, p.voff), x: [...p.frame.x], u: [...p.frame.u], v: [...p.frame.v] })),
    bolts: whole.bolts.map((b) => ({ connection: b.conn, diameter: b.d, length: b.length, grip: b.grip, grade: b.grade, head: [...b.head], axis: [...b.axis] })),
    welds: whole.welds.map((w) => ({ connection: w.conn, kind: w.kind, size: w.size, length: w.length, between: [...w.between], both: w.both === true })),
  };
  const clashes = clashCheck(state, built).clashes.map((c) => ({ a: c.aPart, b: c.bPart, depthMm: c.depth }));
  if (base.errors.length || !built.parts.length) return { ...base, clashes, marks: [], assemblies: [], pieces: [], assemblySheets: [], plans: [], lists: "", missingText: i18n.missing() };
  const raw = markParts(built, { tol: MARK_STEP }), piece = (m) => `TEMP-${m}`, assembly = (m) => `TEMP-ASM-${m}`;
  const marks = {
    ...raw, parts: raw.parts.map((q) => ({ ...q, mark: piece(q.mark) })), partMark: new Map([...raw.partMark].map(([id, m]) => [id, piece(m)])), asmMark: new Map([...raw.asmMark].map(([id, m]) => [id, assembly(m)])),
    assemblies: raw.assemblies.map((q) => ({ ...q, mark: assembly(q.mark), main: piece(q.main), members: q.members.map(piece) })),
  };
  const day = date ? date.slice(0, 10) : "", stampOf = (sheet, up) => [[label, 6, true, 0], [note, 2.5, false, 5], [origin, 2.5, false, 9], ...gaps.map((g, i) => [g, 2.5, true, 13 + 4 * i])]
    .map(([s, h, bold, down]) => ({ k: "text", s, x: sheet.w - 16, y: sheet.h - up - down, h, bold, align: "right", rot: 0 }));
  const pdf = (sheet, name, up) => toPdfNow([{ ...sheet, items: [...sheet.items, ...stampOf(sheet, up)] }], { title: `${label} ${name}`, date: date ? new Date(date) : null });
  const weldText = (p) => { const w = built.welds.find((q) => p.conn && q.between.includes(p.id)); return w ? `${sizeText(w.size)}${units === "mm" ? " mm" : ""} ${w.kind}, ${w.where}` : ""; };
  const shop = shopSet(built, marks, { model: label, date: day, paper, weld: weldText, dims: CLEAR });
  const pieces = marks.parts.map((row) => {
    const part = built.byId.get(row.ids[0]), sheet = shop.sheets.find((q) => q.mark === row.mark), refused = ncRefusal(part);
    if (!sheet || refused) return { mark: row.mark, refused: refused || `no sheet for ${row.mark}` };
    return { mark: row.mark, pdf: pdf(sheet, `piece ${row.mark}`, 22), nc1: writeNc1(part, { order: label, mark: row.mark, count: row.count, comment: `${label} ${row.mark}` }) };
  });
  const set = drawingSet({ ...state, name: label }, built, marks, { date: day, paper, dims: CLEAR, only: ["assembly"] });
  const where = new Map(names.map(([id, name]) => [id, out.has(id) ? `${name} WITHHELD` : `${name} ${marks.asmMark.get(id)}`]));
  const planOf = (parts) => drawingSet({ ...state, name: label }, { ...whole, parts }, { ...marks, asmOf: new Map(whole.parts.map((p) => [p.id, p.attachTo || p.id])), asmMark: where }, { date: day, paper, only: ["plan"] }).sheets;
  const middle = new Map(whole.parts.map((p) => [p.id, toWorld(p.frame, p.length / 2, 0, 0, p.voff)]));
  /** One plan of these members, or one for each half of them where their names do not fit on one. A plate goes with its member. */
  const plansOf = (ids) => {
    const drawn = planOf(whole.parts.filter((p) => ids.includes(p.attachTo || p.id)));
    if (ids.length < 2 || drawn.every((s) => legible(pdf(s, "plan", 18)))) return drawn;
    const at = (id, k) => middle.get(id)?.[k] ?? 0, span = (k) => Math.max(...ids.map((id) => at(id, k))) - Math.min(...ids.map((id) => at(id, k))), k = span(0) >= span(1) ? 0 : 1;
    const sorted = [...ids].sort((a, b) => at(a, k) - at(b, k)), gaps = sorted.map((_id, i) => i).filter((i) => i && at(sorted[i], k) - at(sorted[i - 1], k) > 1);   // cut between two lines of steel, never along one
    if (!gaps.length) return drawn;
    const half = gaps.reduce((best, i) => (Math.abs(i - ids.length / 2) < Math.abs(best - ids.length / 2) ? i : best));
    return [...plansOf(sorted.slice(0, half)), ...plansOf(sorted.slice(half))];
  };
  const plans = plansOf(names.map(([id]) => id)), numbered = (s, i) => (plans.length < 2 ? s : s === "GA-01" ? `GA-0${i + 1}` : s.replace(/^1 of 1\b/, `${i + 1} of ${plans.length}`).replace(/^Plan at beam tops(?= \(|$)/, `Plan at beam tops, ${i + 1} of ${plans.length}`));
  const lists = bomTables(marks, built.bolts), sizes = [...new Set(built.welds.map((w) => w.size))].sort((a, b) => a - b);
  const welds = [["Weld", "Size", "Plates", "Total length"], ...sizes.map((size) => { const all = built.welds.filter((w) => w.size === size); return ["fillet, both sides", sizeText(size), String(all.length), lenText(all.reduce((n, w) => n + w.length, 0))]; })];
  return {
    ...base, clashes,
    marks: marks.parts.map((r) => ({ mark: r.mark, type: r.type, profile: r.profile, material: r.material, lengthMm: r.length, count: r.count, ids: [...r.ids] })),
    assemblies: marks.assemblies.map((r) => ({ mark: r.mark, main: r.main, members: [...r.members], count: r.count, weightKg: r.weight, ids: [...r.ids] })),
    pieces,
    assemblySheets: set.sheets.map((s) => ({ mark: s.id.slice("assembly:".length), pdf: pdf(s, `assembly ${s.id.slice("assembly:".length)}`, 18) })),
    plans: plans.map((s, i) => ({ name: `plan-${i + 1}`, pdf: pdf({ ...s, items: s.items.map((q) => (q.k === "text" ? { ...q, s: numbered(q.s, i) } : q)) }, `plan ${i + 1}`, 18) })),
    lists: sectionsCsv([[`${label}. ${note}`, []], ...listGaps.map((g) => [g, []]), ["Material", lists.parts], ["Assemblies", lists.assemblies], ["Field bolts", lists.bolts], ["Shop welds", welds]]),
    missingText: i18n.missing(),
  };
}

/** How wide a sheet prints some words, in millimeters. */
export const sheetTextWidth = textWidth;
