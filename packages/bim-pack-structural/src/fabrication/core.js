// SPDX-License-Identifier: Apache-2.0
/**
 * The one door to the copied files in `third-party/`, whose license and notice are beside them. It runs their build, marks, shop drawing,
 * list and NC1 code on a plain state and returns plain data. Every value comes from the caller: nothing here
 * reads a clock, a file or the network. `core.d.ts` types it.
 */
import { billsOf } from "./bill.js";
import { erectionViews } from "./erection-details.js";
import { detailViews } from "./sheet-details.js";
import { columnWidth, templatePages } from "./sheet-template.js";
import * as i18n from "./third-party/app/i18n.js";
import EN from "./third-party/app/lang/en.js";
import { build } from "./third-party/app/build.js";
import { clashCheck } from "./third-party/app/clash.js";
import { BASEPLATE_DEFAULTS, CLIPANGLE_DEFAULTS, ENDPLATE_DEFAULTS, MOMENT_DEFAULTS, SHEARTAB_DEFAULTS, SPLICE_DEFAULTS } from "./third-party/app/connections.js";
import { plateDxf } from "./third-party/app/cutfile.js";
import { sectionsCsv } from "./third-party/app/csv.js";
import { PLAN_BAND, crossesBox, drawingSet, hull } from "./third-party/app/drawings.js";
import { fieldTypes } from "./third-party/app/field-details.js";
import { writeIfc } from "./third-party/app/ifc.js";
import { checkIds } from "./third-party/app/ids/check.js";
import { readIds } from "./third-party/app/ids/ids.js";
import { conform } from "./third-party/app/ifc/conform.js";
import { IfcFile } from "./third-party/app/ifc/model.js";
import { keptFrom } from "./third-party/app/kept-marks.js";
import { bomTables, markParts } from "./third-party/app/marks.js";
import { rowH, rowV } from "./third-party/app/dimrows.js";
import { ncRefusal, writeNc1 } from "./third-party/app/nc1.js";
import { textWidth, toPdfNow } from "./third-party/app/pdf.js";
import { toLocal, toWorld } from "./third-party/app/geom.js";
import { getProfile } from "./third-party/app/profiles.js";
import { contentHash } from "./third-party/app/issues.js";
import { paperName, paperOf } from "./third-party/app/paper.js";
import { inInches, lenText, levelText, plateText, scaleSteps, scaleText, setCapitals, setPrintScale, setSheetUnits, sizeText, unitText, weightText, weightUnit, wordsText } from "./third-party/app/sheet-units.js";
import { shopSet } from "./third-party/app/shop.js";
import { wrapText } from "./third-party/app/sideblock.js";

/** The settings a shear plate has. The adapter must give each one, so none of the copied code's own values is ever used. */
export const SHEAR_PLATE_SETTINGS = Object.freeze(Object.keys(SHEARTAB_DEFAULTS));

/** The same for every kind of connection, with the settings this repository added to the copied builders. */
export const CONNECTION_SETTINGS = Object.freeze(Object.fromEntries(Object.entries({
  sheartab: [SHEARTAB_DEFAULTS], baseplate: [BASEPLATE_DEFAULTS], endplate: [ENDPLATE_DEFAULTS, "fJoint"], moment: [MOMENT_DEFAULTS],
  clipangle: [CLIPANGLE_DEFAULTS, "boltLw", "boltLc"], splice: [SPLICE_DEFAULTS, "flangeW", "boltLf", "boltLw", "loose"],
}).map(([type, [own, ...added]]) => [type, Object.freeze([...Object.keys(own), ...added])])));

/** A section as the copied tables have it, mm and kg/m, or null. */
export function coreSection(name) {
  const p = getProfile(name);
  return p && p.kind === "I" ? { depth: p.d, flangeWidth: p.bf, webThickness: p.tw, flangeThickness: p.tf, rootRadius: p.r || 0, massKgPerM: p.mass } : null;
}

