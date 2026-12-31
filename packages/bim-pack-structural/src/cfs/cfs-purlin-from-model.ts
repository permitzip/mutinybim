// SPDX-License-Identifier: Apache-2.0
import { surfaceFaceRow, type BimElement, type UnitSystem } from "@permitzip/bim-kernel";
import { inputDigest } from "../json-parts";
import type { CodeRecordRead } from "../code-record";
import { isComplete, type FramingFinding } from "../wood-framing/wall-framing-members";
import { cfsCodes, editionMarks, type CfsEditions } from "./cfs-edition";
import { Asked, KeptFraming } from "./cfs-kept";
import { checkCfsPurlin, type CfsPurlinResult } from "./cfs-purlin";
import type { CfsLap, CfsPurlinCase, CfsPurlinParsed } from "./cfs-purlin-input";
import { layPurlins, supportOf, type PurlinLaid, type PurlinLine } from "./cfs-purlin-layout";
import { cfsPurlinIndex, isCfsPurlins, readCfsPurlinSettings, trialCfsPurlinSettings, type CfsPurlinDesign, type CfsPurlinSettings, type CfsPurlinSettingsInput } from "./cfs-purlin-settings";
import { pick } from "./plane-frame";
import { zeeGross } from "./cfs-zee";

/**
 * A set of Z purlins or girts read against its model: the lines laid on the
 * roof or wall, each checked by the same engine the calculation uses, what each
 * hands to the frames under it, and whether an acceptance still stands for the
 * loads and geometry there are now. Every view goes through here.
 */

type Elements = Readonly<Record<string, BimElement>>;
const IN = 25.4;
const FT = 304.8;

/** Lines whose steel, spans, loads and supports are the same: one calculation. */
export interface CfsPurlinRow {
  readonly lines: readonly string[];
  readonly status: "ok" | "over" | "not_checked";
  readonly why: string;
  readonly input: CfsPurlinParsed;
  readonly result: CfsPurlinResult | null;
}
/** What the lines put on one frame, wall or column, square to the roof or wall: positive presses on it. */
export interface CfsPurlinSupportLoad {
  readonly id: string;
  /** Each line that bears on it, with every case unfactored and the most and least of the combinations, lb. */
  readonly places: readonly { readonly line: string; readonly plane: string; readonly upMm: number; readonly cases: Readonly<Partial<Record<CfsPurlinCase, number>>>; readonly mostLb: number; readonly leastLb: number }[];
  readonly cases: Readonly<Partial<Record<CfsPurlinCase, number>>>;
}
export interface CfsPurlinWeight { readonly lengthMm: number; readonly steelLb: number; /** Of that, what the laps add. */ readonly lapsLb: number; readonly bridgingLb: number; readonly totalLb: number }

export interface CfsPurlinsRead {
  readonly id: string;
  readonly hostId: string | null;
  readonly role: "purlin" | "girt";
  readonly settings: CfsPurlinSettings;
  readonly lines: readonly PurlinLine[];
  readonly rows: readonly CfsPurlinRow[];
  readonly findings: readonly FramingFinding[];
  /** The lines could be laid out: nothing about the geometry was left out. Says nothing of strength. */
  readonly complete: boolean;
  /** none: no loads stated. open: something is unchecked. over: something fails. complete: every check is worked out. */
  readonly engineering: "none" | "open" | "over" | "complete";
  readonly worst: number | null;
  readonly supportLoads: readonly CfsPurlinSupportLoad[];
  readonly weight: CfsPurlinWeight;
  /** What the checks lean on and don't work out. */
  readonly external: readonly string[];
  readonly unresolved: readonly string[];
  /** It leans on laps whose stiffness isn't shown, so it can be studied and not accepted. */
  readonly provisional: boolean;
  readonly choice: "none" | "current" | "stale";
  readonly despite: string | null;
  /** What it was checked for: geometry, loads, evidence and editions. */
  readonly digest: string;
  readonly signature: string;
  readonly code: CodeRecordRead;
  readonly editions: CfsEditions;
  readonly duplicateOf: string | null;
  readonly dependsOn: readonly string[];
}

