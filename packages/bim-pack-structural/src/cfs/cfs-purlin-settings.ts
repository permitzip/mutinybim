// SPDX-License-Identifier: Apache-2.0
import { elementsOfKind, readingKinds, type BimElement } from "@permitzip/bim-kernel";
import type { PackParameterSet } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { jsonParameters, partKeys, readJson, readJsonValues, writeJson, type JsonField } from "../json-parts";
import { cfsLapSchema, cfsPurlinLoadsSchema, cfsPurlinSchema, cfsPurlinSupportSchema, cfsRestraintSchema } from "./cfs-purlin-input";
import { cfsZeeSchema } from "./cfs-zee";

/**
 * What a set of Z purlins or girts stores: the roof or wall it is on, the frames
 * the engineer names under it, the sections, spacing and joints, and the loads
 * and evidence it is checked for. Lines and results are worked out on every
 * read and never stored. A purlin set and a wood or steel rafter set can share a
 * roof: a purlin can carry a deck by itself, or bear on rafters.
 */

export const CFS_PURLIN_CLASS = "struct.cfs_purlins";
export const CFS_PURLIN_CATEGORY = "cfs_purlins";
export const CFS_PURLIN_HOST_KEY = "struct.cfs_purlins_host";
const DRAWING_ONLY = "struct.cfs_purlins_drawing_only";

const id = z.string().trim().min(1).max(80);
const mm = z.number().finite().nonnegative().max(100_000);
const words = z.string().trim().min(3).max(200);
/** A line's name: its roof plane and its number up from the low edge, or a girt's number up from the wall's base. */
const lineKey = z.string().regex(/^(f\d{1,2}-P|G)[1-9]\d{0,2}$/, "is a line's name such as f0-P3 or G2");
/** In a guest's copy: how far the steel laps, and nothing about its bolts. */
const drawnLap = z.strictObject({ leftFt: z.number().finite().positive().max(15), rightFt: z.number().finite().positive().max(15), drawnOnly: z.literal(true) });
const joint = z.union([z.enum(["through", "meet"]), cfsLapSchema, drawnLap]);
export type CfsPurlinJoint = z.output<typeof joint>;

const layout = z.strictObject({
  /** The frames, walls or columns the lines bear on, by id. A line bears on whichever of them it crosses. */
  supports: z.array(id).min(1).max(40),
  sections: z.array(cfsZeeSchema).min(1).max(6),
  /** Which section each span has, counted from 0, from the end its line starts at. The first for all where left out. */
  spanSections: z.array(z.number().int().min(0).max(5)).max(30).optional(),
  /** Center to center along the surface, no more than this. */
  spacingMm: mm.min(150).max(6100),
  /** From the low edge to the first line and from the last line to the high edge. */
  lowEdgeMm: mm.default(150), highEdgeMm: mm.default(150),
  /** In place of a spacing: every line's distance up from the low edge. */
  atMm: z.array(mm).min(1).max(120).refine((v) => new Set(v).size === v.length, "Lines must be distinct.").optional(),
  /** Roof planes to frame, as f0 or f1. All of them where left out. */
  planes: z.array(z.string().regex(/^f\d{1,2}$/, "is a plane such as f0")).min(1).max(20).optional(),
  /** Which way a flat roof's lines run, in degrees from +X. A sloped plane's run level across it. */
  directionDeg: z.number().finite().min(-360).max(360).optional(),
  outerFlange: z.enum(["upslope", "downslope"]).default("upslope"),
  /** At each support between the ends, from the end its line starts at. */
  joints: z.union([joint, z.array(joint).max(29)]).default("meet"),
  coating: z.string().trim().max(40).optional(),
});
export type CfsPurlinLayout = z.output<typeof layout>;

/** What one line has that the others don't: a load at one place, or the wind of an edge zone. */
const ownLoads = cfsPurlinLoadsSchema.pick({ deadPsf: true, roofLivePsf: true, snowPsf: true, windPressurePsf: true, windSuctionPsf: true, strips: true, points: true }).partial().extend({
  strips: cfsPurlinLoadsSchema.shape.strips.unwrap().optional(), points: cfsPurlinLoadsSchema.shape.points.unwrap().optional(), source: words,
});
const engine = cfsPurlinSchema.shape;
const design = z.strictObject({
  method: engine.method, fyKsi: engine.fyKsi, fuKsi: engine.fuKsi, materialSource: engine.materialSource,
  /** How a line is held and carried at a support: for all, and for any that differ by the support's id. */
  support: cfsPurlinSupportSchema, supportAt: z.record(id, cfsPurlinSupportSchema).optional(),
  loadOffWebIn: engine.loadOffWebIn, loads: cfsPurlinLoadsSchema, lines: z.record(lineKey, ownLoads).optional(),
  /** What takes the half of the gap between the outside lines and the edge, where they don't: a base angle, an eave strut. */
  edges: z.strictObject({ low: words.optional(), high: words.optional() }).optional(),
  restraint: cfsRestraintSchema, panelScrews: engine.panelScrews, service: engine.service,
  acceptedFor: z.string().max(40).optional(), acceptedDespite: z.string().trim().min(10).max(300).optional(),
});
export type CfsPurlinDesign = z.output<typeof design>;

const LAYOUT: JsonField<CfsPurlinLayout> = {
  key: "struct.cfs_purlins_layout", max: 4000, label: "Purlin layout", property: "Layout", schema: layout,
  description: "JSON: { supports: [ids of the frames, walls or columns under it], sections: [Z sizes with their source], spacingMm or atMm, lowEdgeMm?, highEdgeMm?, planes?, outerFlange?, spanSections?, joints? }. Written by structural.steelPurlins.",
};
const DESIGN: JsonField<CfsPurlinDesign> = {
  key: "struct.cfs_purlins_design", max: 8000, label: "Purlin loads and evidence", property: "DesignLoads", schema: design,
  description: "JSON: the method, material, loads, what holds the lines and their connections, each with its source. Written by structural.steelPurlins.",
};

