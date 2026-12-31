import type { ModelState } from "@permitzip/bim-kernel";
import { building, structural, type ScriptContext, type SteelPurlinsSpec } from "@permitzip/bim-script";
import { cfsPurlinsOf, type CfsPurlinsRead } from "../../src";
import { edit, empty, FT, ft, IN, inch, withCodes as bothCodes } from "./steel-deck";

/** AISI S100's record alone: S240 is for light framing and has nothing to say about a purlin. */
const withCodes = (m: ModelState): Promise<ModelState> => bothCodes(m).then((n) => ({ ...n, elements: Object.fromEntries(Object.entries(n.elements).filter(([id]) => id !== "det-aisi_s240")) }));
/** Loads, evidence and strengths here are synthetic, and stand for no product or place. */
export const ZEE = { name: "8Z2.75x085", depthIn: 8, topFlangeIn: 2.75, bottomFlangeIn: 2.75, lipIn: 0.95, lipAngleDeg: 50, thicknessIn: 0.085, radiusIn: 0.1875, source: "Synthetic size" } as const;
export const LIGHT = { ...ZEE, name: "8Z2.75x070", thicknessIn: 0.07 } as const;
export const LAP = { leftFt: 2, rightFt: 2, bolt: { type: "A307", diameterIn: 0.5, holes: "slotted_in_lap", washers: "both_sides" }, boltsEachEnd: 2, flangeBolts: 2, nested: true, source: "Synthetic lap detail" } as const;
type Design = NonNullable<SteelPurlinsSpec["design"]>;
export const PANEL = { basis: "tested", source: "Synthetic panel test", sidewaysPlf: 150, anchorage: "Synthetic eave strut", holdsTwist: true } as const;
export const DESIGN = {
  method: "ASD", fyKsi: 55, fuKsi: 70, materialSource: "Synthetic steel", support: { on: "flange", bearingIn: 5, fastened: true, upLb: 4000, source: "Synthetic clip", heldBy: "Synthetic antiroll clip" }, loadOffWebIn: 0.9,
  loads: { edition: "2022", deadPsf: 2, selfWeight: "added", roofLivePsf: 12, windSuctionPsf: 18, notActing: { S: "Synthetic: no snow", W: "Synthetic: suction only" }, source: "Synthetic loads" },
  restraint: { panel: PANEL, throughFastened: { panelDepthIn: 1.25, panelThicknessIn: 0.0236, panelFyKsi: 80, ribSpacingIn: 12, insulationIn: 0, fastener: "no_12_screw_or_larger", washerIn: 0.5, standoff: false, spacingIn: 12, centered: true, source: "Synthetic roof" }, inflection: { source: "Synthetic design basis" }, bridging: { perSpan: 2, kind: "bridging", eachFlangeLb: 500, basis: "calculated", source: "Synthetic bridging", anchorage: "Synthetic eave strut", holes: "none" } },
  panelScrews: { elsewhere: "Synthetic panel maker" }, service: [{ name: "roof live", factors: { Lr: 1 }, spanOver: 150, source: "Synthetic limit" }],
} as const satisfies Design;

/** Simple spans 3 ft apart: no lap, so every check can be worked out. */
export const SIMPLE = { joints: "meet", spacingMm: 3 * FT } as const;