export const PURLINS_NOT_SHARED = "this copy shares the drawing only. Its loads and checks, if any, stay with the owner";
const kept = new KeptFraming<CfsPurlinsRead, PurlinLaid>();
const isHost = (el: BimElement | undefined): el is BimElement => el !== undefined && (el.kind === "wall" || surfaceFaceRow(el.kind)?.role === "roof");
const error = (code: string, message: string): FramingFinding => ({ code, severity: "error", message, incomplete: true });

export function cfsPurlinsOf(elements: Elements, el: BimElement, units?: UnitSystem): CfsPurlinsRead | null {
  return isCfsPurlins(el) ? kept.read(elements, el, units, (ask, laid) => compute(ask, el, units, laid)) : null;
}
/** The lines alone, without a check: what a drawing and a load path read. Never read strength from it. */
export function cfsPurlinLayoutOf(elements: Elements, el: BimElement): PurlinLaid | null {
  return isCfsPurlins(el) ? (kept.layout(elements, el, (ask) => compute(ask, el, undefined, undefined, "layout")) ?? null) : null;
}
/** The same set with other settings, worked out and not stored: to compare options. */
export function cfsPurlinTrial(elements: Elements, el: BimElement, settings: CfsPurlinSettingsInput, units?: UnitSystem): CfsPurlinsRead | { readonly refused: string } {
  if (!isCfsPurlins(el)) return { refused: `${el.id} is not a set of steel purlins or girts.` };
  const trial = trialCfsPurlinSettings(settings);
  if ("refused" in trial) return trial;
  return compute(new Asked(elements), el, units, undefined, undefined, trial).read ?? { refused: `${el.id} could not be read.` };
}

/** Another layout of the same set weighed and not checked: to put candidates in order. */
export function cfsPurlinWeigh(elements: Elements, el: BimElement, settings: CfsPurlinSettings): { readonly lines: number; readonly weight: CfsPurlinWeight; readonly laid: PurlinLaid } | null {
  const host = settings.hostId ? elements[settings.hostId] : undefined;
  if (!settings.layout || !isHost(host)) return null;
  const laid = layPurlins(new Asked(elements), el.id, host, settings, undefined);
  return { lines: laid.lines.length, weight: weightOf(settings, laid), laid };
}

const NOTHING: CfsPurlinWeight = { lengthMm: 0, steelLb: 0, lapsLb: 0, bridgingLb: 0, totalLb: 0 };

