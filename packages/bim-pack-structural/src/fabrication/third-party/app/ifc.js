/* SPDX-License-Identifier: Apache-2.0 */
/**
 * ifc.js: IFC 4.3 export, written by hand as ISO 10303-21 (STEP) text. No DOM, no library.
 *
 *   writeIfc(state, built, marks, { name, now, label, welds, facts }) -> string
 *
 * MutinyBIM change: steel only. Footings, reinforcement, hand welds and stairs are left out, shop and field welds are
 * written as IfcFastener (.WELD.) solids the caller lays out, every element carries its Mutiny ID, and the file names Mutiny.
 * MutinyBIM change: IFC4X3_ADD2 where the original was IFC4. `facts` is what the caller knows of each element beside its shape: where it
 * comes from, what a bolt or weld joins, which bolt a hole is for. Connections are IfcRelConnectsWithRealizingElements, rolled
 * sections IfcMaterialProfileSetUsage, and shop bolts and welds are in the assembly they leave the shop with.
 *
 * Spatial structure: IfcProject, IfcSite, IfcBuilding, one IfcBuildingStorey per level. Each element is contained in the
 * highest storey at or below its lowest point. Length unit millimeter. Steel parts are IfcBeam, IfcColumn, IfcMember or
 * IfcPlate, each an extruded profile. Holes and copes are IfcOpeningElement + IfcRelVoidsElement. Tag = part mark. Plates
 * welded to a member are grouped with it in an IfcElementAssembly (.FACTORY.), Tag = assembly mark. Bolts and anchor rods
 * are IfcMechanicalFastener. GlobalIds come from the job's name and the part ids, so the same model gives the same ids.
 */
import { copeDepthAt, copeSloped, filletLoop } from './cope.js';
import { add, mul, sub, cross, norm, dot, len, toWorld } from './geom.js';
import { t } from './i18n.js';
import { arcOf } from './plate.js';
import { cutLength } from './curve.js';
import { formed as formedAt, turnAt as foldAt, sideLoop } from './bend.js';   // a plate bent on a press brake
import { holeSpot } from './drawings.js';
import { slotDir, slotLoop, wallOf } from './slot.js';

/**
 * The string token the hand-written IFC writers have always produced: `''` and `\\` doubled,
 * printable ASCII as it is, every other character its own \X2\ run (a surrogate pair is one run of two units; no \X4\), null and undefined
 * an empty string. Not the same bytes as formatString (which merges runs and writes \X4\), so those writers keep their files byte for byte.
 */
function S(str) {
  let out = '';
  for (const ch of String(str ?? '')) {
    const c = ch.codePointAt(0);
    if (c === 39) out += "''";
    else if (c === 92) out += '\\\\';
    else if (c >= 32 && c < 127) out += ch;
    else {
      const units = [];
      for (let i = 0; i < ch.length; i++) units.push(ch.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0'));
      out += '\\X2\\' + units.join('') + '\\X0\\';
    }
  }
  return "'" + out + "'";
}

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

/** 128 bits from a string (cyrb128) → a 22-character IFC GlobalId. */
export function guidFor(seed) {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < seed.length; i++) {
    const k = seed.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067); h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213); h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067); h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213); h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4; h2 ^= h1; h3 ^= h1; h4 ^= h1;
  let n = 0n;
  for (const h of [h1, h2, h3, h4]) n = (n << 32n) | BigInt(h >>> 0);
  let s = '';
  for (let i = 0; i < 22; i++) { s = B64[Number(n & 63n)] + s; n >>= 6n; }
  return s;
}

/** A STEP real: always with a decimal point. */
export function R(v) {
  if (!Number.isFinite(v)) return '0.';
  let s = Number((Math.abs(v) < 1e-9 ? 0 : v).toFixed(6)).toString();
  if (s.includes('e')) { const [m, e] = s.split('e'); s = (m.includes('.') ? m : m + '.') + 'E' + e; }
  else if (!s.includes('.')) s += '.';
  return s;
}
const E = (v) => '.' + v + '.';

class Step {
  constructor() { this.lines = []; this.n = 0; this.cache = new Map(); }
  add(s) { this.n++; this.lines.push('#' + this.n + '=' + s + ';'); return '#' + this.n; }
  /** Shared entities (points, directions) written once. */
  once(s) { if (!this.cache.has(s)) this.cache.set(s, this.add(s)); return this.cache.get(s); }
  pt(p) { return this.once('IFCCARTESIANPOINT((' + p.map(R).join(',') + '))'); }
  /** A direction the whole building hangs on: to more places than a piece's own. */
  dirOf(d) { return this.add('IFCDIRECTION((' + d.map((v) => (Number.isInteger(v) ? v + '.' : v.toFixed(12))).join(',') + '))'); }
  dir(d) { return this.once('IFCDIRECTION((' + d.map(R).join(',') + '))'); }
}

const anyPerp = (a) => norm(Math.abs(a[2]) < 0.9 ? cross([0, 0, 1], a) : cross([1, 0, 0], a));

