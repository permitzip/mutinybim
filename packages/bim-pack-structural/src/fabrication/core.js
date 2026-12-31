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
import { BASEPLATE_DEFAULTS, SHEARTAB_DEFAULTS } from "./third-party/app/connections.js";
import { plateDxf } from "./third-party/app/cutfile.js";
import { sectionsCsv } from "./third-party/app/csv.js";
import { drawingSet } from "./third-party/app/drawings.js";
import { fieldTypes } from "./third-party/app/field-details.js";
import { writeIfc } from "./third-party/app/ifc.js";
import { keptFrom } from "./third-party/app/kept-marks.js";
import { bomTables, markParts } from "./third-party/app/marks.js";
import { ncRefusal, writeNc1 } from "./third-party/app/nc1.js";
import { textWidth, toPdfNow } from "./third-party/app/pdf.js";
import { toWorld } from "./third-party/app/geom.js";
import { getProfile } from "./third-party/app/profiles.js";
import { lenText, setSheetUnits, sizeText } from "./third-party/app/sheet-units.js";
import { shopSet } from "./third-party/app/shop.js";

/** The settings a shear plate has. The adapter must give each one, so none of the copied code's own values is ever used. */
export const SHEAR_PLATE_SETTINGS = Object.freeze(Object.keys(SHEARTAB_DEFAULTS));

/** The same for a base plate. */
export const BASE_PLATE_SETTINGS = Object.freeze(Object.keys(BASEPLATE_DEFAULTS));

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
 * Every sheet says they are provisional, and the package for one beam gives no assembly mark at all.
 */