function compute(ask: Asked, el: BimElement, units: UnitSystem | undefined, had?: PurlinLaid, scope?: "layout", trial?: CfsPurlinSettings): { readonly read?: CfsPurlinsRead; readonly laid?: PurlinLaid } {
  const { settings, problems } = trial ? { settings: trial, problems: [] } : readCfsPurlinSettings(el);
  const { code, editions, records, unavailable } = ask.of((m) => cfsCodes(m, false, false));
  const findings: FramingFinding[] = problems.map((p) => error("bad-setting", `A stored purlin setting can't be read: ${p}.`));
  const { hostId } = settings;
  const base = {
    id: el.id, hostId, role: "purlin" as const, settings, lines: [], rows: [], engineering: "none" as const, worst: null, supportLoads: [], weight: NOTHING, external: [], unresolved: ["nothing is framed"],
    provisional: false, choice: "none" as const, despite: null, digest: "", code, editions, duplicateOf: null,
  };
  const fail = (all: readonly FramingFinding[], more: readonly string[] = [], extra: Partial<CfsPurlinsRead> = {}) =>
    ({ read: { ...base, findings: all, complete: false, signature: inputDigest(all.map((f) => f.message)), dependsOn: [...new Set([...(hostId ? [hostId] : []), ...more, ...records])].filter((x) => x !== el.id), ...extra } });
  if (!hostId) return fail([...findings, error("no-host", "These purlins name no roof or wall.")]);
  const host = ask.of((m) => m[hostId]);
  if (!isHost(host)) return fail([...findings, error("host-missing", `${hostId} is not a roof or a wall in the model. Delete these purlins or point them at one.`)]);
  const twins = ask.of((m) => cfsPurlinIndex(m).get(hostId)) ?? [];
  const [first] = twins;
  if (first && first !== el.id) return fail([...findings, error("duplicate-set", `${hostId} already has purlins or girts in ${first}. This set frames nothing: delete it.`)], [first], { duplicateOf: first });
  const joints = settings.layout?.joints ?? [];
  if (settings.design && (Array.isArray(joints) ? joints : [joints]).some((j) => typeof j === "object" && "drawnOnly" in j)) findings.push(error("bad-setting", "A lap is copied from a shared drawing, without its bolts. State its bolts and their source before its loads."));
  if (!settings.layout || findings.length) return fail([...findings, ...(settings.layout ? [] : [error("no-layout", "State the supports, the sections and the spacing.")])], settings.layout?.supports ?? []);
  const laid = had?.findings.length === 0 ? had : layPurlins(ask, el.id, host, settings, units);
  if (scope === "layout") return { laid };
  findings.push(...laid.findings);
  if (twins.length > 1) findings.push({ code: "framed-twice", severity: "warning", message: `${hostId} also has purlin sets ${twins.slice(1).join(", ")}, which frame nothing. Delete them.` });
  const { lines, role } = laid;
  const word = role === "girt" ? "girts" : "purlins";
  const complete = isComplete(findings) && lines.length > 0;
  const d = settings.design;

  const known = new Set(lines.map((x) => x.key.replace(/[a-z]$/, "")));
  for (const key of Object.keys(d?.lines ?? {})) if (!known.has(key)) findings.push({ code: "orphan-line", severity: "warning", subject: key, message: `The loads name line ${key}, which these ${word} don't have: they are on nothing.` });
  for (const id of Object.keys(d?.supportAt ?? {})) if (!settings.layout.supports.includes(id)) findings.push({ code: "orphan-support", severity: "warning", subject: id, message: `supportAt names ${id}, which isn't one of the supports.` });

  const rows = d ? designRows(settings, d, laid, code.ok ? null : code.reason) : [];
  const digest = inputDigest([laid.signature, settings.layout, { ...d, acceptedFor: undefined, acceptedDespite: undefined }, code.ok ? code.record.edition : code.state, ...editionMarks(editions), ...unavailable]);
  // A lap nobody has shown to be this stiff is not a design to accept, whoever says so and however the record got here.
  const provisional = !!d && lines.some((x) => x.spansMm.length > 1) && (Array.isArray(joints) ? joints : [joints]).some((j) => typeof j === "object");
  if (provisional && d?.acceptedFor) findings.push({ code: "accepted-provisional", severity: "warning", message: `The acceptance on these ${word} doesn't count: their laps are provisional, and a reason doesn't show how stiff they are.` });
  const choice = !d?.acceptedFor || provisional ? "none" : d.acceptedFor === digest ? "current" : "stale";
  if (choice === "stale") findings.push({ code: "choice-stale", severity: "warning", message: `These ${word} were accepted for other loads, geometry or editions. Check them again.` });
  for (const r of rows) {
    if (r.status === "over") findings.push({ code: "design-over", severity: "error", subject: r.lines[0] ?? "", message: `${names(r.lines)}: over strength. ${r.why}` });
    else if (r.status === "not_checked") findings.push({ code: "design-open", severity: "warning", subject: r.lines[0] ?? "", message: `${names(r.lines)}: not fully checked. ${r.why}` });
  }
  if (!d) findings.push({ code: "no-loads", severity: "info", message: settings.drawingOnly ? `Purlins of ${hostId}: ${PURLINS_NOT_SHARED}.` : `No loads are stated for these ${word}, so their strength is not checked.` });
  const unresolved = [
    ...(complete ? [] : [`framing incomplete: ${findings.find((f) => f.severity === "error" || f.incomplete)?.message ?? "see its findings"}`]),
    ...(d ? [] : [settings.drawingOnly ? PURLINS_NOT_SHARED : "no loads are stated"]),
    ...rows.filter((r) => r.status !== "ok").map((r) => `${names(r.lines)}: ${r.why}`),
  ];
  const despite = d?.acceptedDespite ?? null;
  if (choice === "current" && unresolved.length) findings.push({ code: "accepted-open", severity: "warning", message: `Accepted with ${unresolved.length} items open. Reason given: ${despite ?? "none"}` });
  const ratios = rows.flatMap((r) => (r.result?.worst == null ? [] : [r.result.worst]));
  return {
    laid,
    read: {
      ...base, role, lines, rows, findings, complete, unresolved, provisional, choice, despite, digest, signature: laid.signature,
      engineering: !d ? "none" : rows.some((r) => r.status === "over") ? "over" : unresolved.length ? "open" : "complete",
      worst: ratios.length ? Math.max(...ratios) : null,
      supportLoads: supportLoads(settings, lines, rows), weight: weightOf(settings, laid),
      external: [...new Set(rows.flatMap((r) => r.result?.external ?? []))],
      dependsOn: [...new Set([hostId, ...laid.reads, ...twins, ...records])].filter((x) => x !== el.id),
    },
  };
}

