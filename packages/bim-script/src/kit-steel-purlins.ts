// SPDX-License-Identifier: Apache-2.0
import { levelOf, surfaceFaceRow, type BimElement } from "@permitzip/bim-kernel";
import {
  CFS_PURLIN_CATEGORY, CFS_PURLIN_CLASS, cfsPurlinChoice, cfsPurlinCutList, cfsPurlinDesignValues, cfsPurlinIndex, cfsPurlinsOf, cfsPurlinValues, compareCfsPurlins, isCfsPurlins, readCfsPurlinSettings,
  type CfsPurlinCheck, type CfsPurlinComparison, type CfsPurlinCut, type CfsPurlinResult, type CfsPurlinSearchInput, type CfsPurlinSettingsInput, type CfsPurlinSupportLoad, type CfsPurlinWeight,
} from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";
import { elementsOf, unitsOf } from "./kit-wall-framing";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

/**
 * structural.steelPurlins / steelPurlinsOf / steelPurlinSets / acceptSteelPurlins / steelPurlinOptions / useSteelPurlins:
 * cold-formed steel Z purlins on a roof and girts on a wall. Lines and checks are worked out on every read. Laying them
 * out approves nothing: only acceptSteelPurlins records that someone did.
 */

export interface SteelPurlinsSpec {
  /** The roof the purlins carry, or the wall the girts carry. */
  readonly on: string;
  /** What they bear on (supports), the Z sections, the spacing and the joints over the supports. */
  readonly layout: CfsPurlinSettingsInput["layout"];
  /** Loads, material, what holds the steel and its connections, each with its source. Without it nothing is checked. */
  readonly design?: CfsPurlinSettingsInput["design"];
  /** Change this set; leave out to create one. */
  readonly id?: string;
}
export interface SteelPurlinLine {
  readonly key: string; readonly plane: string; readonly lengthMm: number; readonly upMm: number; readonly tributaryMm: number; readonly slope: number;
  readonly from: { readonly x: number; readonly y: number; readonly z: number }; readonly to: { readonly x: number; readonly y: number; readonly z: number };
  readonly spansMm: readonly number[]; readonly overhangMm: readonly [number, number];
  readonly supports: readonly { readonly id: string; readonly atMm: number }[];
  readonly pieces: readonly { readonly id: string; readonly section: string; readonly fromMm: number; readonly toMm: number }[];
}
export interface SteelPurlinInfo {
  readonly id: string; readonly on: string | null; readonly role: "purlin" | "girt";
  /** The lines could be laid out. Says nothing of their strength: read engineering for that. */
  readonly complete: boolean;
  /** none: no loads stated. open: something is unchecked. over: something fails. complete: every check is worked out. */
  readonly engineering: "none" | "open" | "over" | "complete";
  /** It has laps, whose stiffness no test shows: a study, not a design that can be accepted or recommended. */
  readonly provisional: boolean;
  readonly code: string;
  readonly lines: readonly SteelPurlinLine[];
  /** One row for lines that are the same in every way that counts. */
  readonly design: readonly { readonly lines: readonly string[]; readonly status: "ok" | "over" | "not_checked"; readonly worst: number | null; readonly why: string; readonly checks: readonly CfsPurlinCheck[]; readonly reactions: CfsPurlinResult["reactions"]; readonly deflections: CfsPurlinResult["deflections"]; readonly momentsLbFt: CfsPurlinResult["momentsLbFt"] | null }[];
  /** What the lines bring to each frame, wall or column, by case, square to the roof or wall: positive presses on it. */
  readonly supportLoads: readonly CfsPurlinSupportLoad[];
  readonly weight: CfsPurlinWeight;
  readonly cutList: readonly CfsPurlinCut[];
  /** What the checks lean on and don't work out. */
  readonly checkedElsewhere: readonly string[];
  readonly unresolved: readonly string[];
  readonly acceptance: { readonly state: "current" | "stale"; readonly despite: string | null } | null;
  readonly findings: readonly { readonly severity: "error" | "warning" | "info"; readonly code: string; readonly message: string }[];
}

const SPEC = knownOptionKeys<SteelPurlinsSpec>({ on: true, layout: true, design: true, id: true });
const fail = (call: string, message: string): never => { throw new ScriptRunError(`${call}: ${message}`); };

/** A set by its own id, or by the roof or wall it is on. */
function setOf(ctx: ScriptContext, call: string, id: string): BimElement {
  const elements = elementsOf(ctx);
  const own = isCfsPurlins(elements[id]) ? elements[id] : elements[cfsPurlinIndex(elements).get(id)?.[0] ?? ""];
  return own ?? fail(call, `there are no steel purlins or girts ${id}, and none on a roof or wall of that id. Read components in the script's reads.`);
}

