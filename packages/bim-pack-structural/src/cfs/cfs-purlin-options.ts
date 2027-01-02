// SPDX-License-Identifier: Apache-2.0
import { lengthText, type BimElement, type UnitSystem } from "@permitzip/bim-kernel";
import { z } from "zod";
import { inputDigest } from "../json-parts";
import { stockWaste, type CfsStanding, type CfsWaste } from "./cfs-optimize";
import { cfsPurlinsOf, cfsPurlinTrial, cfsPurlinWeigh, type CfsPurlinsRead, type CfsPurlinWeight } from "./cfs-purlin-from-model";
import { cfsBridgingSchema, cfsLapSchema } from "./cfs-purlin-input";
import { readCfsPurlinSettings, trialCfsPurlinSettings, type CfsPurlinDesign, type CfsPurlinJoint, type CfsPurlinLayout, type CfsPurlinSettingsInput } from "./cfs-purlin-settings";
import { cfsZeeSchema } from "./cfs-zee";

/**
 * The lightest purlins or girts among the choices an engineer lists for one
 * set. Every combination is laid out and weighed, laps and bridging counted,
 * then checked by the set's own engine, lightest first. Checking stops once the
 * first that passes, and all within 2% of it, are done.
 *
 * What the engineer states for the lines as they are, such as a connection's
 * strength, is not taken to hold for another section or spacing unless the
 * search says why it does. A candidate short of that is incomplete and is never
 * recommended. Supports never move, and nothing here changes a model.
 */

const words = z.string().trim().min(3).max(300);
/** Evidence for the present lines that can hold for others, each with why it does. */
const CARRY = { support: "the strength of its connections to the supports", panel: "the panel's hold on it", tested: "the roof system's test", panelScrews: "the panel's screws", bridging: "the bridging", load: "where the panel's load comes onto the flange" } as const;
type Carry = keyof typeof CARRY;

export const cfsPurlinSearchSchema = z.strictObject({
  /** One section for every span, in place of what the set has now. */
  sections: z.array(cfsZeeSchema).max(30).default([]),
  steels: z.array(z.strictObject({ fyKsi: z.number().positive().max(100), fuKsi: z.number().positive().max(120), source: words })).max(4).default([]),
  spacingsMm: z.array(z.number().min(150).max(6100)).max(12).default([]),
  /** At every support between the ends. */
  joints: z.array(z.union([z.enum(["through", "meet"]), cfsLapSchema])).max(12).default([]),
  bridging: z.array(z.union([z.literal("none"), cfsBridgingSchema])).max(6).default([]),
  carries: z.partialRecord(z.enum(Object.keys(CARRY) as [Carry, ...Carry[]]), words).default({}),
  stockMm: z.array(z.number().min(600).max(30_000)).max(6).default([]),
  /** The most to check. What is left out is counted and said. */
  most: z.number().int().min(1).max(200).default(60),
});
export type CfsPurlinSearchInput = z.input<typeof cfsPurlinSearchSchema>;
type Search = z.output<typeof cfsPurlinSearchSchema>;
/** Combinations laid out and weighed at most. */
const MOST_MADE = 600;
/** Heavier than the lightest by no more than this is worth comparing. */
const CLOSE = 1.02;

export interface CfsPurlinCandidate {
  readonly id: string;
  readonly label: string;
  readonly standing: CfsStanding;
  readonly reasons: readonly string[];
  readonly weight: CfsPurlinWeight;
  readonly lines: number;
  readonly pieces: number;
  readonly worst: number | null;
  readonly governs: string | null;
  readonly waste: CfsWaste | null;
  /** What it stands on that isn't worked out here. */
  readonly carried: readonly string[];
}
export interface CfsPurlinComparison {
  readonly set: string;
  /** The set, its roof or wall, its loads and this search. A change made from this refuses once any of it differs. */
  readonly basis: string;
  readonly current: CfsPurlinCandidate;
  /** Those checked: passing first, then by weight. */
  readonly candidates: readonly CfsPurlinCandidate[];
  readonly outcome: "change" | "keep" | "none";
  readonly recommended: string | null;
  readonly why: string;
  readonly stops: readonly { readonly what: string; readonly count: number }[];
  readonly searched: { readonly possible: number; readonly made: number; readonly same: number; readonly checked: number; readonly heavier: number; readonly unchecked: number; readonly exhaustive: boolean; readonly said: string };
}
type Refused = { readonly refused: string };
type Elements = Readonly<Record<string, BimElement>>;