/** f0-P1 to f0-P4, by names that follow each other. */
export function names(lines: readonly string[]): string {
  return lines.length < 4 ? lines.join(", ") : `${pick(lines, 0)}, ${pick(lines, 1)} and ${lines.length - 2} more like them`;
}

/** One line as the engine takes it. */
export function purlinInput(settings: CfsPurlinSettings, d: CfsPurlinDesign, role: "purlin" | "girt", x: PurlinLine): CfsPurlinParsed {
  const l = settings.layout;
  if (!l) throw new Error("A purlin line was read from a set with no layout.");
  const joints = (Array.isArray(l.joints) ? l.joints : [l.joints]).filter((j): j is CfsLap | "through" | "meet" => typeof j === "string" || !("drawnOnly" in j));
  const own = d.lines?.[x.key.replace(/[a-z]$/, "")];
  const { source, ...values } = own ?? { source: "" };
  const loads = own ? { ...d.loads, ...(Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as Partial<typeof d.loads>), source: `${d.loads.source}; ${source}`.slice(0, 300) } : d.loads;
  const ft = (mm: number) => Math.round((mm / FT) * 1e4) / 1e4;
  return {
    role, fyKsi: d.fyKsi, fuKsi: d.fuKsi, materialSource: d.materialSource, method: d.method, sections: l.sections, spansFt: x.spansMm.map(ft), spanSections: [...x.sections],
    ...(x.overhangMm[0] ? { leftOverhangFt: ft(x.overhangMm[0]) } : {}), ...(x.overhangMm[1] ? { rightOverhangFt: ft(x.overhangMm[1]) } : {}),
    joints: Array.isArray(l.joints) ? joints : (joints[0] ?? "meet"), supports: x.supports.map((s) => supportOf(settings, s.id)), spacingFt: ft(x.tributaryMm), slopeIn12: role === "girt" ? 0 : Math.round(x.slope * 12 * 1e4) / 1e4,
    outerFlange: l.outerFlange, loadOffWebIn: d.loadOffWebIn, loads, restraint: d.restraint, ...(d.panelScrews ? { panelScrews: d.panelScrews } : {}), service: d.service,
  };
}

function designRows(settings: CfsPurlinSettings, d: CfsPurlinDesign, laid: PurlinLaid, codeReason: string | null): CfsPurlinRow[] {
  const by = new Map<string, { lines: string[]; input: CfsPurlinParsed }>();
  for (const x of laid.lines) {
    const input = purlinInput(settings, d, laid.role, x);
    const key = JSON.stringify(input);
    const row = by.get(key);
    if (row) row.lines.push(x.key); else by.set(key, { lines: [x.key], input });
  }
  return [...by.values()].map(({ lines, input }): CfsPurlinRow => {
    if (codeReason) return { lines, input, result: null, status: "not_checked", why: codeReason };
    if (input.spansFt.some((v) => v > 60)) return { lines, input, result: null, status: "not_checked", why: "A span is over the 60 ft worked out here." };
    const r = checkCfsPurlin(input);
    if ("refused" in r) return { lines, input, result: null, status: "not_checked", why: r.refused };
    const over = r.checks.filter((c) => c.status === "over").sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0));
    const open = r.checks.filter((c) => c.status === "not_checked" || c.status === "unsupported");
    if (over[0]) return { lines, input, result: r, status: "over", why: over.slice(0, 2).map((c) => `${c.label} is at ${(c.ratio ?? 0).toFixed(2)}`).join("; ") + "." };
    if (open[0]) return { lines, input, result: r, status: "not_checked", why: open.slice(0, 3).map((c) => `${c.label}: ${c.how}`).join(" ") + (open.length > 3 ? ` And ${open.length - 3} more.` : "") };
    return { lines, input, result: r, status: "ok", why: "" };
  });
}

