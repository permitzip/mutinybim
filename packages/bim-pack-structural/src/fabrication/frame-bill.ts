// SPDX-License-Identifier: Apache-2.0
import { printedName } from "./section-profile";
import type { Check } from "./checks";
import type { FrameCoreResult } from "./core.js";
import type { ExpectedJob } from "./frame-checks";
import { baseWeight, plateWeight, washerWeight, type ExpectedMember } from "./frame-expected";
import { drawingWords, lettered, printedColumn, type PrintedColumn } from "./frame-page";

/** The bill of materials and the title block of every sheet, read back from the PDFs and counted against the job. */
export interface BilledSheet { readonly kind: string; readonly number: string; readonly rev: string; readonly pdf: Uint8Array }
export interface BillWords {
  /** What every title block says: the label, the sentence under it, and what is left out of the job. */
  readonly says: readonly string[];
  /** The issue a sheet of this revision was made in. */
  readonly issue: { readonly revision: string; readonly date: string; readonly note: string } | null;
  readonly titleBlock: readonly string[];
  /** Each member as the erection drawings name it, with its assembly's mark. */
  readonly labels: readonly { readonly label: string; readonly mark: string | undefined }[];
  readonly size: (mm: number) => string;
  /** The same for a plate, which is ordered in inches alone. */
  readonly across: (mm: number) => string; readonly inches: boolean;
}
interface Material { readonly mark: string; readonly profile: string; readonly length: string; readonly grade: string; readonly kg: number }

