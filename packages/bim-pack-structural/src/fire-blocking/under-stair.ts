// SPDX-License-Identifier: Apache-2.0
import { fineLengthText, pointInPolygon, type UnitSystem, type Vec2 } from "@permitzip/bim-kernel";
import { z } from "zod";
import { headroomUnder, undersideArea, type StairShape } from "./stair-shape";

/**
 * The space under a stair, by IRC 2021 R302.7: where it is enclosed and a door
 * or access panel opens into it, its walls, the stair's underside and any
 * soffits are covered on the enclosed side with 1/2 in. gypsum board. That is
 * a lining rule. It is not fireblocking (R302.11 item 3 still asks for the
 * blocks between the stringers), and a lining is not a fire-resistance rating.
 *
 * The walls round the space, their enclosed side and the doors into it are
 * read from the model. What lines each surface is stated.
 */
const FT = 304.8;
const source = z.string().trim().min(3).max(160);
const ident = z.string().trim().min(1).max(200);
export const UNDER_STAIR_SURFACES = ["walls", "underside", "soffits"] as const;
export type UnderStairSurface = (typeof UNDER_STAIR_SURFACES)[number];
const lining = z.strictObject({
  covers: z.array(z.enum(UNDER_STAIR_SURFACES)).min(1).max(3),
  material: z.enum(["gypsum_board", "other"]), text: z.string().trim().min(3).max(120).optional(), thicknessIn: z.number().positive().max(4),
  /** The face it is on: toward the space under the stair, or the other one. */
  side: z.enum(["enclosed", "outer"]),
  /** How the board goes up, as the drawings say it. R302.7 doesn't ask for these, so one left out is said to be missing, not failed. */
  fasteners: z.string().trim().min(3).max(120).optional(), joints: z.string().trim().min(3).max(120).optional(), finish: z.string().trim().min(3).max(120).optional(),
  source,
});
export const underStair = z.strictObject({
  kind: z.literal("under_stair"), stair: ident,
  /** open: nothing closes the space in. sealed: enclosed, with no door or panel into it. accessed: enclosed, with one. */
  space: z.enum(["open", "sealed", "accessed"]),
  /** The enclosed part in plan, where a wall divides the space or it stops short of the stair's ends. All of it when left out. */
  outline: z.array(z.tuple([z.number().finite(), z.number().finite()])).min(3).max(24).optional(),
  /** Dropped or framed soffits inside the space, besides the stair's own underside. */
  soffits: z.boolean().optional(),
  linings: z.array(lining).max(6).optional(),
  /** A local amendment that asks for another thickness of gypsum board. */
  amended: z.strictObject({ text: z.string().trim().min(3).max(160), thicknessIn: z.number().positive().max(2), source }).optional(),
  source,
});
export type StatedUnderStair = z.infer<typeof underStair>;
const MODEL_CODE_IN = 0.5;

export interface FaceWall { readonly id: string; readonly start: Vec2; readonly end: Vec2; readonly thicknessMm: number; readonly heightMm: number; readonly openings: readonly { readonly id: string; readonly centerMm: number; readonly widthMm: number; readonly sillMm: number; readonly heightMm: number }[] }
export interface UnderStairFace {
  readonly wall: string;
  /** Which way the covered face looks, in plan: toward the space under the stair. */
  readonly faces: "north" | "south" | "east" | "west";
  /** The part of the wall beside the space, on its enclosed face. */
  readonly a: Vec2;
  readonly b: Vec2;
  /** The highest the space is along it. */
  readonly heightMm: number;
  /** Less the openings in it. */
  readonly areaMm2: number;
  /** Doors and panels through it into the space. */
  readonly access: readonly string[];
}
/** An opening that starts higher than this over the floor is a window, not a way in. */
const ACCESS_SILL_MM = 2 * FT;
/** How far off a wall's face a stair may be drawn and the wall still close the space in: 6 in., for its finish and a gap. */
const LOOK_MM = 152.4;
/** Less headroom than this is the wedge at the foot of the stair, not a wall to line. */
const LEAST_MM = 50;