const hole = (p) => (h) => ({ x: h.x, y: h.y, diameter: h.d, face: h.face, round: !h.slot && !h.cone, world: worldOf(p, h) });
/** A hole's middle: in a web or a plate halfway through it, in a wide flange's or channel's flange on its outside, and in an angle's leg halfway through the leg. */
function worldOf(p, h) {
  const { kind, depth, width, t = 0, tw = 0 } = p.profile, web = kind === "L" ? (t - width) / 2 : kind === "C" ? (tw - width) / 2 : 0;
  const [u, v] = h.face === "web" ? [web, h.y] : h.face === "plate" ? [h.y, 0] : [h.y, kind === "L" ? (t - depth) / 2 : h.face === "top" ? depth / 2 : -depth / 2];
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

/** A big sheet is laid out small and printed `print` times larger: its letters, lines and views together, so the scale its title block says is the printed one. */
function printed({ w, h, items }, print) {
  const k = print || 1, at = ([x, y]) => [x * k, y * k];
  return k === 1 ? { w, h, items } : { w: w * k, h: h * k, items: items.map((it) => ({ ...it, ...(it.w === undefined ? {} : { w: it.w * k }), ...(it.dash ? { dash: it.dash.map((v) => v * k) } : {}), ...(it.k === "path" ? { pts: it.pts.map(at) } : it.k === "circle" ? { c: at(it.c), r: it.r * k } : { x: it.x * k, y: it.y * k, h: it.h * k }) })) };
}
/** The copied code keeps its sheet units and print size in module variables, so they are set again on every call. */
function setSheets(units, paper, strings) {
  setSheetUnits(units); setPrintScale(paperOf(paper).print); setCapitals(true);
  // Words are put in capitals before a sheet measures them. What stands in braces is filled in later and keeps its letters.
  const upper = (v) => (typeof v === "string" ? v.replace(/\{[^}]*\}|[^{]+/g, (s) => (s.startsWith("{") ? s : wordsText(s))) : Object.fromEntries(Object.entries(v).map(([k, q]) => [k, upper(q)])));
  i18n.init({ strings: Object.fromEntries(Object.entries(strings).map(([k, v]) => [k, /^(?:sheet|shopdwg|dwg|conn|cope|app)\b/.test(k) ? upper(v) : v])) });
}

const DASH = "-", PLATE_WELD = "both sides of the plate to its support";
/** What the bills write figures with, in the units of the sheets. */
const billWords = () => ({ size: sizeText, length: lenText, across: (mm) => inInches(() => lenText(mm)), plate: plateText, weight: weightText, unit: weightUnit() });
/** A bill's words as the sheets have them: capitals, with marks and units as they are. */
const lettered = (v) => (typeof v === "string" ? unitText(v) : Array.isArray(v) ? v.map(lettered) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, q]) => [k, k === "align" ? q : lettered(q)])) : v);
const scaleOf = ({ scale }) => (typeof scale === "string" ? scale : scale.length === scale.depth ? scaleText(scale.length) : `${scaleText(scale.length)} / ${scaleText(scale.depth)}`);
/** A sheet with its bill, title block and revisions, on as many pages as the bill needs. */
function templated({ sheet, bill, status, issues, title, paper, name, day }) {
  const { w, h } = sheet, [first, ...more] = templatePages({ width: w, height: h, bill, status, revisions: issues, title: { ...title, date: day ? day.slice(0, 10) : "", scale: scaleOf(sheet), paper: paperName(sheet.paper) } }, { textWidth, wrapText });
  return toPdfNow([{ w, h, items: [...sheet.items, ...first] }, ...more.map((items) => ({ w, h, items }))].map((s) => printed(s, paperOf(paper).print)), { title: name, date: day ? new Date(day) : null });
}