export const cfsPurlinParameters = (): PackParameterSet["parameters"] => {
  const at = { classId: CFS_PURLIN_CLASS, group: "Steel purlins and girts", pset: "MutinyBIM_SteelPurlins" };
  return [
    { key: CFS_PURLIN_HOST_KEY, label: "Framed roof or wall", classes: [CFS_PURLIN_CLASS], valueType: "text" as const, maxLength: 80, group: at.group, description: "Element id of the roof these purlins, or the wall these girts, are on.", ifc: { pset: at.pset, property: "Host" } },
    { key: DRAWING_ONLY, label: "Drawing only", classes: [CFS_PURLIN_CLASS], valueType: "text" as const, maxLength: 3, group: at.group, description: "Set on a guest's copy: the drawing was shared, and any loads and checks were not.", ifc: { pset: at.pset, property: "DrawingOnly" } },
    ...jsonParameters([LAYOUT, DESIGN] as JsonField<unknown>[], at),
  ];
};

export const isCfsPurlins = (el: BimElement | undefined): boolean => el?.kind === "component" && el.classId === CFS_PURLIN_CLASS;

export interface CfsPurlinSettings {
  readonly hostId: string | null;
  readonly layout: CfsPurlinLayout | null;
  readonly design: CfsPurlinDesign | null;
  /** Only in a guest's copy: the drawing was shared, and whatever loads and checks the set has were not. */
  readonly drawingOnly: boolean;
}
export interface CfsPurlinStored { readonly settings: CfsPurlinSettings; readonly problems: readonly string[] }
const memo = new WeakMap<BimElement, CfsPurlinStored>();
export function readCfsPurlinSettings(el: BimElement): CfsPurlinStored {
  const hit = memo.get(el);
  if (hit) return hit;
  const problems: string[] = [];
  const values = el.kind === "component" ? el.values : undefined;
  const raw = values?.[CFS_PURLIN_HOST_KEY];
  const loads = readJson(el, DESIGN, problems) ?? null;
  const out: CfsPurlinStored = {
    settings: { hostId: typeof raw === "string" && raw.trim() ? raw.trim() : null, layout: readJson(el, LAYOUT, problems) ?? null, design: loads, drawingOnly: !loads && values?.[DRAWING_ONLY] === "yes" },
    problems,
  };
  memo.set(el, out);
  return out;
}

export interface CfsPurlinSettingsInput { readonly hostId: string; readonly layout: z.input<typeof layout>; readonly design?: z.input<typeof design> | undefined }
type Values = { readonly values: Record<string, string | null> } | { readonly refused: string };

/** The values to store, checked, or why not. */
export function cfsPurlinValues(s: CfsPurlinSettingsInput): Values {
  const values: Record<string, string | null> = { [CFS_PURLIN_HOST_KEY]: s.hostId };
  const refused = writeJson(LAYOUT, s.layout as CfsPurlinLayout, values) ?? (s.design ? writeJson(DESIGN, s.design as CfsPurlinDesign, values) : null);
  if (!s.design) for (const k of partKeys(DESIGN)) values[k] = null;
  return refused ? { refused } : { values };
}
/** Settings checked as they would be stored and read back, without storing them. */
export function trialCfsPurlinSettings(s: CfsPurlinSettingsInput): CfsPurlinSettings | { readonly refused: string } {
  const encoded = cfsPurlinValues(s);
  if ("refused" in encoded) return encoded;
  const problems: string[] = [];
  const out = { hostId: s.hostId, layout: readJsonValues(encoded.values, LAYOUT, problems) ?? null, design: readJsonValues(encoded.values, DESIGN, problems) ?? null, drawingOnly: false };
  return problems[0] ? { refused: problems[0] } : out;
}
/** Only the loads and acceptance, for recording a decision on a set as it stands. */
export function cfsPurlinDesignValues(d: CfsPurlinDesign): Values {
  const values: Record<string, string | null> = {};
  const refused = writeJson(DESIGN, d, values);
  return refused ? { refused } : { values };
}

/** What a guest's copy may hold: the host, the layout, and that nothing else was shared. */
export const CFS_PURLIN_GUEST_KEYS: readonly string[] = [CFS_PURLIN_HOST_KEY, ...partKeys(LAYOUT), DRAWING_ONLY];
export function cfsPurlinGuestRecord(hostId: string, l: CfsPurlinLayout | null): Record<string, string> {
  const out: Record<string, string | null> = { [CFS_PURLIN_HOST_KEY]: hostId, [DRAWING_ONLY]: "yes" };
  if (l) writeJson(LAYOUT, l, out);
  return Object.fromEntries(Object.entries(out).flatMap(([k, v]) => (v === null ? [] : [[k, v]])));
}

const index = new WeakMap<object, ReadonlyMap<string, readonly string[]>>();
/** Every roof and wall with purlins or girts: its sets in id order. The first frames it. */
export function cfsPurlinIndex(view: Readonly<Record<string, BimElement>>): ReadonlyMap<string, readonly string[]> {
  const elements = readingKinds(view, ["component"]);
  const hit = index.get(elements);
  if (hit) return hit;
  const out = new Map<string, string[]>();
  for (const el of elementsOfKind(elements, "component")) {
    if (!isCfsPurlins(el)) continue;
    const { hostId } = readCfsPurlinSettings(el).settings;
    if (hostId) out.set(hostId, [...(out.get(hostId) ?? []), el.id].sort());
  }
  index.set(elements, out);
  return out;
}