function supportLoads(settings: CfsPurlinSettings, lines: readonly PurlinLine[], rows: readonly CfsPurlinRow[]): CfsPurlinSupportLoad[] {
  const result = new Map(rows.flatMap((r) => (r.result ? r.lines.map((k) => [k, r.result] as const) : [])));
  const out = new Map<string, { places: CfsPurlinSupportLoad["places"][number][]; cases: Partial<Record<CfsPurlinCase, number>> }>();
  for (const x of lines) {
    const r = result.get(x.key);
    if (!r?.reactions.length) continue;
    x.supports.forEach((s, k) => {
      const at = pick(r.reactions, k);
      const row = out.get(s.id) ?? { places: [], cases: {} };
      row.places.push({ line: x.key, plane: x.plane, upMm: x.upMm, cases: at.cases, mostLb: at.mostLb, leastLb: at.leastLb });
      for (const [c, v] of Object.entries(at.cases) as [CfsPurlinCase, number][]) row.cases[c] = (row.cases[c] ?? 0) + v;
      out.set(s.id, row);
    });
  }
  return (settings.layout?.supports ?? []).flatMap((id) => { const row = out.get(id); return row ? [{ id, ...row }] : []; });
}

function weightOf(settings: CfsPurlinSettings, laid: PurlinLaid): CfsPurlinWeight {
  const l = settings.layout;
  if (!l) return NOTHING;
  const plf = l.sections.map((s) => { const g = zeeGross(s); return typeof g === "string" ? 0 : g.weightLbPerFt; });
  const [lengthMm, steelLb] = laid.lines.flatMap((x) => x.pieces).reduce<[number, number]>(([long, lb], p) => [long + p.toMm - p.fromMm, lb + ((p.toMm - p.fromMm) / FT) * pick(plf, p.section)], [0, 0]);
  const whole = laid.lines.reduce((lb, x) => { const ends = x.overhangMm[0] + x.overhangMm[1]; return lb + x.spansMm.reduce((sum, mm, k) => sum + (mm / FT) * pick(plf, pick(x.sections, k)), 0) + (ends / FT) * pick(plf, pick(x.sections, 0)); }, 0);
  const b = settings.design?.restraint.bridging;
  // Each row of braces runs up the surface from the first line to the last of its plane.
  const reach = new Map<string, { low: number; high: number; spans: number }>();
  for (const x of laid.lines) { const r = reach.get(x.plane); reach.set(x.plane, { low: Math.min(r?.low ?? Infinity, x.upMm), high: Math.max(r?.high ?? 0, x.upMm), spans: Math.max(r?.spans ?? 0, x.spansMm.length) }); }
  const bridgingLb = b ? [...reach.values()].reduce((lb, r) => lb + ((r.high - r.low) / FT) * b.plf * b.perSpan * r.spans, 0) : 0;
  return { lengthMm, steelLb, lapsLb: Math.max(0, steelLb - whole), bridgingLb, totalLb: steelLb + bridgingLb };
}

export interface CfsPurlinCut { readonly section: string; readonly lengthMm: number; readonly count: number; readonly weightLb: number }
/** What to cut, longest first. */
export function cfsPurlinCutList(r: Pick<CfsPurlinsRead, "lines" | "settings">): CfsPurlinCut[] {
  const by = new Map<string, CfsPurlinCut>();
  for (const x of r.lines) for (const p of x.pieces) {
    const s = r.settings.layout?.sections[p.section];
    if (!s) continue;
    const g = zeeGross(s);
    const lengthMm = Math.round(p.toMm - p.fromMm);
    const key = `${s.name}|${lengthMm}`;
    const was = by.get(key);
    by.set(key, { section: s.name, lengthMm, count: (was?.count ?? 0) + 1, weightLb: (was?.weightLb ?? 0) + (typeof g === "string" ? 0 : ((p.toMm - p.fromMm) / IN / 12) * g.weightLbPerFt) });
  }
  return [...by.values()].sort((a, b) => a.section.localeCompare(b.section) || b.lengthMm - a.lengthMm);
}