const SLOPE = 1 / 12;
export const PLUMB = 8 * Math.sqrt(1 + SLOPE ** 2);
const BASE = 150;
export interface RoofOf { readonly layout?: Partial<SteelPurlinsSpec["layout"]>; readonly design?: Design | null; readonly outline?: readonly (readonly [number, number])[]; readonly holes?: readonly (readonly (readonly [number, number])[])[]; readonly frames?: readonly number[]; readonly dropIn?: number; readonly skip?: boolean; readonly bare?: boolean; readonly more?: (ctx: ScriptContext) => void }
export const FRAMES = [0, 25, 50, 75] as const;
/** One frame: a beam up the slope at x, its top where an 8 in purlin's underside is. */
export const frame = (ctx: ScriptContext, id: string, x: number, dropIn = 0): void => {
  const top = (y: number) => inch(BASE + SLOPE * y * 12 - PLUMB - dropIn);
  building.beam(ctx, { id, level: "L1", from: { x: ft(x), y: ft(0) }, to: { x: ft(x), y: ft(30) }, section: "W12X26", startOffset: top(0), endOffset: top(30) });
};
/** A 76 ft x 30 ft shed roof at 1/12 on four frames 25 ft apart. */
export async function purlinRoof(o: RoofOf = {}): Promise<ModelState> {
  return withCodes(await edit(empty(), (ctx) => {
    building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
    (o.frames ?? FRAMES).forEach((x, k) => frame(ctx, `F${k + 1}`, x, o.dropIn));
    if (!o.bare) building.roof(ctx, { id: "RF", level: "L1", points: (o.outline ?? [[-0.5, 0], [75.5, 0], [75.5, 30], [-0.5, 30]]).map(([x, y]) => ({ x: ft(x), y: ft(y) })), form: "shed", slopeRise: SLOPE, slopeDirectionDeg: 90, thickness: inch(1.5), baseOffset: inch(BASE), ...(o.holes ? { holes: o.holes.map((h) => h.map(([x, y]) => ({ x: ft(x), y: ft(y) }))) } : {}) });
    o.more?.(ctx);
    if (!o.skip && !o.bare) structural.steelPurlins(ctx, { on: "RF", id: "ZP", layout: { supports: (o.frames ?? FRAMES).map((_, k) => `F${k + 1}`), sections: [ZEE], spacingMm: 5 * FT, lowEdgeMm: 6 * IN, highEdgeMm: 6 * IN, joints: LAP, ...o.layout }, ...(o.design === null ? {} : { design: o.design ?? DESIGN }) });
  }));
}
/** A 60 ft wall, 16 ft tall, on four columns 20 ft apart that stand an 8 in girt inside it. */
export async function girtWall(o: { readonly layout?: Partial<SteelPurlinsSpec["layout"]>; readonly design?: Design | null; readonly openings?: (ctx: ScriptContext) => void; readonly offIn?: number } = {}): Promise<ModelState> {
  return withCodes(await edit(empty(), (ctx) => {
    building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
    building.wall(ctx, { id: "GW", level: "L1", from: { x: ft(0), y: ft(0) }, to: { x: ft(60), y: ft(0) }, thickness: inch(2), height: ft(16) });
    [0, 20, 40, 60].forEach((x, k) => building.column(ctx, { id: `C${k + 1}`, level: "L1", at: { x: ft(x), y: inch(1 + 8 + 5 + (o.offIn ?? 0)) }, width: inch(8), depth: inch(10), height: ft(18) }));
    o.openings?.(ctx);
    structural.steelPurlins(ctx, { on: "GW-1", id: "ZG", layout: { supports: ["C1", "C2", "C3", "C4"], sections: [ZEE], spacingMm: 6 * FT, lowEdgeMm: 3.5 * FT, highEdgeMm: 1 * FT, joints: LAP, ...o.layout }, ...(o.design === null ? {} : { design: o.design ?? GIRT_DESIGN }) });
  }));
}
export const GIRT_DESIGN = {
  ...DESIGN, loads: { edition: "2022", deadPsf: 2, selfWeight: "added", windPressurePsf: 22, windSuctionPsf: 24, notActing: {}, source: "Synthetic loads" }, service: [{ name: "wind", factors: { W: 0.42 }, spanOver: 90, source: "Synthetic limit" }],
} as const satisfies Design;

export const read = (m: ModelState, id = "ZP"): CfsPurlinsRead => { const el = m.elements[id]; const r = el && cfsPurlinsOf(m.elements, el); if (!r) throw new Error(`${id} is not a purlin set`); return r; };
export const codes = (r: CfsPurlinsRead) => r.findings.map((f) => f.code);