interface Made { readonly id: string; readonly label: string; readonly settings: CfsPurlinSettingsInput; readonly gaps: readonly string[]; readonly carried: readonly string[] }

const jointName = (j: CfsPurlinJoint, units?: UnitSystem) => (typeof j !== "string" ? `lapped ${lengthText(j.leftFt * 304.8, units)} / ${lengthText(j.rightFt * 304.8, units)}` : j === "through" ? "one piece through" : "simple spans");

function* choices(now: { layout: CfsPurlinLayout; design: CfsPurlinDesign; hostId: string }, s: Search, units?: UnitSystem): Generator<Made> {
  const { layout, design } = now;
  // Replacing a section replaces every span, including those with a different flange.
  const usedSections = [...new Set(layout.spanSections ?? [0])].map((index) => layout.sections[index]);
  for (const zee of [null, ...s.sections]) for (const steel of [null, ...s.steels]) for (const spacing of [null, ...s.spacingsMm]) for (const j of [null, ...s.joints]) for (const b of [null, ...s.bridging]) {
    if (!zee && !steel && spacing === null && j === null && b === null) continue;
    const { atMm: _at, ...free } = layout;
    const { spanSections: _of, ...one } = spacing === null ? layout : { ...free, spacingMm: spacing };
    const { acceptedFor: _for, acceptedDespite: _despite, ...open } = design;
    const { bridging: _was, ...held } = open.restraint;
    const evidence: [Carry, boolean][] = [
      ["support", (zee !== null || steel !== null) && [design.support, ...Object.values(design.supportAt ?? {})].some((x) => x.downLb !== undefined || x.upLb !== undefined)],
      ["panel", (zee !== null || spacing !== null) && design.restraint.panel !== undefined],
      ["tested", spacing !== null && design.restraint.tested !== undefined],
      ["panelScrews", spacing !== null && design.panelScrews !== undefined && "elsewhere" in design.panelScrews],
      ["bridging", spacing !== null && b === null && design.restraint.bridging !== undefined],
      ["load", zee !== null && usedSections.some((section) => !section || Math.abs(zee.topFlangeIn - section.topFlangeIn) > 1e-6 || Math.abs(zee.bottomFlangeIn - section.bottomFlangeIn) > 1e-6)],
    ];
    const need = evidence.flatMap(([k, on]) => (on ? [k] : []));
    const gaps = need.filter((k) => !s.carries[k]).map((k) => `${CARRY[k]} was stated for the lines as they are, and nothing says it holds for this choice (carries.${k})`);
    if (spacing !== null && design.lines) gaps.push("some lines have loads of their own by number, and another spacing puts other lines there");
    const settings: CfsPurlinSettingsInput = {
      hostId: now.hostId,
      layout: { ...(zee ? one : spacing === null ? layout : { ...free, spacingMm: spacing }), ...(zee ? { sections: [zee] } : {}), ...(j === null ? {} : { joints: j }) },
      design: { ...open, ...(steel ? { fyKsi: steel.fyKsi, fuKsi: steel.fuKsi, materialSource: steel.source } : {}), restraint: b === null ? open.restraint : b === "none" ? held : { ...held, bridging: b } },
    };
    const label = [zee?.name, steel && `Fy ${steel.fyKsi} ksi`, spacing !== null && `at ${lengthText(spacing, units)}`, j !== null && jointName(j, units), b === "none" ? "no bridging" : b && `${b.perSpan} rows of bridging`].filter(Boolean).join(", ");
    yield { id: inputDigest([zee, steel, spacing, j, b]).slice(0, 10), label, settings, gaps, carried: need.flatMap((k) => (s.carries[k] ? [`${CARRY[k]}: ${s.carries[k]}`] : [])) };
  }
}

