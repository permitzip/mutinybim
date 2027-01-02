// SPDX-License-Identifier: Apache-2.0
/**
 * The bill of materials of each fabrication drawing, from the same build and marks the drawing is made from: the material
 * the drawing is about and no other. Words and columns only: `sheet-template.js` lays them out.
 */

/** Heads that leave their column to what stands under them. */
const DASH = "-", SHORT = { COLUMN: "COL.", PATTERN: "BASE" };

/** `words` writes figures in the units of the sheets: size, length, plate, weight and the weight's unit. */
export function billsOf({ built, marks, connections, details, words: w, hardware = new Map(), names = [], faces = () => [] }) {
  const rowOf = new Map(marks.parts.map((r) => [r.mark, r])), beamOf = new Map(connections.map((c) => [c.id, c.beam ?? c.a])), unit = w.unit.toUpperCase();
  const tally = (list, key) => { const m = new Map(); for (const v of list) { const k = key(v); m.set(k, { one: v, n: (m.get(k)?.n ?? 0) + 1 }); } return [...m.values()]; };
  const byMark = (a, b) => a.localeCompare(b, "en", { numeric: true });
  const fastener = (b) => `${b.kind === "ANCHORBOLT" ? "ANCHOR ROD" : "BOLT"} Ø${w.size(b.d)}`, alike = (b) => [b.kind, b.d, b.length, b.grade].join("|");
  const long = (r) => (/^PL\d/.test(r.profile) ? w.across(r.length) : w.length(r.length));
  const material = (r, n) => [r.mark, String(n), w.plate(r.profile), long(r), r.material, w.weight(r.unitWeight), w.weight(r.unitWeight * n)];
  const MATERIAL = ["MARK", "QTY", "DESCRIPTION", "LENGTH", "GRADE", `${unit} EA`, unit], MATERIAL_ALIGN = ["left", "right", "grow", "right", "left", "right", "right"];
  const total = (name, kg, columns) => [name, ...Array.from({ length: columns - 2 }, () => ""), w.weight(kg)];
  const boltRows = (bolts) => tally(bolts, alike).map(({ one, n }) => [String(n), fastener(one), w.size(one.length), one.grade]);
  const BOLTS = ["QTY", "DESCRIPTION", "LENGTH", "GRADE"], BOLTS_ALIGN = ["right", "grow", "right", "left"];

  /** The nuts and washers stated for some bolts, one line for each size and grade, and what is not stated for them. */
  const loose = (bolts, prefix = []) => {
    const rows = new Map(), lacks = new Set();
    for (const b of bolts) {
      const f = hardware.get(b.conn) ?? {}, rod = b.kind === "ANCHORBOLT";
      for (const [name, n, grade] of [["NUT", rod ? f.nutsPerRod : f.nutsPerBolt, f.nutGrade], ...(rod ? [] : [["WASHER", f.washersPerBolt, f.washerGrade]])]) {
        if (n === 0) continue;
        if (!n || !grade) { lacks.add(`${name[0]}${name.slice(1).toLowerCase()}s`); continue; }
        const key = `${name}|${b.d}|${grade}`;
        rows.set(key, { cells: [`${name} FOR Ø${w.size(b.d)}`, DASH, grade], n: (rows.get(key)?.n ?? 0) + n });
      }
    }
    return { rows: [...rows.values()].map(({ cells, n }) => [...prefix, String(n), ...cells]), notes: lacks.size ? [`${[...lacks].join(" and ")}: not stated for all of these, so not counted here.`] : [] };
  };
  const piece = (sheet) => {
    const r = rowOf.get(sheet.mark), used = tally(r.ids.map((id) => marks.asmMark.get(marks.asmOf.get(id)) || ""), (m) => m).filter((u) => u.one).sort((a, b) => byMark(a.one, b.one));
    return { sections: [{ title: "THIS PIECE, ALL REQUIRED", head: MATERIAL, align: MATERIAL_ALIGN, rows: [material(r, r.count)], notes: built.byId.get(r.ids[0]).loose ? ["Ships loose."] : used.length ? [`Goes to: ${used.map((u) => `${u.n} to ${u.one}`).join(", ")}.`] : [] }] };
  };
  const assembly = (sheet, mark) => {
    const a = marks.assemblies.find((q) => q.mark === mark), rows = tally(a.members, (m) => m), own = sheet.asm.bolts, bolts = boltRows(own.filter((b) => !b.shop)), shop = boltRows(own.filter((b) => b.shop));
    return { sections: [
      { title: `ONE ASSEMBLY ${mark}, ${a.count} REQUIRED`, head: MATERIAL, align: MATERIAL_ALIGN, rows: rows.map(({ one, n }) => material(rowOf.get(one), n)), total: total(`ASSEMBLY ${mark}`, a.weight, 7), ...(a.count > 1 ? { notes: [`All ${a.count}: ${rows.map(({ one, n }) => `${n * a.count} ${one}`).join(", ")}. ${w.weight(a.weight * a.count)} ${w.unit}.`] } : {}) },
      ...(shop.length ? [{ title: "SHOP BOLTS IN ONE ASSEMBLY", head: BOLTS, align: BOLTS_ALIGN, rows: [...shop, ...loose(own.filter((b) => b.shop)).rows], notes: loose(own.filter((b) => b.shop)).notes }] : []),
      ...(bolts.length ? [{ title: "FIELD BOLTS AND RODS THROUGH ITS PLATES", head: BOLTS, align: BOLTS_ALIGN, rows: bolts, notes: ["For reference. They ship loose, and are counted once for the job on the erection plans and the anchor rod plan."] }] : []),
    ] };
  };
  /** The assemblies on an erection drawing. A plan, which says what joints are its own, also gives the bolts at its own beams' ends, so the plans add up to the job. */
  const erection = (sheet, plan) => {
    const shown = tally([...new Set(sheet.shows)].filter((id) => built.byId.has(id) && marks.asmMark.has(id)), (id) => marks.asmMark.get(id)).sort((a, b) => byMark(a.one && marks.asmMark.get(a.one), marks.asmMark.get(b.one)));
    const rows = shown.map(({ one, n }) => { const a = marks.assemblies.find((q) => q.mark === marks.asmMark.get(one)), r = rowOf.get(a.main); return { kg: a.weight * n, cells: [a.mark, String(n), w.plate(r.profile), long(r), r.material, w.weight(a.weight), w.weight(a.weight * n)] }; });
    const on = new Set(sheet.shows), here = plan ? built.bolts.filter((b) => b.kind !== "ANCHORBOLT" && !b.shop && on.has(beamOf.get(b.conn)) && plan(beamOf.get(b.conn), b.head)) : [], bolts = boltRows(here), shipped = new Set([...on].filter((id) => built.byId.has(id) && marks.asmMark.has(id))), stands = plan ? faces(shipped) : [];
    const named = shown.map(({ one }) => { const mark = marks.asmMark.get(one); return [mark, names.filter(([id]) => shipped.has(id) && marks.asmMark.get(id) === mark).map(([, name]) => name)]; });
    return { sections: [
      { title: "ASSEMBLIES ON THIS DRAWING", head: MATERIAL, align: MATERIAL_ALIGN, rows: rows.map((r) => r.cells), total: total("TOTAL", rows.reduce((n, r) => n + r.kg, 0), 7), notes: ["Weights are of whole assemblies. The rest is the main member's.", ...(plan ? [] : ["A member stands on more than one elevation, so these totals do not add up to the job."])] },
      ...(bolts.length ? [{ title: "FIELD BOLTS FOR THESE BEAMS", head: BOLTS, align: BOLTS_ALIGN, rows: [...bolts, ...loose(here).rows], notes: [...loose(here).notes, "No spares are counted. The field connections list the same bolts."] }] : []),
      ...(plan ? [{ title: "THESE MARKS IN THE MODEL", head: ["MARK", "MEMBERS"], align: ["left", "grow"], rows: named.map(([mark, list]) => [mark, list.join(", ")]) }, ...(stands.length ? [{ title: "COLUMNS", head: ["AT", "MARK", "T.O. COL", "T.O. BASE PL", "FRONT VIEW SHOWS ITS"], align: ["left", "left", "right", "right", "grow"], rows: stands.map((c) => [c.at, c.mark, c.top, c.plate, `${c.side}${/^(?:LEFT|RIGHT|TOP|BOTTOM)$/.test(c.side) ? " SIDE" : ""}`]), notes: ["The side as it stands on this plan."] }] : [])] : []),
    ] };
  };
  const field = (first, count) => {
    const here = details.slice(first, first + count).map((g, i) => ({ g, name: `D${first + i + 1}` }));
    return { sections: [
      { title: "FIELD BOLTS, ALL PLACES OF THESE DETAILS", head: ["DETAIL", "PLACES", ...BOLTS], align: ["left", "right", ...BOLTS_ALIGN], rows: here.flatMap(({ g, name }) => tally(g.bolts.filter((b) => !b.shop), alike).map(({ one, n }) => [name, String(g.count), String(n * g.count), fastener(one), w.size(one.length), one.grade]).concat(loose(g.bolts.filter((b) => !b.shop), [name, String(g.count)]).rows.map((r) => [r[0], r[1], String(Number(r[2]) * g.count), ...r.slice(3)]))), notes: [...new Set(here.flatMap(({ g }) => loose(g.bolts.filter((b) => !b.shop)).notes))] },
      { title: "PIECES AT THESE DETAILS", head: ["DETAIL", "MARK", "QTY", "DESCRIPTION", "LENGTH", "GRADE"], align: ["left", "left", "right", "grow", "right", "left"], rows: here.flatMap(({ g, name }) => tally(g.plates, (p) => marks.partMark.get(p.id)).map(({ one, n }) => { const r = rowOf.get(marks.partMark.get(one.id)); return [name, r.mark, String(n * g.count), w.plate(r.profile), long(r), r.material]; })), notes: [[here.some(({ g }) => g.plates.some((p) => !p.loose)) ? "For reference. These pieces are welded or bolted on in the shop and weighed with their assemblies." : "", here.some(({ g }) => g.plates.some((p) => p.loose)) ? "Splice plates ship loose." : ""].filter(Boolean).join(" ")] },
    ] };
  };
  const anchor = (sheet) => {
    const on = new Set(sheet.rods.bases), parts = tally(built.parts.filter((p) => on.has(p.conn)), (p) => marks.partMark.get(p.id)).map(({ one, n }) => ({ r: rowOf.get(marks.partMark.get(one.id)), n, loose: one.loose })).sort((a, b) => byMark(b.r.mark, a.r.mark));
    const nuts = loose(built.bolts.filter((b) => b.kind === "ANCHORBOLT" && on.has(b.conn))), [rodHead, ...rods] = sheet.rods.rows, [plateHead, ...plates] = sheet.rods.plates, upper = (row) => row.map((s) => s.toUpperCase());
    return { sections: [
      { title: "ANCHOR RODS", head: upper(rodHead), align: ["left", "right", "right", "right", "right", "right", "right", "grow"], rows: rods, notes: ["Rod weights are not given."] },
      ...(nuts.rows.length || nuts.notes.length ? [{ title: "NUTS FOR THESE RODS", head: BOLTS, align: BOLTS_ALIGN, rows: nuts.rows, notes: nuts.notes }] : []),
      { title: "BASE PLATES AND PLATE WASHERS", head: MATERIAL, align: MATERIAL_ALIGN, rows: parts.map(({ r, n }) => material(r, n)), total: total("TOTAL", parts.reduce((s, { r, n }) => s + r.unitWeight * n, 0), 7), notes: [`${parts.filter((p) => !p.loose).map((p) => p.r.mark).join(", ")} is welded to the column in the shop.${parts.some((p) => p.loose) ? ` ${parts.filter((p) => p.loose).map((p) => p.r.mark).join(", ")} ships loose.` : ""}`] },
      { title: "BASE SETTING SCHEDULE", head: upper(plateHead).map((v) => SHORT[v] ?? v), align: ["left", "left", "left", "grow", "left", "right"], rows: plates.map((r) => r.map((s) => s || DASH)) },
    ] };
  };
  return { piece, assembly, erection, field, anchor };
}