/** Builds the state once and writes the sheets, machine files and lists of the two parts asked for. */
export function runCore({ state, beamId, units, paper, label, note, origin, date, modelRevision }) {
  // Set again on every call: the copied code keeps its text and sheet units in module variables.
  const footer = `${label}. ${note}`;
  setSheets(units, paper, { ...EN, ...WORDS, "conn.weld.tab": PLATE_WELD });
  const built = build(state), base = plain(built), hard = base.errors;
  const plates = built.parts.filter((p) => p.conn), beam = built.byId.get(beamId);
  if (hard.length || !plates.length || !beam) return { ...base, marks: [], sheets: null, lists: "", missingText: i18n.missing() };
  const marks = provisional(markParts(built)), rowOf = (p) => marks.parts.find((r) => r.ids.includes(p.id));
  const weldText = (p) => { const w = built.welds.find((q) => p.conn && q.between.includes(p.id)); return w ? `${sizeText(w.size)}${units === "mm" ? " mm" : ""} ${w.kind}, ${w.where}` : ""; };
  const views = sheetViews(built, marks, { state, paper, stated: new Map(), north: null, withheld: [] }), bills = billsOf({ built, marks, connections: state.connections, details: [], words: billWords() });
  const set = shopSet(built, marks, { model: label, date: date ? date.slice(0, 10) : "", paper, block: { strip: columnWidth(paperOf(paper).w), views }, weld: weldText, dims: CLEAR });
  const write = (part, name) => {
    const row = rowOf(part), sheet = set.sheets.find((q) => q.mark === row.mark), refused = ncRefusal(part);
    if (!sheet || refused) return { mark: row.mark, refused: refused || `no sheet for ${row.mark}` };
    return {
      mark: row.mark,
      pdf: templated({ sheet, bill: lettered(bills.piece(sheet)), status: { label, note: unitText(`${note}. ${origin}`), gaps: [] }, issues: [], paper, name: `${label} ${name} ${row.mark}`, day: date,
        title: { title: `${name.toUpperCase()} ${row.mark}`, kind: KINDS.piece, number: row.mark, revision: "", model: state.name || DASH, modelRevision: String(modelRevision) } }),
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
  "dwg.anchor.title": "Anchor rod plan", "dwg.anchor.note2.free": "A name in brackets is the column's own in the model, where no two grid lines cross at it.", "dwg.anchor.note1": "Rod length = embedment + grout + plate + projection.", "dwg.anchor.sub": "Base plates, columns and anchor rods seen from above. Lowest top of plate {z}.",
  "sheet.parts.title": "Part list, for one assembly. {count} required", "sheet.asm.sub": { "=0": "{role} {profile} x {length} with no attached parts. {count} required", one: "{role} {profile} x {length} with {n} attached part. {count} required", other: "{role} {profile} x {length} with {n} attached parts. {count} required" },
  "shopdwg.sub.off": "{role} {profile} x {length}, {count} required",
  "sheet.view.3d": "3D view, near side (not to scale)", "sheet.view.3d-far": "3D view, far side (not to scale)",
  "sheet.field.sub": "One detail of each kind, with the places it stands for beside it and its number on the plan. Field bolts only. Shop welds are on the assembly drawings.",
"sheet.field.sheartab": "Single plate connection", "conn.role.sheartab": "Single plate", "conn.weld.beam-end": "all around the beam's end to its plate", "conn.weld.mo": "both sides of the flange plate to its support", "sheet.field.endplate": "End plate connection", "sheet.field.clipangle": "Double angle connection", "sheet.field.moment": "Flange plates and single plate connection", "sheet.field.splice": "Bolted splice", "sheet.field.places": "{n} required", "sheet.sub.ga": "Erection drawing",
};

/** What each kind of drawing is, for its title block. */
const KINDS = { piece: "Shop drawing, single part", assembly: "Shop drawing, assembly", plan: "Erection drawing", elevation: "Erection drawing", field: "Erection drawing, field connections", anchor: "Erection drawing, anchor rods" };

/** Welds are drawn and listed by what they are: a plate's two sides, or all around a column's foot. */
const weldKind = (w) => (w.allRound ? "fillet, all around" : "fillet, both sides");

/** What a piece of a connection is, for the 3D model: by its connection's kind and which of its pieces it is. */
function pieceName(p, kind) {
  if (kind === "baseplate") return p.loose ? "Plate washer" : "Base plate";
  if (kind === "splice") return /\.f[tb]$/.test(p.id) ? "Flange splice plate" : "Web splice plate";
  if (kind === "moment" && !p.id.endsWith(".plate")) return "Flange plate";
  return kind === "endplate" ? "End plate" : kind === "clipangle" ? "Clip angle" : "Single plate";
}

/** The outside of a section for the fillet round it. Short pieces of a curve the caller drew are one run, no shorter than the fillet's leg. */
function weldLine(profile, leg) {
  const ring = profile.loops[0], far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  if (profile.source !== "model") return ring;
  const out = [ring[0]];
  ring.slice(1).forEach((p, i) => { if (far(p, out[out.length - 1]) >= leg || far(p, ring[(i + 2) % ring.length]) >= leg) out.push(p); });
  return out;
}

/** Each fillet as straight runs in the model, for the solids in the IFC file: `leg` square, along `along`, from `at`. */
function weldRuns(whole, drawn) {
  const runs = (w) => {
    const size = w.size, plate = whole.byId.get(w.between[1]), main = whole.byId.get(w.between[0]);
    if (!plate || !main || !(size > 0)) return [];
    if (w.allRound) {
      // Beside every straight side of the member's section, on the face of its plate.
      const out = dot(add(middleOf(main), middleOf(plate), -1), plate.frame.v) > 0 ? plate.frame.v : plate.frame.v.map((v) => -v), face = add(middleOf(plate), out, plate.profile.t / 2), x = main.frame.x, ends = dot(x, out) > 0;
      const reach = dot(add(face, main.frame.o, -1), x);
      return [weldLine(main.profile, size)].flatMap((loop) => loop.flatMap((p, i) => {
        const q = loop[(i + 1) % loop.length], a = toWorld(main.frame, reach, p[0], p[1], main.voff), b = toWorld(main.frame, reach, q[0], q[1], main.voff), length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        if (length < size) return [];
        const along = [0, 1, 2].map((k) => (b[k] - a[k]) / length), side = cross(along, out);
        const outward = turnsLeft(loop) === ends ? side : side.map((v) => -v), flip = dot(cross(along, outward), out) > 0;
        return [flip ? { at: a, along, side: outward, length, leg: size } : { at: b, along: along.map((v) => -v), side: outward, length, leg: size }];
      }));
    }
    // Both faces of a plate that stands on edge against its support: the edge is the one against the support.
    const { frame: f, profile: p } = plate, edge = weldedEdge(plate, main), { by, on, toward, half, length } = edge, away = by.map((v) => -v * toward), middle = middleOf(plate);
    return [1, -1].map((face) => {
      const through = f.v.map((v) => v * face), corner = (k) => middle.map((v, i) => v + by[i] * toward * half + through[i] * (p.t / 2) + on[i] * (k - length / 2)), right = dot(cross(on, away), through) > 0;
      return right ? { at: corner(0), along: on, side: away, length, leg: size } : { at: corner(length), along: on.map((v) => -v), side: away, length, leg: size };
    });
  };
  const nth = new Map(), named = whole.welds.map((w) => { const n = (nth.get(w.conn) ?? 0) + 1; nth.set(w.conn, n); return { w, id: `${w.conn}/weld${n > 1 ? `-${n}` : ""}`, name: `Weld ${w.conn}${n > 1 ? ` ${n}` : ""}` }; });
  return named.filter(({ w }) => drawn.has(w.between[1])).map(({ w, id, name }) => ({ id, name, size: w.size, length: w.length, place: "shop", runs: runs(w) })).filter((w) => w.runs.length);
}
/** The edge of a plate that is against its support: one of its long sides, or one of its ends. Only a beam's web holds one, so there the way is square to the web, however deep the beam is. */
function weldedEdge(plate, main) {
  const f = plate.frame, d = add(main.frame.o, middleOf(plate), -1), x = main.frame.x, w = main.frame.u, flat = Math.abs(x[2]) > 0.7 ? add(d, x, -dot(d, x)) : w.map((k) => k * dot(d, w)), end = Math.abs(dot(flat, f.x)) > Math.abs(dot(flat, f.u));
  const by = end ? f.x : f.u;
  return { end, by, on: end ? f.u : f.x, toward: Math.sign(dot(flat, by)) || 1, half: (end ? plate.length : plate.profile.b) / 2, length: end ? plate.profile.b : plate.length };
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const turnsLeft = (loop) => loop.reduce((n, p, i) => { const q = loop[(i + 1) % loop.length]; return n + p[0] * q[1] - q[0] * p[1]; }, 0) > 0;

const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k), middleOf = (p) => toWorld(p.frame, p.length / 2, 0, 0, p.voff);

/** The part of a piece a hole is in, in words. */
const facePlace = (p, h) => (p.profile.kind === "PL" ? "plate" : p.profile.kind === "L" ? (h.face === "bottom" ? "flat leg" : "upright leg") : h.face === "top" || h.face === "bottom" ? `${h.face} flange` : "web");

/** What the cuts, end details and plate views ask of the build, answered from it alone. */
function sheetViews(built, marks, job) {
  const weldFor = (p) => (p.conn && !p.loose ? built.welds.find((w) => w.between[1] === p.id) ?? null : null), foot = (p) => !!weldFor(p)?.allRound, based = (p) => foot(p) && p.conn.endsWith(":base"), upright = (p) => Math.abs(p.frame.x[2]) > 0.7;
  /** A single plate as its own sheet shows it: which way across it its support is, and which end of it is up. */
  const lies = (p) => {
    const w = weldFor(p), main = w && !w.allRound && built.byId.get(w.between[0]);
    if (!main) return null;
    const { end, toward } = weldedEdge(p, main);
    return { weld: end ? 0 : toward, end: end ? toward : 0, top: !end && Math.abs(p.frame.x[2]) > 0.7 ? Math.sign(p.frame.x[2]) : 0 };
  };
  const tools = { rowH, rowV, textWidth, wrapText, lenText, sizeText, scaleText, scaleSteps, inInches, words: unitText };
  const views = detailViews(tools, {
    foot, footName: (p) => (based(p) ? "BASE PLATE" : "END PLATE"), lies, weldFor, weldOf: (p) => weldFor(p)?.size ?? 0,
    rolled: (p) => p.profile.kind === "I",
    endName: (p, end) => (upright(p) ? ((end === "start") === (p.frame.x[2] > 0) ? "BOTTOM" : "TOP") : end === "start" ? "LEFT END" : "RIGHT END"),
    /** Which way from a plate standing on edge its beam's web is, across the member it is welded to: the face the web lies against. */
    bears: (p, G) => {
      const beam = built.bolts.find((b) => b.conn === p.conn), web = built.parts.find((q) => q.type === "beam" && q.holes.some((h) => h.conn === p.conn));
      if (!beam || !web) return 0;
      const at = middleOf(p), d = add(web.frame.o, at, -1), off = add(d, web.frame.x, -dot(d, web.frame.x)), f = G.main.frame, thin = Math.abs(dot(p.frame.v, f.u)) > 0.7 ? f.u : f.v;
      return Math.sign(dot(off, thin));
    },
  });
  const notStated = "Weld procedure, filler metal and inspection, and surface preparation and paint: not stated.", shop = "Welds on this drawing are made in the shop.";
  /** What each piece's own notes say, besides its views. */
  const said = (p, weld) => {
    const cope = p.cuts.filter((c) => c.kind === "cope").map((c) => `Cope ${lenText(c.length)} x ${lenText(c.depth)}, R${lenText(c.r || 0)}`), sizes = new Map();
    for (const h of p.holes) { const key = `Ø${sizeText(h.d)} in the ${facePlace(p, h)}`; sizes.set(key, (sizes.get(key) ?? 0) + 1); }
    return [...[...sizes].map(([what, n]) => `${n} x ${what}`), ...(weld ? [`Weld: ${weld}`] : []), ...cope];
  };
  const plate = (p) => [
    ...(!lies(p) ? [] : [`Hatching marks the welded edge. ${lies(p)?.top ? "TOP is the end that is up when the beam is in place. " : ""}Both faces are alike.`]),
    ...(p.loose ? ["Ships loose."] : [!weldFor(p) ? "Bolted on in the shop." : foot(p) ? "Welded on in the shop." : "Welded on in the shop, before its beam is bolted to it in the field."]), "Edge preparation, hole making and flatness: not stated.", notStated,
  ];
  const member = (p) => [`Dimensions along the piece run from its ${upright(p) ? "bottom" : "left end"}. Heights are from its edges.`, ...(p.holes.length ? [p.profile.kind === "L" ? "The leg shown upright is the near one." : "The face shown is the near side of the web."] : ["No holes or cuts. What is welded on is on the assembly drawing."]), ...(p.profile.inexact ? [`Drawn with square corners: ${p.profile.inexact}. No machine file is made from this shape.`] : []), ...(p.profile.simplified ? [`The section is drawn from its listed sizes: ${p.profile.simplified}.`] : []), "Mill and cutting tolerances, camber and finish: not stated."];
  const topOf = (p) => middleOf(p)[2] + (Math.abs(p.frame.v[2]) * (p.profile.depth ?? 0) + Math.abs(p.frame.u[2]) * (p.profile.width ?? 0)) / 2, site = erectionViews(views, { ...job, built, marks, toLocal, topOf, middleOf, levelText, lenText, sizeText, textWidth, hull, crosses: crossesBox, print: paperOf(job.paper).print ?? 1, metric: job.metric === true, band: PLAN_BAND });
  return {
    // Two patterns side by side get a taller strip, so their details are as large as one alone.
    ...views, ...site, stripRoom: paperOf(job.paper).h < 300 ? 128 : new Set(built.parts.filter(based).map((p) => marks.partMark.get(p.id))).size > 1 ? 135 : 112,
    plate: (items, p, room) => views.plate(items, p, { ...room, notes: [...said(p, room.weld), ...plate(p)] }), member: (items, p, room) => views.member(items, p, { ...room, notes: [...said(p, room.weld), ...member(p)] }),
    scaleOf: () => ({ length: views.scale(), depth: views.scale() }),
    assembly: (S, G, room) => views.assembly(S, G, { ...room, notes: [...room.notes, `Dimensions along the member run from its ${upright(G.main) ? `bottom${G.boxes.some((b) => based(b.part)) ? ", the underside of the base plate" : ""}` : `left end${G.boxes.some((b) => foot(b.part)) ? ", the outside of its end plate where it has one there" : ""}`}.`, "A plate seen on edge stands at the distance given from the member's center line to the face its beam's web lies against, and along the member to its left face.", `${G.boxes.some((b) => weldFor(b.part)) ? `${shop} ` : ""}${G.bolts.some((b) => b.shop) ? "Bolts through the member itself are put in at the shop. The other holes" : "Holes in plates"} are for field bolts.`, notStated] }),
    /** The sides an assembly is shown from in 3D: each side of the web that has something on it. */
    sides: (G) => { const web = (G.main.profile.tw ?? 0) / 2, far = G.boxes.filter((b) => b.center[1] > web).length; return [...(far < G.boxes.length ? [false] : []), ...(far ? [true] : [])]; }, inInches,
    weldLength: (w) => (w.allRound ? "" : inInches(() => lenText(w.length / (w.both ? 2 : 1)))),
    marks,
  };
}

/** The steel itself, and what a caller may see of it. */
function builtFrame(state, withheld) {
  const whole = build(state), out = new Set(withheld), built = { ...whole, parts: whole.parts.filter((p) => !out.has(p.id)) }, base = {
    ...plain(built),
    placed: built.parts.map((p) => ({ id: p.id, start: toWorld(p.frame, 0, 0, 0, p.voff), middle: toWorld(p.frame, p.length / 2, 0, 0, p.voff), x: [...p.frame.x], u: [...p.frame.u], v: [...p.frame.v] })),
    copes: built.parts.flatMap((p) => (p.cuts || []).map((c) => ({ id: p.id, end: c.end, side: c.side, length: c.length, depth: c.depth, radius: c.r || 0 }))),
    bolts: whole.bolts.map((b) => ({ connection: b.conn, kind: b.kind, diameter: b.d, length: b.length, grip: b.grip, grade: b.grade, head: [...b.head], axis: [...b.axis], shop: b.shop === true })),
    welds: whole.welds.map((w) => ({ connection: w.conn, kind: w.kind, size: w.size, length: w.length, between: [...w.between], both: w.both === true, around: w.allRound === true })),
  };
  return { whole, built, out, base };
}
const markRows = (marks) => ({
  marks: marks.parts.map((r) => ({ mark: r.mark, type: r.type, profile: r.profile, material: r.material, lengthMm: r.length, count: r.count, ids: [...r.ids] })),
  assemblies: marks.assemblies.map((r) => ({ mark: r.mark, main: r.main, members: [...r.members], count: r.count, weightKg: r.weight, ids: [...r.ids] })),
});
/** The same steel and marks as the files have, and where its welds run, without a sheet. */
export function runFrameParts({ state, withheld, units, paper, previous }) {
  setSheets(units, paper, { ...EN, ...WORDS });
  const { whole, built, base } = builtFrame(state, withheld);
  if (base.errors.length || !built.parts.length) return { ...base, clashes: [], marks: [], assemblies: [], runs: [] };
  return { ...base, clashes: clashesOf(state, built), ...markRows(markParts(built, { tol: MARK_STEP, kept: previous?.marks ?? [] })), runs: weldRuns(whole, new Set(built.parts.map((p) => p.id))).map((w) => ({ id: w.id, runs: w.runs.map((r) => ({ ...r, at: [...r.at], along: [...r.along], side: [...r.side] })) })) };
}
const clashesOf = (state, built) => clashCheck(state, built).clashes.map((c) => ({ a: c.aPart, b: c.bPart, depthMm: c.depth }));

/**
 * Builds a whole frame once and writes it out: a sheet and a machine file for each kind of piece, a cutting outline for
 * each plate, a sheet for each kind of assembly with something welded to it, the erection plan, elevations and field
 * connections, the anchor rods, the lists and the 3D model. All of them come from this one build. Pieces named in
 * `withheld` are built, so the plan can show where they are, and get no mark, sheet, machine file or line in a list.
 * With an `issue`, marks and sheets go on from `previous`: a sheet that shows nothing new is written as it was given out.
 */
export function runFrameCore({ state, facts, withheld, names, units, paper, label, note, modelRevision, gaps, listGaps, date, legible, issue, previous, erection, titleBlock, hardware, north, turnDeg }) {
  const footer = `${label}. ${note}`;
  setSheets(units, paper, {
    ...EN, ...WORDS, "shopdwg.tb.footer": footer, "shopdwg.tb.footer.ft": footer, "shopdwg.sheet-of": `Sheet ${ONE_SHEET}`, "sheet.tb.footer": footer, "sheet.tb.footer.ft": footer, "sheet.tb.sheet-of": ONE_SHEET,
    "conn.weld.tab": PLATE_WELD, "sheet.loose.shop": "in the shop", "conn.weld.column-base": "all around the column to its base plate", "sheet.loose.title": "Field bolts through these plates. They are counted once for the job, in the bolt list",
    "sheet.plan.sub": "Erection plan, looking down. Each member has its assembly mark and its section. Grid lines are as the model has them.", "sheet.elev.sub": "Each member has its assembly mark and its section.",
  });
  const { whole, built, out, base } = builtFrame(state, withheld);
  const clashes = clashesOf(state, built);
  if (base.errors.length || !built.parts.length) return { ...base, clashes, marks: [], assemblies: [], pieces: [], drawings: [], sheets: [], removed: [], ifc: "", lists: "", kept: [], missingText: i18n.missing() };
  // Marks given out with an issue are kept from one to the next. Without one they are good for this job alone, and say so.
  const marks = markParts(built, { tol: MARK_STEP, kept: previous?.marks ?? [] });
  const strip = columnWidth(paperOf(paper).w), views = sheetViews({ ...built, parts: whole.parts }, marks, { state, paper, stated: hardware, north, turnDeg, withheld, names, metric: units === "mm" }), block = { strip, views }, big = (sheet) => printed(sheet, paperOf(paper).print), plainPdf = (sheet) => toPdfNow([big(sheet)], { title: label, date: null });
  /** The sheet with its bill, title block and revisions, on as many pages as the bill needs. */
  const pdf = ({ sheet, kind, name, number, bill }, day, from, rev, issues) => {
    const own = kind === "piece" ? marks.parts.find((q) => q.mark === sheet.mark) : null;
    return templated({ sheet, bill, status: { label, note: unitText(note), gaps: gaps.map(unitText) }, issues, paper, name: `${label} ${kind} ${name}`, day, title: {
      ...titleBlock, title: own ? `${built.byId.get(own.ids[0]).role.toUpperCase()} ${own.mark}` : sheet.title.toUpperCase(), kind: KINDS[kind], number, revision: rev, model: state.name, modelRevision: String(from),
    } });
  };
  const weldText = (p) => { const w = built.welds.find((q) => p.conn && q.between[1] === p.id); return w ? `${sizeText(w.size)}${units === "mm" ? " mm" : ""} ${w.kind}, ${w.where}` : ""; };
  const where = new Map(names.map(([id, name]) => [id, out.has(id) ? `${name} WITHHELD` : marks.asmMark.get(id)]));
  const inPlan = (parts) => [{ ...whole, parts }, { ...marks, asmOf: new Map(whole.parts.map((p) => [p.id, mainOf(p)])), asmMark: where }];
  const mainOf = (p) => p.attachTo || p.id, middle = new Map(whole.parts.map((p) => [p.id, toWorld(p.frame, p.length / 2, 0, 0, p.voff)]));
  const own = { ...state, name: label }, typeOf = new Map(state.connections.map((c) => [c.id, c.type]));
  // A plate welded to a member that is held back is still welded in the shop: only its member is missing here.
  const atSite = { ...built, welds: built.welds.filter((w) => !w.between.some((id) => out.has(id))) }, kindsOf = fieldTypes({ ...state, connections: state.connections.map((c) => (hardware.has(c.id) ? { ...c, says: JSON.stringify(hardware.get(c.id)) } : c)) }, atSite, marks), bills = billsOf({ built, marks, connections: state.connections, details: kindsOf, words: billWords(), hardware, names, faces: views.columnFaces });
  /** The details a plan points to: those of its own beams. */
  const jointsOn = (ids, level) => { const on = new Set(ids); return kindsOf.map((g) => ({ ...g, spots: g.spots.filter((s, i) => on.has(g.beams[i]) && isHome(g.beams[i], s, level)) })); };
  /** A column stands on many plans, so what joins two of its lengths is on the plan nearest to it alone. */
  const nearestTo = (z) => state.levels.reduce((best, l) => (Math.abs(l.z - z) < Math.abs(best.z - z) ? l : best)), isHome = (id, at, level) => whole.byId.get(id)?.type !== "column" || nearestTo(at[2]).z === level.z;
  /** Members for one plan, or for as many as it takes where one would be too small to read or its names would not fit. A plate goes with its member. */
  const plansOf = (level, ids) => {
    const parts = whole.parts.filter((p) => ids.includes(mainOf(p))), drawn = drawingSet({ ...own, levels: [level], part: ids.length < reach(level, state.levels).length ? {} : null }, ...inPlan(parts), { paper, block, dims: CLEAR, only: ["plan"], joints: jointsOn(ids, level) }).sheets;
    if (!drawn.length) return [];
    if (ids.length < 2 || drawn.every((s) => !views.tooSmall(s.per) && legible(plainPdf(s)))) return [ids];
    const at = (id, k) => middle.get(id)?.[k] ?? 0, span = (k) => Math.max(...ids.map((id) => at(id, k))) - Math.min(...ids.map((id) => at(id, k))), k = span(0) >= span(1) ? 0 : 1;
    const sorted = [...ids].sort((a, b) => at(a, k) - at(b, k)), breaks = sorted.map((_id, i) => i).filter((i) => i && at(sorted[i], k) - at(sorted[i - 1], k) > 1);   // cut between two lines of steel, never along one
    if (!breaks.length) return [ids];
    const half = breaks.reduce((best, i) => (Math.abs(i - ids.length / 2) < Math.abs(best - ids.length / 2) ? i : best));
    return [...plansOf(level, sorted.slice(0, half)), ...plansOf(level, sorted.slice(half))];
  };
  const reach = (level, all) => names.map(([id]) => id).filter((id) => { const z = middle.get(id)?.[2] ?? 0, p = whole.byId.get(id); return p && (p.type === "column" || all.reduce((best, l) => (Math.abs(l.z - z) < Math.abs(best.z - z) ? l : best)).name === level.name); });
  const plans = state.levels.flatMap((level) => { const cut = plansOf(level, reach(level, state.levels)); return cut.map((ids, i) => ({ ids, here: i, cut, level: { ...level, name: cut.length > 1 ? `${level.name}, ${i + 1} of ${cut.length}` : level.name } })); });
  /** What a plan in parts says of the others: the steel of each, and its drawing number. A level has one drawing for each of its parts, in this order. */
  const partOf = ({ here, cut }) => (cut.length < 2 ? null : { here, sheets: cut.map((ids) => Object.assign(ids.flatMap((id) => { const p = whole.byId.get(id); return p ? [p.start, p.end].map((q) => [q[0], q[1]]) : []; }), { number: plans.findIndex((q) => q.ids === ids) + 1, joined: cut.flatMap((other, i) => (other !== ids && state.connections.some((c) => (ids.includes(c.beam) && other.includes(c.column)) || (ids.includes(c.column) && other.includes(c.beam))) ? [i] : [])) })) });
  /** Levels at one height share a line. */
  const heights = [...erection, ...state.levels, ...views.heights()].sort((a, b) => a.z - b.z).reduce((all, l) => { const same = all.find((k) => Math.abs(k.z - l.z) <= 1); if (same) same.name = same.name.split(" / ").includes(l.name) ? same.name : `${same.name} / ${l.name}`; else all.push({ ...l }); return all; }, []);
  /** Every sheet, with the revisions it has had, as it was dated on `day`. */
  const draw = (issues, day, from, wanted) => {
    const told = { ...own, issues }, asked = { date: day, paper, block, dims: CLEAR, ref: `Mutiny rev ${from}`, numberOf: (r) => r.kind === "assembly" ? r.id.slice("assembly:".length) : null };
    const shop = !wanted || [...wanted].some((id) => id.startsWith("shop:")) ? shopSet(built, marks, { model: label, date: day, paper, block, weld: weldText, dims: CLEAR, issues, only: wanted ? (m) => wanted.has(`shop:${m}`) : null }).sheets : [];
    const numbered = (prefix) => { let n = 0; return () => `${prefix}-${++n}`; }, next = numbered("E");
    const sets = [
      ...shop.map((s) => ({ kind: "piece", name: s.mark, sheet: s, number: s.mark, bill: bills.piece(s) })),
      ...(!wanted || [...wanted].some((id) => id.startsWith("assembly:")) ? drawingSet(told, built, marks, { ...asked, only: ["assembly"] }).sheets.map((s) => ({ kind: "assembly", name: s.id.slice("assembly:".length), sheet: s, number: s.number, bill: bills.assembly(s, s.id.slice("assembly:".length)) })) : []),
      ...plans.flatMap(({ ids, level, here, cut }) => drawingSet({ ...told, levels: [level], part: partOf({ here, cut }) }, ...inPlan(whole.parts.filter((p) => ids.includes(mainOf(p)))), { ...asked, only: ["plan"], numberOf: next, joints: jointsOn(ids, level) }).sheets.map((s) => ({ kind: "plan", name: `plan-${level.name.replace(/[^a-z0-9]+/gi, "-")}`, sheet: s, number: s.number, bill: bills.erection(s, (id, at) => isHome(id, at, level)) }))),
      ...(erection.length ? drawingSet({ ...told, levels: heights }, ...inPlan(whole.parts), { ...asked, only: ["elevation"], numberOf: next }).sheets.map((s) => ({ kind: "elevation", name: `grid-${s.line}${s.nth ? `-${s.nth}-of-${s.of}` : ""}`, sheet: s, number: s.number, bill: bills.erection(s, null) })) : []),
      ...drawingSet(told, atSite, marks, { ...asked, only: ["field"], numberOf: next, joints: kindsOf }).sheets.reduce((all, s, i) => [...all, { kind: "field", name: `field-connections-${i + 1}`, sheet: s, number: s.number, bill: bills.field(all.reduce((n, q) => n + q.sheet.field.length, 0), s.field.length) }], []),
      ...drawingSet(told, built, marks, { ...asked, only: ["anchor"], numberOf: numbered("AR") }).sheets.map((s, i) => ({ kind: "anchor", name: i ? `anchor-rods-${i + 1}` : "anchor-rods", sheet: s, number: s.number, bill: bills.anchor(s) })),
    ];
    // A plan lists where its details and the elevations are.
    let shownSo = 0;
    // The elevations run on in one row, each grid line in the order of its sheet.
    const rods = sets.filter((s) => s.kind === "anchor"), lines = sets.filter((s) => s.kind === "elevation"), onLine = [...new Set(lines.map((s) => s.sheet.line))], faces = lines.length ? [[`GRID${onLine.length > 1 ? "S" : ""} ${onLine.join(", ")}`, `ELEVATION${lines.length > 1 ? "S" : ""}`, lines.length > 1 ? `${lines[0].number} TO ${lines[lines.length - 1].number}` : lines[0].number]] : [];
    const span = (from, n) => (n > 1 ? `D${from} TO D${from + n - 1}` : `D${from}`), at = [...sets.filter((s) => s.kind === "field").map((s) => { const n = s.sheet.field.length, first = shownSo + 1; shownSo += n; return [span(first, n), "FIELD CONNECTIONS", s.number]; }), ...faces, ...(rods.length ? [["ALL COLUMNS", `ANCHOR ROD PLAN${rods.length > 1 ? "S" : ""}`, rods.length > 1 ? `${rods[0].number} TO ${rods[rods.length - 1].number}` : rods[0].number]] : [])];
    for (const s of sets) if (s.kind === "plan") s.bill = { sections: [...s.bill.sections, { title: "OTHER DRAWINGS", head: ["WHERE", "WHAT", "DRAWING"], align: ["left", "grow", "left"], rows: at }] };
    for (const s of sets) s.bill = lettered(s.bill);
    return sets.filter((s) => !wanted || wanted.has(s.sheet.id));
  };
  const countOf = new Map([...marks.parts.map((r) => [`shop:${r.mark}`, r.count]), ...marks.assemblies.map((r) => [`assembly:${r.mark}`, r.count])]), says = ({ sheet, bill, kind }) => [`x${countOf.get(sheet.id) ?? 1}`, ...(kind === "piece" ? [] : [contentHash(bill.sections.flatMap((q) => [q.title, ...q.rows.flat(), ...(q.total ?? [])]).map((s) => ({ k: "text", s, x: 0, y: 0, h: 0, align: "left" })))]), ...gaps, ...Object.values(titleBlock).filter(Boolean)].join("|");
  const given = previous?.sheets ?? [], last = (id) => given.filter((x) => x.sheet === id).at(-1);
  let drawn, log = [];
  if (issue) {
    const first = draw(given, issue.date, modelRevision), same = (s) => { const was = last(s.sheet.id); return was && was.hash === s.sheet.hash && was.says === says(s) && was.number === s.number; };
    log = [...given, ...first.filter((s) => !same(s)).map((s) => ({ sheet: s.sheet.id, number: s.number, rev: issue.revision, date: issue.date, note: issue.note, hash: s.sheet.hash, says: says(s), modelRevision, ...(s.sheet.prints ? { parts: s.sheet.prints } : {}) }))];
    // A sheet that did not change goes out as it did before, so it is drawn on its own day.
    const latest = new Map(first.map((s) => [s.sheet.id, log.filter((x) => x.sheet === s.sheet.id).at(-1)])), days = new Map();
    for (const [id, x] of latest) { const key = `${x.date}|${x.modelRevision}`; days.set(key, (days.get(key) ?? new Set()).add(id)); }
    const again = new Map([...days].flatMap(([key, ids]) => { const [day, from] = key.split("|"); return draw(log, day, Number(from), ids).map((s) => [s.sheet.id, { ...s, day, from: Number(from), rev: latest.get(s.sheet.id).rev, changed: !same(first.find((q) => q.sheet.id === s.sheet.id)) }]); }));
    drawn = first.map((s) => again.get(s.sheet.id));
  } else drawn = draw([], date ? date.slice(0, 10) : "", modelRevision).map((s) => ({ ...s, day: date, from: modelRevision, rev: "", changed: true }));
  const sheets = drawn.map((s) => ({ id: s.sheet.id, kind: s.kind, name: s.name, number: s.number, title: s.sheet.title, scale: s.sheet.scale, rev: s.rev, changed: s.changed, date: s.day ? s.day.slice(0, 10) : "", rods: s.sheet.rods?.plates ?? null, bill: s.bill, pdf: pdf(s, s.day, s.from, s.rev, log.filter((x) => x.sheet === s.sheet.id)) }));
  const pieces = marks.parts.map((row) => {
    const part = built.byId.get(row.ids[0]), sheet = sheets.find((q) => q.id === `shop:${row.mark}`), refused = ncRefusal(part);
    if (!sheet) return { mark: row.mark, refused: `no sheet for ${row.mark}` };
    return { mark: row.mark, pdf: sheet.pdf, rev: sheet.rev, ...(refused ? { nc1: null, refusedNc1: refused } : { nc1: writeNc1(part, { order: label, mark: row.mark, count: row.count, comment: `${label} ${row.mark}` }) }), ...(part.profile.kind === "PL" ? { dxf: `999\r\n${footer}. ${row.mark}\r\n${plateDxf(part, row.mark)}` } : {}) };
  });
  const lists = bomTables(marks, built.bolts.filter((b) => !b.shop)), atShop = built.bolts.filter((b) => b.shop), kinds = [...new Map(built.welds.map((w) => [`${weldKind(w)}|${w.size}`, w])).values()].sort((a, b) => weldKind(a).localeCompare(weldKind(b)) || a.size - b.size);
  const welds = [["Weld", "Size", "Places", "Total length"], ...kinds.map((k) => { const all = built.welds.filter((w) => w.size === k.size && weldKind(w) === weldKind(k)); return [weldKind(k), sizeText(k.size), String(all.length), lenText(all.reduce((n, w) => n + w.length, 0))]; })];
  return {
    ...base, clashes,
    ...markRows(marks),
    pieces, drawings: sheets.map(({ id, kind, name, number, title, rev, date, changed, bill }) => ({ id, kind, name, number, title, rev, date, changed, bill })), sheets: sheets.filter((s) => s.kind !== "piece"), removed: [...new Set(given.map((x) => x.sheet))].filter((id) => !drawn.some((s) => s.sheet.id === id)), log,
    kept: issue ? keptFrom(marks, []) : [],
    ifc: writeIfc({ ...own, levels: erection.length ? erection : state.levels }, { ...built, parts: built.parts.map((p) => (p.conn ? { ...p, name: pieceName(p, typeOf.get(p.conn)) } : p)) }, marks, { name: `${label} ${state.name}`, label, now: new Date(date ?? 0), welds: weldRuns(whole, new Set(built.parts.map((p) => p.id))), facts }),
    lists: sectionsCsv([[footer, []], ...listGaps.map((g) => [g, []]), ["Material", lists.parts], ["Assemblies", lists.assemblies], ["Field bolts and anchor rods", lists.bolts], ...(atShop.length ? [["Shop bolts", bomTables(marks, atShop).bolts]] : []), ["Shop welds", welds]]),
    missingText: i18n.missing(),
  };
}

/** How wide a sheet prints some words, in millimeters. */
export const sheetTextWidth = textWidth;

/** A finished 3D model file, opened once for every check of it. It throws for anything that is not an IFC4X3 file. */
export const openIfc = (text) => IfcFile.open(new TextEncoder().encode(text));
/** What the standard's own tables say is wrong with its lines: unknown kinds, missing values, values that are not in a list, lines that are not there. */
export const ifcFaults = (file) => [...file.errors.map((e) => ({ id: 0, text: e.message })), ...conform(file).errors.map(({ id, text }) => ({ id, text }))];
/** The file against a written information requirement (IDS 1.0). A requirement that cannot be read as one is refused, never skipped. */
export function checkInformation(requirements, file) {
  // The copied reader takes any root called ids. A document of another standard, or of a later one, is not this one.
  if (!/<(?:[\w-]+:)?ids\b[^>]*="http:\/\/standards\.buildingsmart\.org\/IDS"/.test(requirements)) throw new Error("the information requirements are not an IDS 1.0 document");
  const ids = readIds(requirements);
  if (ids.issues.length) throw new Error(`the information requirements are not in order: ${ids.issues.map((q) => q.text).join("; ")}`);
  return checkIds(ids, file, { now: () => 0 }).specs.map((s) => ({ name: s.name, applicable: s.applicable, lacking: !!s.specFailure, versionMismatch: s.versionMismatch, failures: s.failures.map((f) => ({ id: f.id, name: f.name, facets: f.facets.map((q) => ({ asks: q.text, code: q.code, found: q.found })) })) }));
}