function candidate(id: string, label: string, r: CfsPurlinsRead, gaps: readonly string[], carried: readonly string[], stockMm: readonly number[], units?: UnitSystem): CfsPurlinCandidate {
  const checks = r.rows.flatMap((x) => (x.result?.checks ?? []).map((c) => ({ ...c, line: x.lines[0] ?? "" })));
  const worst = checks.reduce<(typeof checks)[number] | null>((big, c) => ((c.ratio ?? -1) > (big?.ratio ?? -1) ? c : big), null);
  const out = r.rows.some((x) => x.status === "over");
  const unsupported = r.findings.filter((f) => f.severity === "error" && f.incomplete);
  const standing: CfsStanding = out ? "failed" : unsupported.length || r.rows.some((x) => !x.result) ? "unsupported" : gaps.length || r.engineering !== "complete" ? "incomplete" : "feasible";
  const pieces = r.lines.flatMap((x) => x.pieces.map((p) => ({ role: r.role, designation: r.settings.layout?.sections[p.section]?.name ?? "", lengthMm: p.toMm - p.fromMm })));
  return {
    id, label, standing, weight: r.weight, lines: r.lines.length, pieces: pieces.length, worst: r.worst, governs: worst?.ratio == null ? null : `${worst.line}: ${worst.label}`,
    reasons: standing === "feasible" ? [] : [...(out ? r.rows.filter((x) => x.status === "over").map((x) => `${x.lines[0]}: ${x.why}`) : r.unresolved), ...gaps],
    waste: stockMm.length ? stockWaste(pieces, stockMm, units) : null, carried: [...carried, ...r.external],
  };
}

const basisOf = (r: CfsPurlinsRead, s: Search): string => inputDigest([r.id, r.digest, s]);

export function compareCfsPurlins(elements: Elements, el: BimElement, input: CfsPurlinSearchInput, units?: UnitSystem): CfsPurlinComparison | Refused {
  const parsed = cfsPurlinSearchSchema.safeParse(input);
  if (!parsed.success) { const [i] = parsed.error.issues; return { refused: `The choices can't be read: ${i?.path.join(".") ?? ""} ${i?.message ?? ""}`.trim() }; }
  const s = parsed.data;
  const now = cfsPurlinsOf(elements, el, units);
  if (!now) return { refused: `${el.id} is not a set of steel purlins or girts.` };
  const { layout, design, hostId } = now.settings;
  if (!layout || !design || !hostId) return { refused: now.settings.drawingOnly ? "This copy shares the drawing only, so there is nothing to compare." : "State the layout and the loads first: there is nothing to compare against." };
  const possible = (s.sections.length + 1) * (s.steels.length + 1) * (s.spacingsMm.length + 1) * (s.joints.length + 1) * (s.bridging.length + 1) - 1;
  if (!possible) return { refused: "List at least one section, steel, spacing, joint or bridging to compare." };
  const current = candidate("now", "as it is", now, [], [], s.stockMm, units);
  const seen = new Set([inputDigest([layout, design])]);
  const made: (Made & { readonly lb: number })[] = [];
  let same = 0;
  let tried = 0;
  for (const m of choices({ layout, design, hostId }, s, units)) {
    if (tried >= MOST_MADE) break;
    tried += 1;
    const settings = trialCfsPurlinSettings(m.settings);
    if ("refused" in settings) return settings;
    const key = inputDigest([settings.layout, settings.design]);
    if (seen.has(key)) { same += 1; continue; }
    seen.add(key);
    const w = cfsPurlinWeigh(elements, el, settings);
    if (w) made.push({ ...m, lb: w.weight.totalLb });
  }
  made.sort((a, b) => a.lb - b.lb || (a.id < b.id ? -1 : 1));
  const checked: CfsPurlinCandidate[] = [];
  let best: number | null = current.standing === "feasible" ? current.weight.totalLb : null;
  let heavier = 0;
  for (const m of made) {
    if (best !== null && m.lb > best * CLOSE) { heavier += 1; continue; }
    if (checked.length >= s.most) continue;
    const r = cfsPurlinTrial(elements, el, m.settings, units);
    if ("refused" in r) return r;
    const c = candidate(m.id, m.label, r, m.gaps, m.carried, s.stockMm, units);
    checked.push(c);
    if (c.standing === "feasible") best = Math.min(best ?? Infinity, c.weight.totalLb);
  }
  const unchecked = made.length - checked.length - heavier;
  const notMade = possible - tried;
  const exhaustive = unchecked === 0 && notMade === 0;
  const order: Readonly<Record<CfsStanding, number>> = { feasible: 0, incomplete: 1, failed: 2, unsupported: 3 };
  const candidates = [...checked].sort((a, b) => order[a.standing] - order[b.standing] || a.weight.totalLb - b.weight.totalLb || (a.id < b.id ? -1 : 1));
  const [first] = candidates;
  const wins = first?.standing === "feasible" && (current.standing !== "feasible" || first.weight.totalLb < current.weight.totalLb - 1e-6) ? first : null;
  const lb = (v: number) => `${Math.round(v).toLocaleString("en-US")} lb`;
  const outcome = wins ? "change" : current.standing === "feasible" ? "keep" : "none";
  const limits = exhaustive ? "Every choice was checked or is heavier." : `${unchecked + notMade} choices were not checked, so a lighter one may be among them.`;
  const stops = new Map<string, number>();
  if (outcome === "none") for (const c of candidates) for (const what of new Set(c.reasons.map((x) => x.replace(/^[^:]*: /, "")))) stops.set(what, (stops.get(what) ?? 0) + 1);
  return {
    set: el.id, basis: basisOf(now, s), current, candidates, outcome, recommended: wins?.id ?? null,
    why: !exhaustive ? `Partial search. ${wins ? `${wins.label}: the lightest passing choice checked is ${lb(wins.weight.totalLb)}.` : outcome === "keep" ? "No lighter choice checked passes." : "No checked choice passes."} ${limits}`
      : wins ? `${wins.label}: ${lb(wins.weight.totalLb)} of steel against ${lb(current.weight.totalLb)} now${current.standing === "feasible" ? "" : current.standing === "failed" ? ", which doesn't pass" : ", which isn't fully checked"}. ${limits}`
      : outcome === "keep" ? `Nothing listed that passes is lighter than the lines as they are, ${lb(current.weight.totalLb)}. ${limits}` : `Nothing listed passes, and neither do the lines as they are. ${limits}`,
    stops: [...stops].map(([what, count]) => ({ what, count })).sort((a, b) => b.count - a.count).slice(0, 8),
    searched: { possible, made: made.length, same, checked: checked.length, heavier, unchecked: unchecked + notMade, exhaustive, said: `${possible} choices: ${checked.length} checked, ${heavier} heavier than one that passes, ${same} the same as another, ${unchecked + notMade} not checked.` },
  };
}