/** Each wall face that looks into the space under a stair, how much of it does, and what opens through it. */
export function underStairFaces(shape: StairShape, walls: readonly FaceWall[], size: string | null, within?: readonly Vec2[]): UnderStairFace[] {
  const head = (p: Vec2): number => (within && !pointInPolygon(p, within, 5) ? 0 : headroomUnder(shape, p, size) ?? 0);
  return walls.flatMap((w): UnderStairFace[] => {
    const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
    if (len < 1) return [];
    const d = { x: (w.end.x - w.start.x) / len, y: (w.end.y - w.start.y) / len };
    return ([1, -1] as const).flatMap((side): UnderStairFace[] => {
      const n = { x: -d.y * side, y: d.x * side };
      const at = (s: number, off: number): Vec2 => ({ x: w.start.x + d.x * s + n.x * off, y: w.start.y + d.y * s + n.y * off });
      // A stair is often drawn a little off its wall: look in as far as that.
      const high = (s: number): number => Math.min(w.heightMm, Math.max(...[10, 60, LOOK_MM].map((off) => head(at(s, w.thicknessMm / 2 + off)))));
      const steps = Math.max(8, Math.ceil(len / 25));
      const ds = len / steps;
      let [first, last, area, tall] = [Infinity, -Infinity, 0, 0];
      for (let i = 0; i < steps; i++) {
        const s = (i + 0.5) * ds;
        const h = high(s);
        if (h < LEAST_MM) continue;
        tall = Math.max(tall, h);
        first = Math.min(first, s - ds / 2);
        last = Math.max(last, s + ds / 2);
        const open = w.openings.reduce((t, o) => (Math.abs(s - o.centerMm) < o.widthMm / 2 ? t + Math.max(0, Math.min(h, o.sillMm + o.heightMm) - Math.max(0, o.sillMm)) : t), 0);
        area += Math.max(0, h - open) * ds;
      }
      if (last - first < 150) return [];
      const access = w.openings.filter((o) => o.sillMm < ACCESS_SILL_MM && high(o.centerMm) >= LEAST_MM).map((o) => o.id);
      return [{ wall: w.id, faces: Math.abs(n.x) > Math.abs(n.y) ? (n.x > 0 ? "east" : "west") : n.y > 0 ? "north" : "south", a: at(first, w.thicknessMm / 2), b: at(last, w.thicknessMm / 2), heightMm: tall, areaMm2: area, access }];
    });
  });
}

export interface UnderStairCover { readonly surface: UnderStairSurface; readonly areaMm2: number | null; readonly by: string | null; readonly problem: string | null; /** Fasteners, joints and finish as stated, and which aren't. */ readonly detail: string }
export interface UnderStairRead {
  readonly stair: string;
  readonly applies: boolean;
  readonly faces: readonly UnderStairFace[];
  readonly requiredIn: number;
  readonly covers: readonly UnderStairCover[];
  readonly footprints: readonly (readonly Vec2[])[];
  readonly z: number;
}
/** A board's thickness as it is sold: in a sheet's units, or both when the reading doesn't know them. */
function thick(v: number, units?: UnitSystem): string {
  const metric = fineLengthText(v * 25.4, "metric"), sold = ({ 0.375: "3/8\"", 0.5: "1/2\"", 0.625: "5/8\"" })[v] ?? fineLengthText(v * 25.4);
  return units === "metric" ? metric : units ? sold : `${sold} (${metric})`;
}

/** What is stated of how a surface's board goes up, and what isn't. */
export function liningDetail(said: StatedUnderStair, surface: UnderStairSurface): string {
  const l = (said.linings ?? []).find((x) => x.covers.includes(surface));
  const parts = [["fasteners", l?.fasteners], ["joints", l?.joints], ["finish", l?.finish]] as const;
  const missing = parts.filter(([, v]) => !v).map(([k]) => k);
  return [...parts.flatMap(([k, v]) => (v ? [`${k}: ${v}`] : [])), ...(missing.length ? [`not stated: ${missing.join(", ")}`] : [])].join("; ");
}

/** What R302.7 asks of an enclosed, accessed space, surface by surface, against what is stated to line it. */
export function underStairCovers(said: StatedUnderStair, shape: StairShape, faces: readonly UnderStairFace[], size: string | null, within?: readonly Vec2[]): { readonly requiredIn: number; readonly covers: UnderStairCover[] } {
  const requiredIn = said.amended?.thicknessIn ?? MODEL_CODE_IN;
  const surfaces = UNDER_STAIR_SURFACES.filter((s) => s !== "soffits" || said.soffits === true);
  return {
    requiredIn,
    covers: surfaces.map((surface) => {
      const detail = liningDetail(said, surface);
      const areaMm2 = surface === "walls" ? faces.reduce((t, f) => t + f.areaMm2, 0) : surface === "underside" ? undersideArea(shape, size, within) : null;
      const on = (said.linings ?? []).filter((l) => l.covers.includes(surface));
      const good = on.find((l) => l.side === "enclosed" && l.material === "gypsum_board" && l.thicknessIn >= requiredIn - 1e-6);
      if (good) return { surface, areaMm2, by: `${thick(good.thicknessIn)} gypsum board on the enclosed side (${good.source})`, problem: null, detail };
      const l = on[0];
      const problem = !l ? "nothing is stated to cover it" : l.side !== "enclosed" ? "its lining is on the outer side, not the enclosed one" : l.material !== "gypsum_board" ? `it is lined with ${l.text ?? "another material"}, not gypsum board` : `its gypsum board is ${thick(l.thicknessIn)} thick, under the ${thick(requiredIn)} asked for`;
      return { surface, areaMm2, by: null, problem, detail };
    }),
  };
}
export const boardText = (requiredIn: number, units?: UnitSystem): string => `${thick(requiredIn, units)} gypsum board`;