function info(ctx: ScriptContext, call: string, el: BimElement): SteelPurlinInfo {
  const r = cfsPurlinsOf(elementsOf(ctx), el, unitsOf(ctx)) ?? fail(call, `${el.id} is not a set of steel purlins or girts.`);
  const round = (v: number) => Math.round(v * 1000) / 1000;
  const sections = r.settings.layout?.sections ?? [];
  return {
    id: r.id, on: r.hostId, role: r.role, complete: r.complete, engineering: r.engineering, provisional: r.provisional, code: r.code.ok ? `AISI S100-${r.code.record.edition}` : r.code.reason,
    lines: r.lines.map((x) => {
      const at = (d: number) => ({ x: round(x.start.x + x.axes.along.x * d), y: round(x.start.y + x.axes.along.y * d), z: round(x.start.z + x.axes.along.z * d) });
      return {
        key: x.key, plane: x.plane, lengthMm: round(x.lengthMm), upMm: round(x.upMm), tributaryMm: round(x.tributaryMm), slope: x.slope, from: at(0), to: at(x.lengthMm), spansMm: x.spansMm.map(round), overhangMm: x.overhangMm,
        supports: x.supports.map((s) => ({ id: s.id, atMm: round(s.atMm) })), pieces: x.pieces.map((p) => ({ id: p.id, section: sections[p.section]?.name ?? "", fromMm: round(p.fromMm), toMm: round(p.toMm) })),
      };
    }),
    design: r.rows.map((d) => ({ lines: d.lines, status: d.status, worst: d.result?.worst ?? null, why: d.why, checks: d.result?.checks ?? [], reactions: d.result?.reactions ?? [], deflections: d.result?.deflections ?? [], momentsLbFt: d.result?.momentsLbFt ?? null })),
    supportLoads: r.supportLoads, weight: r.weight, cutList: cfsPurlinCutList(r), checkedElsewhere: r.external, unresolved: r.unresolved,
    acceptance: r.choice === "none" ? null : { state: r.choice, despite: r.despite }, findings: r.findings.map((f) => ({ severity: f.severity, code: f.code, message: f.message })),
  };
}

function write(ctx: ScriptContext, call: string, input: CfsPurlinSettingsInput, id: string | undefined): string {
  const elements = elementsOf(ctx);
  const host = elements[input.hostId];
  if (!host || !(host.kind === "wall" || surfaceFaceRow(host.kind)?.role === "roof")) return fail(call, `${input.hostId} is not a roof or a wall.`);
  const existing = cfsPurlinIndex(elements).get(input.hostId)?.[0];
  if (existing && id !== undefined && id !== existing) fail(call, `${input.hostId} already has purlins or girts in ${existing}. Change that set (leave id out), or delete it first.`);
  const had = elements[id ?? existing ?? ""];
  if (had && !isCfsPurlins(had)) fail(call, `${had.id} is a ${had.kind}, not a set of steel purlins or girts.`);
  // An earlier acceptance stays with the set, so new loads or sizes make it stale instead of dropping it.
  const { acceptedFor, acceptedDespite } = (had ? readCfsPurlinSettings(had).settings.design : null) ?? {};
  const encoded = cfsPurlinValues(input.design ? { ...input, design: { ...input.design, acceptedFor, acceptedDespite } } : input);
  if ("refused" in encoded) return fail(call, encoded.refused);
  if (had) { ctx.edit({ type: "set_element_values", elementIds: [had.id], values: encoded.values }); return had.id; }
  const setId = id ?? ctx.id("steel-purlins");
  const levelId = levelOf(elements, host)?.id ?? fail(call, `${input.hostId} has no level.`);
  const ring = (host.kind === "wall" ? [host.start, host.end] : "outline" in host && Array.isArray(host.outline) ? host.outline : "footprint" in host && Array.isArray(host.footprint) ? host.footprint : []) as { x: number; y: number }[];
  const position = ring.length ? { x: ring.reduce((sum, p) => sum + p.x, 0) / ring.length, y: ring.reduce((sum, p) => sum + p.y, 0) / ring.length } : { x: 0, y: 0 };
  ctx.edit({
    type: "create_element", elementId: setId, levelId, kind: "component", category: CFS_PURLIN_CATEGORY, classId: CFS_PURLIN_CLASS,
    placement: { kind: "point", position, rotationDeg: 0 }, size: { widthMm: 300, depthMm: 300 }, values: Object.fromEntries(Object.entries(encoded.values).filter(([, v]) => v !== null)),
  } as Parameters<ScriptContext["edit"]>[0]);
  return setId;
}