export function checkBills(sheets: readonly BilledSheet[], e: ExpectedJob, core: FrameCoreResult, words: BillWords): Check {
  const { size, across, inches } = words, problems: string[] = [], weight = (kg: number) => kg * (inches ? 2.2046226218 : 1), markOf = new Map(core.marks.flatMap((m) => m.ids.map((id) => [id, m.mark] as const)));
  const steel = new Map<string, Material>(), add = (id: string, m: Omit<Material, "mark">) => steel.set(id, { mark: markOf.get(id) ?? "", ...m });
  for (const { member: m, piece, weightKg } of e.members) add(m.id, { profile: printedName(m.section), length: size(piece.lengthMm), grade: piece.grade, kg: weightKg });
  const plate = (id: string, t: number, wide: number, long: number, grade: string, kg: number) => add(id, { profile: `PL${across(t)}x${across(wide)}`, length: across(long), grade, kg });
  for (const { plateId, spec: s } of e.joints) plate(plateId, s.plateThickness, s.plateWidth, s.plateHeight, s.plateGrade, plateWeight(s));
  for (const { plateId, washerIds, spec: s } of e.bases) { plate(plateId, s.plateThickness, s.plateWidth, s.plateLength, s.plateGrade, baseWeight(s)); for (const id of washerIds) plate(id, s.washerThickness, s.washerSize, s.washerSize, s.plateGrade, washerWeight(s)); }
  const all = [...steel.values()], whole = (m: ExpectedMember) => [m.member.id, ...e.joints.filter((j) => j.support === m.member.id).map((j) => j.plateId), ...e.bases.filter((b) => b.column === m.member.id).map((b) => b.plateId)];
  const madeOf = new Map(e.members.map((m) => [core.assemblies.find((a) => a.ids.includes(m.member.id))?.mark ?? "", whole(m).flatMap((id) => steel.get(id) ?? [])] as const)), kgOf = (list: readonly Material[]) => list.reduce((n, p) => n + p.kg, 0);
  const tally = <T>(list: readonly T[], key: (t: T) => string) => { const m = new Map<string, { readonly one: T; readonly n: number }>(); for (const t of list) m.set(key(t), { one: t, n: (m.get(key(t))?.n ?? 0) + 1 }); return [...m.values()]; };
  const rods = tally(e.bases.flatMap(({ spec: s, rodLengthMm }) => [0, 1, 2, 3].map(() => ({ d: s.rodDiameter, length: rodLengthMm, grade: s.rodGrade }))), (r) => JSON.stringify(r)), fieldBolts = e.joints.reduce((n, j) => n + j.spec.boltRows, 0);
  // A rolled shape's own weight is a table figure, so it may be half a percent off. The sums on a sheet may not be.
  const same = (cell: string | undefined, kg: number) => Math.abs(Number(cell) - weight(kg)) < 0.0501 + weight(kg) / 200, seen = { pieces: 0, kg: 0, assemblies: 0, planBolts: 0, fieldBolts: 0 };

  for (const sheet of sheets) {
    const c = printedColumn(sheet.pdf, sheet.number, sheet.rev), no = (bad: boolean, text: string) => { if (bad) problems.push(`the ${sheet.kind} drawing ${sheet.number} ${text}`); }, rows = c.rows, listed = (cells: readonly string[]) => rows.find((r) => cells.every((v, i) => r[i] === v));
    for (const p of c.problems) no(true, p);
    for (const s of [...words.says.map(lettered), ...words.titleBlock]) no(!c.text.includes(s), `does not say "${s}"`);
    if (words.issue?.revision === sheet.rev) no(!listed([words.issue.revision, words.issue.date, words.issue.note]), `does not list revision ${sheet.rev}, ${words.issue.date}`);
    const material = (m: Material, n: number) => { const row = rows.find((r) => r[0] === m.mark && r[1] === String(n) && r[2] === m.profile && r[4] === m.grade && (r[3] === m.length || (!inches && Math.abs(Number(r[3]) - Number(m.length)) <= 0.5))); no(!row || !same(row[5], m.kg) || !same(row[6], m.kg * n), `does not bill ${n} of ${m.mark}, ${m.profile} x ${m.length} ${m.grade}, at ${weight(m.kg).toFixed(1)} each`); };
    const count = countsOf(rows), billed = rows.filter((r) => r.length === 7 && /^[\d.]+$/.test(r[5] ?? ""));
    no(billed.some((r) => Math.abs(Number(r[1]) * Number(r[5]) - Number(r[6])) > 0.0501 * (Number(r[1]) + 1)), "has a line whose weight is not its quantity times its own weight");
    const total = rows.find((r) => r.length === 2 && (r[0] === "TOTAL" || r[0] === `ASSEMBLY ${sheet.number}`) && /^[\d.]+$/.test(r[1] ?? ""))?.[1];
    no(sheet.kind !== "piece" && sheet.kind !== "field" && !(Math.abs(billed.reduce((n, r) => n + Number(r[6]), 0) - Number(total)) <= 0.0501 * (billed.length + 1)), "has a total that is not the sum of its lines");
    if (sheet.kind === "piece") {
      const own = all.filter((m) => m.mark === sheet.number), one = own[0];
      no(!one || count(sheet.number) !== own.length, "does not bill its own piece alone");
      if (one) { material(one, own.length); seen.pieces += own.length; seen.kg += Number(listed([one.mark, String(own.length)])?.[6]); }
    } else if (sheet.kind === "assembly") {
      const made = madeOf.get(sheet.number) ?? [], times = core.assemblies.find((a) => a.mark === sheet.number)?.count ?? 0;
      for (const { one, n } of tally(made, (m) => m.mark)) material(one, n);
      no(!same(total, kgOf(made)), `does not add up to ${weight(kgOf(made)).toFixed(1)}`);
      no(!c.text.includes(`ONE ASSEMBLY ${sheet.number}, ${times} REQUIRED`), `does not say ${times} are to be made`);
      const id = core.assemblies.find((a) => a.mark === sheet.number)?.ids[0], through = e.joints.filter((j) => j.support === id);
      for (const { one: j, n } of tally(through.flatMap((q) => q.beamHoles.map(() => q)), (q) => `${q.spec.boltDiameter}|${q.spec.boltLength}|${q.spec.boltGrade}`)) no(!listed([String(n), `BOLT Ø${size(j.spec.boltDiameter)}`, size(j.spec.boltLength), j.spec.boltGrade]), `does not list ${n} field bolts`);
      for (const b of e.bases.filter((q) => q.column === id)) no(!listed(["4", `ANCHOR ROD Ø${size(b.spec.rodDiameter)}`, size(b.rodLengthMm), b.spec.rodGrade]), "does not list 4 anchor rods");
      seen.assemblies += Number(total) * times;
    } else if (sheet.kind === "plan" || sheet.kind === "elevation") {
      // What the bill counts is what the drawing names.
      const named = drawingWords(sheet.pdf).map((t) => t.text), shown = tally([...new Map(words.labels.map((l) => [l.label, l.mark ?? ""]))].flatMap(([label, mark]) => (mark ? named.filter((t) => t === label || t.startsWith(`${label}, T.O.S. `) || t.startsWith(`${label} [`)).map(() => mark) : [])), (m) => m);
      let sum = 0;
      for (const { one: mark, n } of shown) { const made = madeOf.get(mark) ?? [], main = made[0]; if (main) material({ ...main, mark, kg: kgOf(made) }, n); sum += kgOf(made) * n; }
      no(!same(total, sum), `does not add up to ${weight(sum).toFixed(1)}, the assemblies it names`);
      if (sheet.kind === "plan") seen.planBolts += boltsIn(rows, 0);
    } else if (sheet.kind === "field") {
      const text = drawingWords(sheet.pdf).map((t) => t.text), names = text.flatMap((t, i) => (/^D\d+$/.test(t) ? [{ name: t, places: text.slice(i).map((s) => /^(\d+) REQUIRED: /.exec(s)?.[1]).find((v) => v) ?? "" }] : []));
      for (const { name, places } of names) no(!rows.some((r) => r[0] === name && r[1] === places && r[3]?.startsWith("BOLT ") && Number(r[2]) % Number(places) === 0), `does not bill the bolts of ${name} for its ${places} places`);
      seen.fieldBolts += boltsIn(rows, 2);
    } else {
      const on = e.bases.filter((b) => rows.some((r) => r.includes(core.assemblies.find((a) => a.ids.includes(b.column))?.mark ?? "")));
      no(!on.length, "bills no base");
      if (sheets.filter((s) => s.kind === "anchor").length === 1) for (const { one, n } of tally(e.bases.flatMap((b) => [b.plateId, ...b.washerIds]).flatMap((id) => steel.get(id) ?? []), (m) => m.mark)) material(one, n);
    }
  }
  const no = (bad: boolean, text: string) => { if (bad) problems.push(text); }, total = weight(kgOf(all));
  // A plate whose member is held back ships by itself, like a beam with nothing welded to it.
  const welded = new Set(e.members.flatMap((m) => { const ids = whole(m); return ids.length > 1 ? ids : []; })), alone = weight([...steel].reduce((n, [id, m]) => n + (welded.has(id) ? 0 : m.kg), 0)), slack = total / 200 + 0.05 * core.assemblies.reduce((n, a) => n + a.count, 0);
  no(seen.pieces !== all.length || Math.abs(seen.kg - total) > slack, `the piece drawings bill ${seen.pieces} pieces and ${seen.kg.toFixed(1)}, and the job has ${all.length} and ${total.toFixed(1)}`);
  no(Math.abs(seen.assemblies + alone - total) > slack, `the assembly drawings and the pieces that ship by themselves do not add up to the job's ${total.toFixed(1)}`);
  no(seen.planBolts !== fieldBolts || seen.fieldBolts !== fieldBolts, `the plans bill ${seen.planBolts} field bolts and the field connections ${seen.fieldBolts}, and the job has ${fieldBolts}`);
  const billed = sheets.filter((s) => s.kind === "anchor").flatMap((s) => printedColumn(s.pdf, s.number, s.rev).rows);
  for (const { one: r, n } of rods) no(billed.reduce((k, row) => k + (row.length === 8 && row[2] === size(r.d) && row[3] === size(r.length) && row[7] === r.grade ? Number(row[1]) : 0), 0) !== n, `the anchor rod plans do not bill ${n} rods Ø${size(r.d)} x ${size(r.length)} ${r.grade}`);
  return { check: "Title blocks at the bottom right and bills of materials at the top right of every sheet, read back from the PDFs: labels, revisions, marks, quantities, lengths, grades and weights, counted against the job and each other, with no drawing in the column kept for them", problems };
}

/** How many a bill gives of one mark, added over its rows. */
const countsOf = (rows: PrintedColumn["rows"]) => (mark: string): number => rows.reduce((n, r) => n + (r.length === 7 && r[0] === mark ? Number(r[1]) : 0), 0);
/** The bolts of a bill, from the column that counts them. */
const boltsIn = (rows: PrintedColumn["rows"], at: number): number => rows.reduce((n, r) => n + (r[at + 1]?.startsWith("BOLT ") ? Number(r[at]) : 0), 0);