function provisional(marks) {
  return { ...marks, asmMark: new Map() };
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

/** The words of United States practice where the copied text has others. */
const WORDS = {
  "dwg.anchor.title": "Anchor rod plan", "dwg.anchor.note1": "Rod length = embedment + grout + plate + projection.", "dwg.anchor.sub": "Base plates, columns and anchor rods seen from above. Lowest top of plate {z}.",
  "sheet.parts.title": "Part list, for one assembly. {count} required", "sheet.asm.sub": { "=0": "{role} {profile} x {length} with no attached parts. {count} required", one: "{role} {profile} x {length} with {n} attached part. {count} required", other: "{role} {profile} x {length} with {n} attached parts. {count} required" },
  "shopdwg.sub.off": "{role} {profile} x {length}, {count} required",
  "sheet.field.sub": "One detail of each kind, with the places it stands for beside it and its number on the plan. Field bolts only. Shop welds are on the assembly drawings.",
"sheet.field.sheartab": "Single plate connection", "conn.role.sheartab": "Single plate", "sheet.field.places": "{n} required", "sheet.sub.ga": "Erection drawing",
};

/** Welds are drawn and listed by what they are: a plate's two sides, or all around a column's foot. */
const weldKind = (w) => (w.allRound ? "fillet, all around" : "fillet, both sides");

const plateName = (p) => (p.loose ? "Plate washer" : p.conn.endsWith(":base") ? "Base plate" : "Single plate");

/** Each fillet as straight runs in the model, for the solids in the IFC file: `leg` square, along `along`, from `at`. */
function weldRuns(whole, drawn) {
  const runs = (w) => {
    const size = w.size, plate = whole.byId.get(w.between[1]), main = whole.byId.get(w.between[0]);
    if (!plate || !main || !(size > 0)) return [];
    if (w.allRound) {
      // Beside every straight side of the column's section, on top of its plate.
      const top = plate.start[2] + plate.profile.t / 2;
      return main.profile.loops.flatMap((loop) => loop.flatMap((p, i) => {
        const q = loop[(i + 1) % loop.length], a = toWorld(main.frame, 0, p[0], p[1], main.voff), b = toWorld(main.frame, 0, q[0], q[1], main.voff), length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (length < size) return [];
        const along = [(b[0] - a[0]) / length, (b[1] - a[1]) / length, 0], side = [along[1], -along[0], 0];
        const outward = turnsLeft(loop) === (main.frame.x[2] > 0) ? side : side.map((v) => -v), flip = cross(along, outward)[2] > 0;
        return [flip ? { at: [a[0], a[1], top], along, side: outward, length, leg: size } : { at: [b[0], b[1], top], along: along.map((v) => -v), side: outward, length, leg: size }];
      }));
    }
    // Both faces of a plate that stands on edge against its support: the edge is the one nearer the support's own line.
    const { frame: f, profile: p, length } = plate, d = [main.frame.o[0] - f.o[0], main.frame.o[1] - f.o[1], main.frame.o[2] - f.o[2]], x = main.frame.x;
    const flat = d.map((v, i) => v - dot(d, x) * x[i]), toward = Math.sign(dot(flat, f.u)) || 1, away = f.u.map((v) => -v * toward);
    return [1, -1].map((face) => {
      const through = f.v.map((v) => v * face), corner = (k) => f.o.map((v, i) => v + f.u[i] * (toward * p.b) / 2 + through[i] * (p.t / 2) + f.x[i] * k), right = dot(cross(f.x, away), through) > 0;
      return right ? { at: corner(0), along: f.x, side: away, length, leg: size } : { at: corner(length), along: f.x.map((v) => -v), side: away, length, leg: size };
    });
  };
  return whole.welds.filter((w) => drawn.has(w.between[1])).map((w) => ({ id: `${w.conn}/weld`, name: `Weld ${w.conn}`, size: w.size, length: w.length, place: "shop", runs: runs(w) })).filter((w) => w.runs.length);
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const turnsLeft = (loop) => loop.reduce((n, p, i) => { const q = loop[(i + 1) % loop.length]; return n + p[0] * q[1] - q[0] * p[1]; }, 0) > 0;

/**
 * Builds a whole frame once and writes it out: a sheet and a machine file for each kind of piece, a cutting outline for
 * each plate, a sheet for each kind of assembly with something welded to it, the erection plan, elevations and field
 * connections, the anchor rods, the lists and the 3D model. All of them come from this one build. Pieces named in
 * `withheld` are built, so the plan can show where they are, and get no mark, sheet, machine file or line in a list.
 * With an `issue`, marks and sheets go on from `previous`: a sheet that shows nothing new is written as it was given out.
 */
export function runFrameCore({ state, withheld, names, units, paper, label, note, modelRevision, gaps, listGaps, date, legible, issue, previous, erection }) {
  const footer = `${label}. ${note}`, tab = "both sides of the plate to its support";
  i18n.init({ strings: {
    ...EN, ...WORDS, "shopdwg.tb.footer": footer, "shopdwg.tb.footer.ft": footer, "shopdwg.sheet-of": `Sheet ${ONE_SHEET}`, "sheet.tb.footer": footer, "sheet.tb.footer.ft": footer, "sheet.tb.sheet-of": ONE_SHEET,
    "conn.weld.tab": tab, "conn.weld.column-base": "all around the column to its base plate", "sheet.loose.title": "Field bolts through these plates. They are counted once for the job, in the bolt list",
    "sheet.plan.sub": "Looking down. Each member has its name in the model, then its assembly mark. Grid lines are as the model has them.",
  } });
  setSheetUnits(units);
  const whole = build(state), out = new Set(withheld), built = { ...whole, parts: whole.parts.filter((p) => !out.has(p.id)) }, base = {
    ...plain(built),
    placed: built.parts.map((p) => ({ id: p.id, start: toWorld(p.frame, 0, 0, 0, p.voff), middle: toWorld(p.frame, p.length / 2, 0, 0, p.voff), x: [...p.frame.x], u: [...p.frame.u], v: [...p.frame.v] })),
    copes: built.parts.flatMap((p) => (p.cuts || []).map((c) => ({ id: p.id, end: c.end, side: c.side, length: c.length, depth: c.depth, radius: c.r || 0 }))),
    bolts: whole.bolts.map((b) => ({ connection: b.conn, kind: b.kind, diameter: b.d, length: b.length, grip: b.grip, grade: b.grade, head: [...b.head], axis: [...b.axis] })),
    welds: whole.welds.map((w) => ({ connection: w.conn, kind: w.kind, size: w.size, length: w.length, between: [...w.between], both: w.both === true, around: w.allRound === true })),
  };
  const clashes = clashCheck(state, built).clashes.map((c) => ({ a: c.aPart, b: c.bPart, depthMm: c.depth }));
  if (base.errors.length || !built.parts.length) return { ...base, clashes, marks: [], assemblies: [], pieces: [], drawings: [], sheets: [], removed: [], ifc: "", lists: "", kept: [], missingText: i18n.missing() };
  // Marks given out with an issue are kept from one to the next. Without one they are good for this job alone, and say so.
  const marks = markParts(built, { tol: MARK_STEP, kept: previous?.marks ?? [] });
  const originOf = (n) => `Mutiny model revision ${n}`;
  const stampOf = (sheet, up, from) => [[label, 6, true, 0], [note, 2.5, false, 5], [originOf(from), 2.5, false, 9], ...gaps.map((g, i) => [g, 2.5, true, 13 + 4 * i])]
    .map(([s, h, bold, down]) => ({ k: "text", s, x: sheet.w - 16, y: sheet.h - up - down, h, bold, align: "right", rot: 0 }));
  /** A piece's revisions beside its title block, as on the other sheets: the last six, newest first. */
  const historyOf = (sheet, issues) => {
    const rows = issues.slice(-6).reverse(), x1 = sheet.w - 192, x0 = x1 - 108, row = 5.2, top = 10 + row * (rows.length + 1), at = [x0, x0 + 14, x0 + 36, x1];
    const line = (a, b, w) => ({ k: "path", pts: [a, b], w }), words = (s, x, y, bold) => ({ k: "text", s, x: x + 2, y, h: 2, bold, align: "left", rot: 0 });
    return rows.length ? [
      ...[...rows.keys(), rows.length, rows.length + 1].map((i) => line([x0, 10 + i * row], [x1, 10 + i * row], 0.25)), ...at.map((x) => line([x, 10], [x, top], 0.25)),
      ...["dwg.rev.rev", "dwg.rev.date", "dwg.rev.desc"].map((k, i) => words(EN[k], at[i], top - row + 1.6, true)),
      ...rows.flatMap((r, i) => [r.rev, r.date, r.note].map((v, k) => words(v, at[k], top - row * (i + 2) + 1.6, k === 0 && i === 0))),
    ] : [];
  };
  const pdf = (sheet, name, up, day, from, issues = []) => toPdfNow([{ ...sheet, items: [...sheet.items, ...historyOf(sheet, issues), ...stampOf(sheet, up, from)] }], { title: `${label} ${name}`, date: day ? new Date(day) : null });
  const weldText = (p) => { const w = built.welds.find((q) => p.conn && q.between[1] === p.id); return w ? `${sizeText(w.size)}${units === "mm" ? " mm" : ""} ${w.kind}, ${w.where}` : ""; };
  const where = new Map(names.map(([id, name]) => [id, out.has(id) ? `${name} WITHHELD` : `${name} ${marks.asmMark.get(id)}`]));
  const inPlan = (parts) => [{ ...whole, parts }, { ...marks, asmOf: new Map(whole.parts.map((p) => [p.id, mainOf(p)])), asmMark: where }];
  const mainOf = (p) => p.attachTo || p.id, middle = new Map(whole.parts.map((p) => [p.id, toWorld(p.frame, p.length / 2, 0, 0, p.voff)]));
  const own = { ...state, name: label };
  const kindsOf = fieldTypes(state, built, marks);
  /** The details a plan points to: those of its own beams. */
  const jointsOn = (ids) => { const on = new Set(ids); return kindsOf.map((g) => ({ ...g, spots: g.spots.filter((_s, i) => on.has(g.beams[i])) })); };
  /** Members for one plan, or for two where their names do not fit on one. A plate goes with its member. */
  const plansOf = (level, ids) => {
    const parts = whole.parts.filter((p) => ids.includes(mainOf(p))), drawn = drawingSet({ ...own, levels: [level] }, ...inPlan(parts), { paper, dims: CLEAR, only: ["plan"], joints: jointsOn(ids) }).sheets;
    if (!drawn.length) return [];
    if (ids.length < 2 || drawn.every((s) => legible(pdf(s, "plan", 18, "", modelRevision)))) return [ids];
    const at = (id, k) => middle.get(id)?.[k] ?? 0, span = (k) => Math.max(...ids.map((id) => at(id, k))) - Math.min(...ids.map((id) => at(id, k))), k = span(0) >= span(1) ? 0 : 1;
    const sorted = [...ids].sort((a, b) => at(a, k) - at(b, k)), breaks = sorted.map((_id, i) => i).filter((i) => i && at(sorted[i], k) - at(sorted[i - 1], k) > 1);   // cut between two lines of steel, never along one
    if (!breaks.length) return [ids];
    const half = breaks.reduce((best, i) => (Math.abs(i - ids.length / 2) < Math.abs(best - ids.length / 2) ? i : best));
    return [...plansOf(level, sorted.slice(0, half)), ...plansOf(level, sorted.slice(half))];
  };
  const reach = (level, all) => names.map(([id]) => id).filter((id) => { const z = middle.get(id)?.[2] ?? 0, p = whole.byId.get(id); return p && (p.type === "column" || all.reduce((best, l) => (Math.abs(l.z - z) < Math.abs(best.z - z) ? l : best)).name === level.name); });
  const plans = state.levels.flatMap((level) => { const cut = plansOf(level, reach(level, state.levels)); return cut.map((ids, i) => ({ ids, level: { ...level, name: cut.length > 1 ? `${level.name}, ${i + 1} of ${cut.length}` : level.name } })); });
  /** Every sheet, with the revisions it has had, as it was dated on `day`. */
  const draw = (issues, day, from, wanted) => {
    const told = { ...own, issues }, asked = { date: day, paper, dims: CLEAR, ref: `Mutiny rev ${from}`, numberOf: (r) => r.kind === "assembly" ? r.id.slice("assembly:".length) : null };
    const shop = !wanted || [...wanted].some((id) => id.startsWith("shop:")) ? shopSet(built, marks, { model: label, date: day, paper, weld: weldText, dims: CLEAR, issues, only: wanted ? (m) => wanted.has(`shop:${m}`) : null }).sheets : [];
    const numbered = (prefix) => { let n = 0; return () => `${prefix}-${++n}`; }, next = numbered("E");
    const sets = [
      ...shop.map((s) => ({ kind: "piece", name: s.mark, sheet: s, number: s.mark, up: 22 })),
      ...(!wanted || [...wanted].some((id) => id.startsWith("assembly:")) ? drawingSet(told, built, marks, { ...asked, only: ["assembly"] }).sheets.map((s) => ({ kind: "assembly", name: s.id.slice("assembly:".length), sheet: s, number: s.number, up: 18 })) : []),
      ...plans.flatMap(({ ids, level }) => drawingSet({ ...told, levels: [level] }, ...inPlan(whole.parts.filter((p) => ids.includes(mainOf(p)))), { ...asked, only: ["plan"], numberOf: next, joints: jointsOn(ids) }).sheets.map((s) => ({ kind: "plan", name: `plan-${level.name.replace(/[^a-z0-9]+/gi, "-")}`, sheet: s, number: s.number, up: 18 }))),
      ...(erection.length ? drawingSet({ ...told, levels: [...erection, ...state.levels] }, ...inPlan(whole.parts), { ...asked, only: ["elevation"], numberOf: next }).sheets.map((s) => ({ kind: "elevation", name: `grid-${s.id.split(":")[2]}`, sheet: s, number: s.number, up: 18 })) : []),
      ...drawingSet(told, built, marks, { ...asked, only: ["field"], numberOf: next, joints: kindsOf }).sheets.map((s, i) => ({ kind: "field", name: `field-connections-${i + 1}`, sheet: s, number: s.number, up: 18 })),
      ...drawingSet(told, built, marks, { ...asked, only: ["anchor"], numberOf: numbered("AR") }).sheets.map((s, i) => ({ kind: "anchor", name: i ? `anchor-rods-${i + 1}` : "anchor-rods", sheet: s, number: s.number, up: 18 })),
    ];
    return sets.filter((s) => !wanted || wanted.has(s.sheet.id));
  };
  const countOf = new Map([...marks.parts.map((r) => [`shop:${r.mark}`, r.count]), ...marks.assemblies.map((r) => [`assembly:${r.mark}`, r.count])]), says = (id) => [`x${countOf.get(id) ?? 1}`, ...gaps].join("|");
  const given = previous?.sheets ?? [], last = (id) => given.filter((x) => x.sheet === id).at(-1);
  let drawn, log = [];
  if (issue) {
    const first = draw(given, issue.date, modelRevision), same = (s) => { const was = last(s.sheet.id); return was && was.hash === s.sheet.hash && was.says === says(s.sheet.id) && was.number === s.number; };
    log = [...given, ...first.filter((s) => !same(s)).map((s) => ({ sheet: s.sheet.id, number: s.number, rev: issue.revision, date: issue.date, note: issue.note, hash: s.sheet.hash, says: says(s.sheet.id), modelRevision, ...(s.sheet.prints ? { parts: s.sheet.prints } : {}) }))];
    // A sheet that did not change goes out as it did before, so it is drawn on its own day.
    const latest = new Map(first.map((s) => [s.sheet.id, log.filter((x) => x.sheet === s.sheet.id).at(-1)])), days = new Map();
    for (const [id, x] of latest) { const key = `${x.date}|${x.modelRevision}`; days.set(key, (days.get(key) ?? new Set()).add(id)); }
    const again = new Map([...days].flatMap(([key, ids]) => { const [day, from] = key.split("|"); return draw(log, day, Number(from), ids).map((s) => [s.sheet.id, { ...s, day, from: Number(from), rev: latest.get(s.sheet.id).rev, changed: !same(first.find((q) => q.sheet.id === s.sheet.id)) }]); }));
    drawn = first.map((s) => again.get(s.sheet.id));
  } else drawn = draw([], date ? date.slice(0, 10) : "", modelRevision).map((s) => ({ ...s, day: date, from: modelRevision, rev: "", changed: true }));
  const sheets = drawn.map((s) => ({ id: s.sheet.id, kind: s.kind, name: s.name, number: s.number, title: s.sheet.title, scale: s.sheet.scale, rev: s.rev, changed: s.changed, date: s.day ? s.day.slice(0, 10) : "", rods: s.sheet.rods?.plates ?? null, pdf: pdf(s.sheet, `${s.kind} ${s.name}`, s.up, s.day, s.from, s.kind === "piece" ? log.filter((x) => x.sheet === s.sheet.id) : []) }));
  const pieces = marks.parts.map((row) => {
    const part = built.byId.get(row.ids[0]), sheet = sheets.find((q) => q.id === `shop:${row.mark}`), refused = ncRefusal(part);
    if (!sheet || refused) return { mark: row.mark, refused: refused || `no sheet for ${row.mark}` };
    return { mark: row.mark, pdf: sheet.pdf, rev: sheet.rev, nc1: writeNc1(part, { order: label, mark: row.mark, count: row.count, comment: `${label} ${row.mark}` }), ...(part.profile.kind === "PL" ? { dxf: `999\r\n${footer}. ${row.mark}\r\n${plateDxf(part, row.mark)}` } : {}) };
  });
  const lists = bomTables(marks, built.bolts), kinds = [...new Map(built.welds.map((w) => [`${weldKind(w)}|${w.size}`, w])).values()].sort((a, b) => weldKind(a).localeCompare(weldKind(b)) || a.size - b.size);
  const welds = [["Weld", "Size", "Places", "Total length"], ...kinds.map((k) => { const all = built.welds.filter((w) => w.size === k.size && weldKind(w) === weldKind(k)); return [weldKind(k), sizeText(k.size), String(all.length), lenText(all.reduce((n, w) => n + w.length, 0))]; })];
  return {
    ...base, clashes,
    marks: marks.parts.map((r) => ({ mark: r.mark, type: r.type, profile: r.profile, material: r.material, lengthMm: r.length, count: r.count, ids: [...r.ids] })),
    assemblies: marks.assemblies.map((r) => ({ mark: r.mark, main: r.main, members: [...r.members], count: r.count, weightKg: r.weight, ids: [...r.ids] })),
    pieces, drawings: sheets.map(({ id, kind, name, number, title, rev, date, changed }) => ({ id, kind, name, number, title, rev, date, changed })), sheets: sheets.filter((s) => s.kind !== "piece"), removed: [...new Set(given.map((x) => x.sheet))].filter((id) => !drawn.some((s) => s.sheet.id === id)), log,
    kept: issue ? keptFrom(marks, []) : [],
    ifc: writeIfc({ ...own, levels: erection.length ? erection : state.levels }, { ...built, parts: built.parts.map((p) => (p.type === "plate" ? { ...p, name: plateName(p) } : p)) }, marks, { name: `${label} ${state.name}`, label, now: new Date(date ?? 0), welds: weldRuns(whole, new Set(built.parts.map((p) => p.id))) }),
    lists: sectionsCsv([[footer, []], ...listGaps.map((g) => [g, []]), ["Material", lists.parts], ["Assemblies", lists.assemblies], ["Field bolts and anchor rods", lists.bolts], ["Shop welds", welds]]),
    missingText: i18n.missing(),
  };
}

/** How wide a sheet prints some words, in millimeters. */
export const sheetTextWidth = textWidth;