export const steelPurlins = {
  /** Lay Z purlins on a roof or girts on a wall, or rewrite its set. Returns the set's id. */
  steelPurlins(ctx: ScriptContext, spec: SteelPurlinsSpec): string {
    const call = "structural.steelPurlins";
    assertKnownOptions(spec, SPEC, call);
    return write(ctx, call, { hostId: spec.on, layout: spec.layout, ...(spec.design ? { design: spec.design } : {}) }, spec.id);
  },
  /** Read purlins or girts as the model is now, by their set or the roof or wall they are on. */
  steelPurlinsOf(ctx: ScriptContext, idOrHost: string): SteelPurlinInfo { return info(ctx, "structural.steelPurlinsOf", setOf(ctx, "structural.steelPurlinsOf", idOrHost)); },
  /** Every set of steel purlins and girts in the model. */
  steelPurlinSets(ctx: ScriptContext): SteelPurlinInfo[] { return Object.values(elementsOf(ctx)).filter((el) => isCfsPurlins(el)).sort((a, b) => (a.id < b.id ? -1 : 1)).map((el) => info(ctx, "structural.steelPurlinSets", el)); },
  /** Record that the sizes are accepted for the loads and geometry as they are now. Refused while anything is open, unless despite gives the reason. Laps are provisional, and no reason accepts them. */
  acceptSteelPurlins(ctx: ScriptContext, idOrHost: string, options?: { readonly despite?: string }): void {
    const call = "structural.acceptSteelPurlins";
    if (options) assertKnownOptions(options, knownOptionKeys<NonNullable<typeof options>>({ despite: true }), call);
    const el = setOf(ctx, call, idOrHost);
    const r = cfsPurlinsOf(elementsOf(ctx), el, unitsOf(ctx)) ?? fail(call, `${idOrHost} can't be read.`);
    const { settings, problems } = readCfsPurlinSettings(el);
    if (problems.length) fail(call, `${idOrHost} can't be read: ${problems.join("; ")}.`);
    if (!settings.design) return fail(call, `${idOrHost} states no loads.`);
    if (!r.lines.length) return fail(call, `${idOrHost} frames nothing: ${r.findings.find((f) => f.severity === "error")?.message ?? "see its findings"}`);
    if (r.provisional) return fail(call, `${idOrHost} has laps whose stiffness no test shows, so it is provisional and can't be accepted, with a reason or without. Use simple spans, or pieces that run through. ${r.unresolved[0] ?? ""}`.trim());
    const despite = options?.despite?.trim();
    if (r.unresolved.length && !(despite && despite.length > 9)) {
      const more = r.unresolved.length > 4 ? ` And ${r.unresolved.length - 4} more.` : "";
      fail(call, `${r.unresolved.length} open: ${r.unresolved.slice(0, 4).join(" | ")}.${more} State the evidence each one needs, or give despite with the engineer's reason.`);
    }
    const encoded = cfsPurlinDesignValues({ ...settings.design, acceptedFor: r.digest, acceptedDespite: r.unresolved.length ? despite : undefined });
    if ("refused" in encoded) return fail(call, encoded.refused);
    ctx.edit({ type: "set_element_values", elementIds: [el.id], values: encoded.values });
  },
  /** Compare sections, steels, spacings, laps and bridging for one set by total weight. Changes nothing. */
  steelPurlinOptions(ctx: ScriptContext, idOrHost: string, choices: CfsPurlinSearchInput): CfsPurlinComparison {
    const call = "structural.steelPurlinOptions";
    const r = compareCfsPurlins(elementsOf(ctx), setOf(ctx, call, idOrHost), choices, unitsOf(ctx));
    return "refused" in r ? fail(call, r.refused) : r;
  },
  /** Put one choice from structural.steelPurlinOptions on the set. Refused if it doesn't pass every check, or if anything has changed since. */
  useSteelPurlins(ctx: ScriptContext, idOrHost: string, choices: CfsPurlinSearchInput, use: { readonly id: string; readonly basis: string }): string {
    const call = "structural.useSteelPurlins";
    assertKnownOptions(use, knownOptionKeys<typeof use>({ id: true, basis: true }), call);
    const el = setOf(ctx, call, idOrHost);
    const r = cfsPurlinChoice(elementsOf(ctx), el, choices, use.id, use.basis, unitsOf(ctx));
    return "refused" in r ? fail(call, r.refused) : write(ctx, call, r, el.id);
  },
};