export function writeIfc(state, built, marks, { name, now, label, welds = [], facts = {} }) {
  const kindOf = new Map(facts.kinds), about = new Map((facts.about || []).map((a) => [a.id, a.sets])), shipsWith = new Map(facts.shipsWith), holesIn = new Map();
  for (const h of facts.holes || []) holesIn.set(h.piece, [...(holesIn.get(h.piece) || []), h]);
  const w = new Step();
  const given = new Map(facts.globalIds), seed = (k) => guidFor(name + '|' + k), idOf = (mutiny, k) => given.get(mutiny) ?? seed(k);   // MutinyBIM change: an element's GlobalId is the caller's, from its own ID alone
  const O = w.pt([0, 0, 0]), DZ = w.dir([0, 0, 1]), DX = w.dir([1, 0, 0]);
  const WCS = w.add('IFCAXIS2PLACEMENT3D(' + O + ',$,$)');
  const ctx = w.add("IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05," + WCS + ',$)');
  const body = w.add("IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*," + ctx + ',$,.MODEL_VIEW.,$)');
  const units = [
    w.add('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)'), w.add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)'),
    w.add('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)'), w.add('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)'),
    w.add('IFCSIUNIT(*,.MASSUNIT.,.KILO.,.GRAM.)'),
  ];
  const ua = w.add('IFCUNITASSIGNMENT((' + units.join(',') + '))');
  const project = w.add('IFCPROJECT(' + S(seed('project')) + ',$,' + S(name) + ',' + S(label) + ',$,$,' + S(label) + ',(' + ctx + '),' + ua + ')');
  const siteLP = w.add('IFCLOCALPLACEMENT($,' + WCS + ')');
  const site = w.add('IFCSITE(' + S(seed('site')) + ",$,'Site',$,$," + siteLP + ',$,$,.ELEMENT.,$,$,$,$,$)');
  const way = ((facts.turnDeg || 0) * Math.PI) / 180, bldLP = w.add('IFCLOCALPLACEMENT(' + siteLP + ',' + (way ? w.add('IFCAXIS2PLACEMENT3D(' + O + ',' + DZ + ',' + w.dirOf([Math.cos(way), Math.sin(way), 0]) + ')') : WCS) + ')');
  const bld = w.add('IFCBUILDING(' + S(seed('building')) + ",$,'Building',$,$," + bldLP + ',$,$,.ELEMENT.,$,$,$)');
  w.add('IFCRELAGGREGATES(' + S(seed('rel-site')) + ',$,$,$,' + project + ',(' + site + '))');
  w.add('IFCRELAGGREGATES(' + S(seed('rel-bld')) + ',$,$,$,' + site + ',(' + bld + '))');
  const levels = [...state.levels].sort((a, b) => a.z - b.z);
  const storeys = levels.map((lv, i) => {
    const lp = w.add('IFCLOCALPLACEMENT(' + bldLP + ',' + w.add('IFCAXIS2PLACEMENT3D(' + w.pt([0, 0, lv.z]) + ',$,$)') + ')');
    const id = w.add('IFCBUILDINGSTOREY(' + S(seed('storey' + i + lv.name)) + ',$,' + S(lv.name) + ',$,$,' + lp + ',$,$,.ELEMENT.,' + R(lv.z) + ')');
    return { lv, lp, id, contents: [] };
  });
  w.add('IFCRELAGGREGATES(' + S(seed('rel-storeys')) + ',$,$,$,' + bld + ',(' + storeys.map((s) => s.id).join(',') + '))');
  const storeyFor = (z) => { let s = storeys[0]; for (const t of storeys) if (t.lv.z <= z + 0.5) s = t; return s; };

  /** Local placement relative to a storey: origin p (world), axis z, ref x. */
  const place = (st, p, axis, ref) => {
    const loc = w.pt([p[0], p[1], p[2] - st.lv.z]);
    return w.add('IFCLOCALPLACEMENT(' + st.lp + ',' + w.add('IFCAXIS2PLACEMENT3D(' + loc + ',' + w.dir(axis) + ',' + w.dir(ref) + ')') + ')');
  };
  const shape = (items, type = 'SweptSolid', c = body, id = 'Body') => {
    const rep = w.add('IFCSHAPEREPRESENTATION(' + c + ',' + S(id) + ',' + S(type) + ',(' + items.join(',') + '))');
    return w.add('IFCPRODUCTDEFINITIONSHAPE($,$,(' + rep + '))');
  };
  const pos2 = (x, y) => w.add('IFCAXIS2PLACEMENT2D(' + w.pt([x, y]) + ',$)');
  const extrude = (profile, depth, posZ = 0) => w.add('IFCEXTRUDEDAREASOLID(' + profile + ',' + w.add('IFCAXIS2PLACEMENT3D(' + w.pt([0, 0, posZ]) + ',$,$)') + ',' + DZ + ',' + R(depth) + ')');

  const profileDef = (p, voff) => {
    const pos = pos2(0, voff), nm = S(p.name);
    // MutinyBIM change: a section the caller read has its own curves, and one with sloped flanges its own contour
    const curve = (v) => (v > 0 ? R(v) : '$');
    if (p.slope) return w.add('IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,' + nm + ',' + loopCurve(p.loops[0].map(([u, v]) => [u, v + voff])) + ')');
    switch (p.kind) {
      case 'I': return w.add('IFCISHAPEPROFILEDEF(.AREA.,' + nm + ',' + pos + ',' + [p.bf, p.d, p.tw, p.tf].map(R).join(',') + ',' + (p.r > 0 ? R(p.r) : '$') + ',' + curve(p.toe) + ',$)');
      case 'C': return w.add('IFCUSHAPEPROFILEDEF(.AREA.,' + nm + ',' + pos + ',' + [p.d, p.bf, p.tw, p.tf].map(R).join(',') + ',' + curve(p.r) + ',' + curve(p.toe) + ',$)');
      case 'L': return w.add('IFCLSHAPEPROFILEDEF(.AREA.,' + nm + ',' + pos + ',' + [p.h ?? p.b, p.b, p.t].map(R).join(',') + ',' + curve(p.r) + ',' + curve(p.toe) + ',$)');
      case 'RHS': return w.add('IFCRECTANGLEHOLLOWPROFILEDEF(.AREA.,' + nm + ',' + pos + ',' + [p.b, p.h, p.t, p.ri, p.ro].map(R).join(',') + ')');
      case 'CHS': return w.add('IFCCIRCLEHOLLOWPROFILEDEF(.AREA.,' + nm + ',' + pos + ',' + R(p.D / 2) + ',' + R(p.t) + ')');
      case 'PL': return w.add('IFCRECTANGLEPROFILEDEF(.AREA.,' + nm + ',' + pos + ',' + R(p.b) + ',' + R(p.t) + ')');
      default: throw new Error(t('ifcout.err.profile', { kind: p.kind }));
    }
  };

  /** One closed loop of a plate's outline as a bounded curve. */
  const loopCurve = (loop) => {
    if (!loop.some((q) => q[2])) { const pts = loop.map((q) => w.pt([q[0], q[1]])); return w.add('IFCPOLYLINE((' + [...pts, pts[0]].join(',') + '))'); }
    const pts = [], idx = [];
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length], g = arcOf(a, b, a[2] || 0);
      const i0 = pts.push([a[0], a[1]]);
      if (!g) { idx.push(['IFCLINEINDEX', i0, 1]); continue; }
      const m = g.a0 + g.sweep / 2;
      pts.push([g.c[0] + g.r * Math.cos(m), g.c[1] + g.r * Math.sin(m)]);
      idx.push(['IFCARCINDEX', i0, 2]);
    }
    const n = pts.length;
    const segs = idx.map(([k, i0, len]) => k + '((' + Array.from({ length: len + 1 }, (_, j) => ((i0 - 1 + j) % n) + 1).join(',') + '))');
    const list = w.add('IFCCARTESIANPOINTLIST2D((' + pts.map((p) => '(' + p.map(R).join(',') + ')').join(',') + '),$)');   // MutinyBIM change: IFC4X3 has a second value here
    return w.add('IFCINDEXEDPOLYCURVE(' + list + ',(' + segs.join(',') + '),.F.)');
  };
  /** A shaped plate's solid in the part's placement (X = u, Y = v, Z = x): profile (x, u) extruded along v. */
  const outlineSolid = (part) => {
    const o = part.outline, nm = S(part.profileName), t2 = part.profile.t;
    const profile = o.inner?.length
      ? w.add('IFCARBITRARYPROFILEDEFWITHVOIDS(.AREA.,' + nm + ',' + loopCurve(o.pts) + ',(' + o.inner.map(loopCurve).join(',') + '))')
      : w.add('IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,' + nm + ',' + loopCurve(o.pts) + ')');
    const pos = w.add('IFCAXIS2PLACEMENT3D(' + w.pt([0, part.voff - t2 / 2, 0]) + ',' + w.dir([0, 1, 0]) + ',' + w.dir([0, 0, 1]) + ')');
    return w.add('IFCEXTRUDEDAREASOLID(' + profile + ',' + pos + ',' + DZ + ',' + R(t2) + ')');
  };
  /** A bent plate's solid (bend.js): its side, seen along the bend lines (part x, v), extruded across its width (X = u). */
  const bentSolid = (part) => {
    const loop = sideLoop(part.bends, part.profile.t, part.length).map(([x, v]) => [x, -v]);   // the profile's y is −v (axis u × reference x)
    const profile = w.add('IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,' + S(part.profileName) + ',' + loopCurve(loop) + ')');
    const pos = w.add('IFCAXIS2PLACEMENT3D(' + w.pt([-part.profile.b / 2, part.voff, 0]) + ',' + DX + ',' + DZ + ')');
    return w.add('IFCEXTRUDEDAREASOLID(' + profile + ',' + pos + ',' + DZ + ',' + R(part.profile.b) + ')');
  };
  const memberRec = new Map((state.members || []).map((m) => [m.id, m]));

  const voids = [];
  const materials = new Map();
  const psets = [], asmPsets = [];
  const elementOf = new Map();
  const PRED = { IfcBeam: '.BEAM.', IfcColumn: '.COLUMN.', IfcMember: '.USERDEFINED.', IfcPlate: '.USERDEFINED.' };
  /** The standard's own kind where it has one, or else the kind in words. */
  const KIND = { 'base plate': '.BASE_PLATE.', 'flange splice plate': '.SPLICE_PLATE.', 'web splice plate': '.SPLICE_PLATE.' };
  const profileSets = new Map(), usages = new Map(), byMutiny = new Map(), inAssembly = new Map();
  const depthSet = (part) => {   // one section of one grade, and where in it the element's own line runs
    const p = part.profile, key = part.profileName + '|' + part.material, half = (p.depth ?? p.d ?? p.h ?? p.D ?? 0) / 2;
    if (!profileSets.has(key)) profileSets.set(key, w.add('IFCMATERIALPROFILESET(' + S(part.profileName) + ',$,(' + w.add('IFCMATERIALPROFILE(' + S(part.profileName) + ',$,' + materialOf(part.material) + ',' + profileDef(p, 0) + ',$,$)') + '),$)'));
    const point = Math.abs(part.voff) < 1e-6 ? '5' : Math.abs(part.voff + half) < 1e-6 ? '8' : '$', k = key + '|' + point;
    if (!usages.has(k)) usages.set(k, { set: w.add('IFCMATERIALPROFILESETUSAGE(' + profileSets.get(key) + ',' + point + ',$)'), els: [] });
    return usages.get(k);
  };
  const mats = new Map(), materialOf = (grade) => { if (!mats.has(grade)) mats.set(grade, w.add('IFCMATERIAL(' + S(grade) + ",$,'steel')")); return mats.get(grade); };
  for (const part of built.parts) {
    const st = storeyFor(Math.min(part.start[2], part.end[2]));   // lowest point of the part's reference line
    const f = part.frame;
    const lp = place(st, f.o, f.x, f.u);
    let solid = part.outline ? outlineSolid(part) : part.bends ? bentSolid(part) : extrude(profileDef(part.profile, part.voff), part.length);
    // mitre ends: clip the extrusion by each cut plane (local X = u, Y = v + voff, Z = x; the face is x = x0 + ku·u + kv·v)
    for (const end of ['start', 'end']) {
      const c = part.endCuts && part.endCuts[end];
      if (!c || c.saddle) continue;   // a saddle cut is no plane: the file has the tube to its long point
      const sg = end === 'start' ? -1 : 1, nrm = norm([-sg * c.ku, -sg * c.kv, sg]);
      const pl = w.add('IFCPLANE(' + w.add('IFCAXIS2PLACEMENT3D(' + w.pt([0, part.voff, c.x0]) + ',' + w.dir(nrm) + ',' + w.dir(anyPerp(nrm)) + ')') + ')');
      solid = w.add('IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,' + solid + ',' + w.add('IFCHALFSPACESOLID(' + pl + ',.F.)') + ')');
    }
    const mark = marks.partMark.get(part.id) || '';
    const nm = part.name ? part.name : part.role;
    const id = w.add(part.ifc.toUpperCase() + '(' + S(idOf(part.id, 'part' + part.id)) + ',$,' + S(nm) + ',$,' + S(kindOf.get(part.id) && !KIND[kindOf.get(part.id)] ? kindOf.get(part.id) : part.profileName) + ',' + lp + ',' + shape([solid], ['start', 'end'].some((e) => part.endCuts?.[e] && !part.endCuts[e].saddle) ? 'Clipping' : 'SweptSolid') + ',' + S(mark) + ',' + (KIND[kindOf.get(part.id)] || PRED[part.ifc]) + ')');
    byMutiny.set(part.id, id);
    elementOf.set(part.id, { id, st, lp });
    if (part.ifc === 'IfcPlate') { if (!materials.has(part.material)) materials.set(part.material, []); materials.get(part.material).push(id); } else depthSet(part).els.push(id);
    psets.push([id, [['Status', 'IFCLABEL', label], ['MutinyId', 'IFCLABEL', part.id], ['PartMark', 'IFCLABEL', mark], ['AssemblyMark', 'IFCLABEL', marks.asmMark.get(marks.asmOf.get(part.id)) || ''], ['Profile', 'IFCLABEL', part.profileName], ['Length', 'IFCLENGTHMEASURE', cutLength(part)], ['Weight', 'IFCMASSMEASURE', part.weight], ['Phase', 'IFCINTEGER', part.phase || 1]]]);
    const rec = part.member && memberRec.get(part.member);   // FX.852
    if (rec?.weld > 0 && part.attachTo) {
      const props = psets[psets.length - 1][1], wd = built.welds.find((x) => x.member === rec.attach && x.between?.[1] === part.id);
      props.push(['WeldSize', 'IFCLENGTHMEASURE', rec.weld]);
      props.push(['WeldKind', 'IFCLABEL', wd?.kind || 'fillet'], ['WeldedTo', 'IFCLABEL', marks.partMark.get(rec.attach) || '']);   // FX.1152: readable for other software; the import reads WeldSize
      if (wd?.length > 0) props.push(['WeldLength', 'IFCLENGTHMEASURE', wd.length]);
    }
    if (rec?.role) psets[psets.length - 1][1].push(['BuiltUp', 'IFCTEXT', JSON.stringify({ role: rec.role, ...(rec.builtup || {}) })]);
    if (rec?.role) psets[psets.length - 1][1].push(['BuiltUpRole', 'IFCLABEL', rec.role]);
    // holes
    const p = part.profile;
    part.holes.forEach((h, i) => {
      const at = holeSpot(p, h), depth = at.t + 2;   // 1 mm past the steel on each side
      let c = [at.u, at.v + part.voff, h.x], axis = at.axis === 'u' ? [1, 0, 0] : [0, 1, 0];
      if (part.bends) { const [v, x] = formedAt(part.bends, 0, h.x), a = foldAt(part.bends, h.x); c = [h.y, part.voff + v, x]; axis = [0, Math.cos(a), -Math.sin(a)]; }   // a bent plate: where the bends put the hole
      const start = sub(c, mul(axis, depth / 2));
      const along = h.slot ? (([c1, s1]) => (h.face === 'web' ? [0, s1, c1] : [s1, 0, c1]))(slotDir(h)) : anyPerp(axis);   // a slot's profile runs along its own x
      const olp = w.add('IFCLOCALPLACEMENT(' + lp + ',' + w.add('IFCAXIS2PLACEMENT3D(' + w.pt(start) + ',' + w.dir(axis) + ',' + w.dir(along) + ')') + ')');
      const circ = h.slot ? w.add('IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,' + loopCurve(slotLoop({ x: 0, y: 0, d: h.d, slot: { run: h.slot.run, a: 0 } })) + ')') : w.add('IFCCIRCLEPROFILEDEF(.AREA.,$,' + pos2(0, 0) + ',' + R(h.d / 2) + ')');
      const mid = toWorld(f, c[2], c[0], c[1]), fact = (holesIn.get(part.id) || []).reduce((best, q) => { const d = len(sub(q.at, mid)); return !best || d < best.d ? { d, q } : best; }, null)?.q;   // the caller's name for it, and its bolt's
      const op = w.add('IFCOPENINGELEMENT(' + S(idOf(fact?.id, 'hole' + (fact?.id ?? part.id + ':' + i))) + ",$," + S(fact ? 'Hole ' + fact.id : 'Hole') + ",$,'bolt hole'," + olp + ',' + shape([extrude(circ, depth)]) + ',$,.OPENING.)');
      voids.push([id, op, 'hole' + (fact?.id ?? part.id + ':' + i)]);
      if (fact) psets.push([op, [['Status', 'IFCLABEL', label], ['MutinyId', 'IFCLABEL', fact.id], ['Bolt', 'IFCLABEL', fact.bolt], ['HoleDiameter', 'IFCPOSITIVELENGTHMEASURE', h.d], ['Made', 'IFCLABEL', 'shop'], ...(fact.type ? [['HoleType', 'IFCLABEL', fact.type]] : [])]]);   // i18n-ignore (IFC property values, a data format)
    });
    // MutinyBIM change: a cope has an ID and says its size
    const copeId = (c) => part.id + '/' + c.end + '/' + c.side + '-cope', said = (c, op) => psets.push([op, [['Status', 'IFCLABEL', label], ['MutinyId', 'IFCLABEL', copeId(c)], ['CopeLength', 'IFCPOSITIVELENGTHMEASURE', c.length], ['CopeDepth', 'IFCPOSITIVELENGTHMEASURE', c.depth], ['Made', 'IFCLABEL', 'shop']]]);   // i18n-ignore (IFC property values, a data format)
    part.cuts.forEach((c, i) => {
      if (c.kind !== 'cope') return;
      const sg = c.side === 'top' ? 1 : -1;
      if (copeSloped(c) || c.r > 0) {   // a cut at an angle: the notch seen from the side (part x, v), extruded across the width. MutinyBIM change: also a level one whose inside corner has a radius
        const h = p.depth / 2, x0 = c.end === 'start' ? -1 : part.length - c.length, x1 = c.end === 'start' ? c.length : part.length + 1;
        const cutV = (x) => sg * (h - copeDepthAt(c, c.end === 'start' ? x : part.length - x)), out = sg * (h + 1);
        const loop = [[x0, out], [x1, out], [x1, cutV(x1)], [x0, cutV(x0)]].map(([x, v]) => [x, -v]);   // the profile's y is -v (axis u x reference x)
        const prof = w.add('IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,' + loopCurve(filletLoop(loop, c.end === 'start' ? [0, 0, c.r || 0, 0] : [0, 0, 0, c.r || 0])) + ')');
        const olp = w.add('IFCLOCALPLACEMENT(' + lp + ',' + w.add('IFCAXIS2PLACEMENT3D(' + w.pt([-(p.width + 2) / 2, part.voff, 0]) + ',' + DX + ',' + DZ + ')') + ')');
        const op = w.add('IFCOPENINGELEMENT(' + S(idOf(copeId(c), 'cope' + part.id + ':' + i)) + ',$,' + S('Cope ' + copeId(c)) + ",$,'cope'," + olp + ',' + shape([extrude(prof, p.width + 2)]) + ',$,.OPENING.)');
        voids.push([id, op, 'cope' + part.id + ':' + i]); said(c, op);
        return;
      }
      const vC = part.voff + sg * (p.depth / 2 - c.depth / 2 + 0.5);
      const x0 = c.end === 'start' ? -1 : part.length - c.length;
      const olp = w.add('IFCLOCALPLACEMENT(' + lp + ',' + w.add('IFCAXIS2PLACEMENT3D(' + w.pt([0, vC, x0]) + ',$,$)') + ')');
      const rect = w.add('IFCRECTANGLEPROFILEDEF(.AREA.,$,' + pos2(0, 0) + ',' + R(p.width + 2) + ',' + R(c.depth + 1) + ')');
      const op = w.add('IFCOPENINGELEMENT(' + S(idOf(copeId(c), 'cope' + part.id + ':' + i)) + ',$,' + S('Cope ' + copeId(c)) + ",$,'cope'," + olp + ',' + shape([extrude(rect, c.length + 1)]) + ',$,.OPENING.)');
      voids.push([id, op, 'cope' + part.id + ':' + i]); said(c, op);
    });
  }
  for (const [el, op, k] of voids) w.add('IFCRELVOIDSELEMENT(' + S(seed('void' + k)) + ',$,$,$,' + el + ',' + op + ')');

  // assemblies: a member with plates welded to it
  for (const a of marks.assemblies) {
    for (const mainId of a.ids) {
      const subs = built.parts.filter((p) => marks.asmOf.get(p.id) === mainId && p.id !== mainId);
      const main = elementOf.get(mainId);
      if (!subs.length) { main.st.contents.push(main.id); continue; }
      const asm = w.add('IFCELEMENTASSEMBLY(' + S(idOf(mainId + '/assembly', 'asm' + mainId)) + ',$,' + S(a.mark) + ",$,'Assembly'," + w.add('IFCLOCALPLACEMENT(' + main.st.lp + ',' + WCS + ')') + ',$,' + S(a.mark) + ',.FACTORY.,.NOTDEFINED.)');
      inAssembly.set(mainId, { asm, ids: [main.id, ...subs.map((s) => elementOf.get(s.id).id)] });
      if (!memberRec.get(built.byId.get(mainId)?.member)?.builtup) asmPsets.push([asm, 'asm' + mainId, [['Status', 'IFCLABEL', label], ['MutinyId', 'IFCLABEL', mainId + '/assembly'], ['AssemblyMark', 'IFCLABEL', a.mark], ['MainPiece', 'IFCLABEL', mainId], ['Weight', 'IFCMASSMEASURE', a.weight]]]);   // i18n-ignore (IFC property values, a data format)
      main.st.contents.push(asm);
      // FX.1152: a built-up beam says so on its assembly, with the depths at both ends (the import reads the plates' own sets)
      const mrec = memberRec.get(built.byId.get(mainId)?.member);
      if (mrec?.builtup) {
        const bu = mrec.builtup, bot = (state.members || []).find((q) => q.attach === mrec.id && q.role === 'bottom');
        asmPsets.push([asm, 'asm' + mainId, [['AssemblyMark', 'IFCLABEL', a.mark], ['BuiltUpBeam', 'IFCLABEL', 'tapered welded I-beam'],   // i18n-ignore (an IFC property value, a data format)
          ['WebDepthStart', 'IFCLENGTHMEASURE', bu.d0], ['WebDepthEnd', 'IFCLENGTHMEASURE', bu.d1],
          ['FlangeWidth', 'IFCLENGTHMEASURE', bu.bf], ['FlangeThickness', 'IFCLENGTHMEASURE', bu.tf], ['WebThickness', 'IFCLENGTHMEASURE', bu.tw], ...(bot?.weld > 0 ? [['WeldKind', 'IFCLABEL', 'fillet'], ['WeldSize', 'IFCLENGTHMEASURE', bot.weld]] : [])]]);   // i18n-ignore (IFC property values, a data format)
      }
    }
  }

  // MutinyBIM change: a piece whose own member is withheld has no assembly here, and stands on its storey
  for (const part of built.parts) { const main = marks.asmOf.get(part.id); if (main !== undefined && main !== part.id && !elementOf.has(main)) { const { id, st } = elementOf.get(part.id); st.contents.push(id); } }
  /** What the shop puts on goes with its assembly, the rest with its storey. */
  const hold = (st, id, mutiny) => { byMutiny.set(mutiny, id); const own = inAssembly.get(shipsWith.get(mutiny)); (own ? own.ids : st.contents).push(id); };
  // fasteners
  const nthBolt = new Map();   // a connection's bolts are numbered within it, so its ids stay when another connection goes
  built.bolts.forEach((b) => {
    const from = b.conn || b.loose, i = nthBolt.get(from) || 0;
    nthBolt.set(from, i + 1);
    const st = storeyFor(Math.min(b.head[2], b.head[2] + b.axis[2] * b.length));
    const lp = place(st, b.head, b.axis, anyPerp(b.axis));
    const circ = w.add('IFCCIRCLEPROFILEDEF(.AREA.,$,' + pos2(0, 0) + ',' + R(b.d / 2) + ')');
    const name = (b.kind === 'ANCHORBOLT' ? 'Anchor rod ' : 'Bolt ') + Number(b.d.toFixed(2)) + ' x ' + Number(b.length.toFixed(2)) + ' ' + b.grade;   // i18n-ignore (IFC element name, a data format)
    const mutiny = from + '/' + (b.kind === 'ANCHORBOLT' ? 'rod-' : 'bolt-') + (i + 1);
    const id = w.add('IFCMECHANICALFASTENER(' + S(idOf(mutiny, 'bolt' + from + ':' + i)) + ',$,' + S(name) + ',$,' + S(b.grade) + ',' + lp + ',' + shape([extrude(circ, b.length)]) + ',$,' + R(b.d) + ',' + R(b.length) + ',' + E(b.kind) + ')');
    hold(st, id, mutiny);
    if (!materials.has(b.grade)) materials.set(b.grade, []);   // MutinyBIM change: a bolt's and a rod's grade is its material too, as a plate's is
    materials.get(b.grade).push(id);
    psets.push([id, [['Status', 'IFCLABEL', label], ['MutinyId', 'IFCLABEL', mutiny], ['Placed', 'IFCLABEL', b.kind === 'ANCHORBOLT' ? 'anchor rod' : b.shop ? 'shop' : 'field'], ['Grade', 'IFCLABEL', b.grade]]]);   // MutinyBIM change; i18n-ignore (IFC property values)
  });

  // MutinyBIM change: each weld as IfcFastener (.WELD.) solids, one triangle extruded along each run, laid out by the caller
  for (const q of welds) {
    const st = storeyFor(Math.min(...q.runs.map((r) => r.at[2])));
    const lp = w.add('IFCLOCALPLACEMENT(' + st.lp + ',' + w.add('IFCAXIS2PLACEMENT3D(' + O + ',$,$)') + ')');
    const solids = q.runs.map((r) => {
      const prof = w.add('IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,' + loopCurve([[0, 0], [r.leg, 0], [0, r.leg]]) + ')');
      const pos = w.add('IFCAXIS2PLACEMENT3D(' + w.pt([r.at[0], r.at[1], r.at[2] - st.lv.z]) + ',' + w.dir(r.along) + ',' + w.dir(r.side) + ')');
      return w.add('IFCEXTRUDEDAREASOLID(' + prof + ',' + pos + ',' + DZ + ',' + R(r.length) + ')');
    });
    const id = w.add('IFCFASTENER(' + S(idOf(q.id, 'weld' + q.id)) + ',$,' + S(q.name) + ",$,'fillet'," + lp + ',' + shape(solids) + ',$,.WELD.)');   // i18n-ignore (IFC element name, a data format)
    hold(st, id, q.id);
    psets.push([id, [['Status', 'IFCLABEL', label], ['MutinyId', 'IFCLABEL', q.id], ['WeldKind', 'IFCLABEL', 'fillet'], ['WeldSize', 'IFCLENGTHMEASURE', q.size], ['WeldLength', 'IFCLENGTHMEASURE', q.length], ['WeldPlace', 'IFCLABEL', q.place]]]);   // i18n-ignore (IFC property values, a data format)
  }

  for (const [mainId, own] of inAssembly) w.add('IFCRELAGGREGATES(' + S(seed('rel-asm' + mainId)) + ',$,$,$,' + own.asm + ',(' + own.ids.join(',') + '))');
  // MutinyBIM change: each connection, with the two pieces it joins and everything that makes it
  for (const j of facts.joints || []) {
    // One that names something that is not in the file is never written short: the caller leaves it out and says so.
    const at = (k) => { const el = byMutiny.get(k); if (!el) throw new Error('the connection ' + j.id + ' names ' + k + ', which is not in the 3D model file'); return el; };
    const a = at(j.relating), b = at(j.related), by = j.by.map(at);
    w.add('IFCRELCONNECTSWITHREALIZINGELEMENTS(' + S(idOf('relation:' + j.id, 'joint' + j.id)) + ',$,' + S(j.id) + ',$,$,' + a + ',' + b + ',(' + by.join(',') + '),' + S(j.kind) + ')');
  }

  // grids
  if (state.grids.x.length && state.grids.y.length) {
    const xs = state.grids.x.map((g) => g.at), ys = state.grids.y.map((g) => g.at);
    const pad = 1500, x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
    const axis = (tag, a, b) => w.add('IFCGRIDAXIS(' + S(tag) + ',' + w.add('IFCPOLYLINE((' + w.pt(a) + ',' + w.pt(b) + '))') + ',.T.)');
    const U = state.grids.x.map((g) => axis(g.label, [g.at, y0], [g.at, y1]));
    const V = state.grids.y.map((g) => axis(g.label, [x0, g.at], [x1, g.at]));
    const st = storeys[0];
    const glp = w.add('IFCLOCALPLACEMENT(' + st.lp + ',' + w.add('IFCAXIS2PLACEMENT3D(' + O + ',$,$)') + ')');
    const gid = w.add('IFCGRID(' + S(seed('grid')) + ",$,'Grid',$,$," + glp + ',$,(' + U.join(',') + '),(' + V.join(',') + '),$,.RECTANGULAR.)');
    st.contents.push(gid);
  }

  for (const s of storeys) if (s.contents.length) w.add('IFCRELCONTAINEDINSPATIALSTRUCTURE(' + S(seed('contain' + s.lv.name)) + ',$,$,$,(' + s.contents.join(',') + '),' + s.id + ')');
  for (const [mat, els] of materials) {
    w.add('IFCRELASSOCIATESMATERIAL(' + S(seed('mat' + mat)) + ',$,$,$,(' + els.join(',') + '),' + materialOf(mat) + ')');
  }
  for (const [k, use] of usages) w.add('IFCRELASSOCIATESMATERIAL(' + S(seed('profile' + k)) + ',$,$,$,(' + use.els.join(',') + '),' + use.set + ')');
  const valueOf = (t, v) => (t === 'IFCINTEGER' || t === 'IFCCOUNTMEASURE' ? String(Math.round(v)) : typeof v === 'number' ? R(v) : S(v));
  psets.forEach(([el, props]) => {
    const i = props[1][2], more = about.get(i) || [];   // MutinyBIM change: by the element's own ID, so a set keeps its ID when another piece comes or goes, with what the caller says of it
    for (const [title, own] of [['Mutiny_Fabrication', [...props, ...more.filter(([n]) => n === 'Mutiny_Fabrication').flatMap(([, q]) => q)]], ...more.filter(([n]) => n !== 'Mutiny_Fabrication')]) {
      const ps = own.map(([n, t, v]) => w.add('IFCPROPERTYSINGLEVALUE(' + S(n) + ',$,' + t + '(' + valueOf(t, v) + '),$)')), k = title === 'Mutiny_Fabrication' ? i : i + '|' + title;
      const set = w.add('IFCPROPERTYSET(' + S(seed('pset' + k)) + ',$,' + S(title) + ',$,(' + ps.join(',') + '))');
      w.add('IFCRELDEFINESBYPROPERTIES(' + S(seed('rdp' + k)) + ',$,$,$,(' + el + '),' + set + ')');
    }
  });
  for (const [el, key, props] of asmPsets) {   // FX.1152: after the others, so no existing id moves
    const ps = props.map(([n, t, v]) => w.add('IFCPROPERTYSINGLEVALUE(' + S(n) + ',$,' + t + '(' + (typeof v === 'number' ? R(v) : S(v)) + '),$)'));
    const set = w.add('IFCPROPERTYSET(' + S(seed('apset' + key)) + ",$,'Mutiny_Fabrication',$,(" + ps.join(',') + '))');
    w.add('IFCRELDEFINESBYPROPERTIES(' + S(seed('ardp' + key)) + ',$,$,$,(' + el + '),' + set + ')');
  }

  if (facts.project) {
    const set = w.add('IFCPROPERTYSET(' + S(seed('provenance')) + ",$,'Mutiny_Provenance',$,(" + facts.project.map(([n, t, v]) => w.add('IFCPROPERTYSINGLEVALUE(' + S(n) + ',$,' + t + '(' + valueOf(t, v) + '),$)')).join(',') + '))');
    w.add('IFCRELDEFINESBYPROPERTIES(' + S(seed('rel-provenance')) + ',$,$,$,(' + project + '),' + set + ')');
  }
  const stamp = now.toISOString().slice(0, 19);
  const header = [
    'ISO-10303-21;', 'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
    'FILE_NAME(' + S(name + '.ifc') + ',' + S(stamp) + ",(''),(''),'MutinyBIM','MutinyBIM','');",
    "FILE_SCHEMA(('IFC4X3_ADD2'));", 'ENDSEC;', 'DATA;',
  ];
  return [...header, ...w.lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
}