/** The settings of one candidate, unaccepted, or why they can't be used: the model, the loads or the search differ now, or it doesn't pass. */
export function cfsPurlinChoice(elements: Elements, el: BimElement, input: CfsPurlinSearchInput, pickId: string, basis: string, units?: UnitSystem): CfsPurlinSettingsInput | Refused {
  const s = cfsPurlinSearchSchema.safeParse(input);
  const now = cfsPurlinsOf(elements, el, units);
  const { layout, design, hostId } = readCfsPurlinSettings(el).settings;
  if (!s.success || !now || !layout || !design || !hostId) return { refused: "The set or the choices can't be read." };
  if (basisOf(now, s.data) !== basis) return { refused: "The model, the loads or the choices have changed since they were compared. Compare them again." };
  for (const m of choices({ layout, design, hostId }, s.data, units)) {
    if (m.id !== pickId) continue;
    const r = cfsPurlinTrial(elements, el, m.settings, units);
    if ("refused" in r) return r;
    const c = candidate(m.id, m.label, r, m.gaps, m.carried, [], units);
    if (c.standing !== "feasible") return { refused: `${m.label} is ${c.standing}: ${c.reasons[0] ?? "not every check is worked out"}. Only a choice that passes every check can be used.` };
    // Why its evidence holds goes with it, so the set still says so once the search is gone.
    const carried = m.carried.length ? `. ${m.carried.join("; ")}` : "";
    const source = `${m.settings.design?.materialSource ?? ""}${carried}`;
    return source.length > 300 ? { refused: "The reasons its evidence holds are too long to keep with the set. Shorten them." } : { ...m.settings, ...(m.settings.design ? { design: { ...m.settings.design, materialSource: source } } : {}) };
  }
  return { refused: `There is no choice ${pickId} in this search.` };
}
