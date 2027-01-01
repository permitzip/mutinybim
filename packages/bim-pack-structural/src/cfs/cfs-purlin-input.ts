// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { ASCE7_EDITIONS } from "../wood-member/load-combinations";
import { cfsBoltSchema } from "./cfs-bolts";
import { cfsZeeSchema, zeeWebFlat, type CfsZee } from "./cfs-zee";
import type { CfsMaterial } from "./cfs-strength";

/**
 * What an engineer states about one line of Z purlins or girts. The flange the
 * roof or wall panel is on is the outer one, a purlin's top. The other is the
 * inner one, on the frames.
 *
 * Nothing here is assumed from a drawing. A panel, a brace or a lap that isn't
 * backed by what the schema asks for leaves the checks that need it open.
 */

/** One continuous piece has one profile, even on a drawing without loads. */
export function throughSectionProblem(joint: "through" | "meet" | object, sections: readonly number[], at: number): string | null {
  return joint === "through" && sections[at] !== sections[at + 1]
    ? "One piece can't run through where the section changes. Lap the two or let them meet."
    : null;
}

const plus = z.number().finite().positive();
const zero = z.number().finite().nonnegative();
const words = z.string().trim().min(3).max(300);
const psf = zero.max(500);

/** How a Z laps another over a support: from the support's center to the bolts at each end. */
export const cfsLapSchema = z.strictObject({
  leftFt: plus.max(15), rightFt: plus.max(15),
  bolt: cfsBoltSchema,
  /** Web bolts at each end of the lap. */
  boltsEachEnd: z.number().int().min(1).max(12),
  /** Bolts through the flanges and into the support. Two are the least the tests behind these rules had. */
  flangeBolts: z.number().int().min(0).max(12),
  /** The webs touch: one Z turned end for end sits inside the other. */
  nested: z.boolean(),
  source: words,
});
export type CfsLap = z.output<typeof cfsLapSchema>;

export const CFS_PURLIN_CASES = ["D", "Lr", "S", "W", "Wu"] as const;
export type CfsPurlinCase = (typeof CFS_PURLIN_CASES)[number];
const loadCase = z.enum(CFS_PURLIN_CASES);

export const cfsPurlinLoadsSchema = z.strictObject({
  edition: z.enum(ASCE7_EDITIONS),
  /** Weight on the roof's or wall's own surface, without the member's. A girt's is what the cladding hangs on it. */
  deadPsf: psf,
  /** The member's own weight: added here, or already in deadPsf. */
  selfWeight: z.enum(["added", "in_dead"]),
  /** On the ground's plan, as ASCE 7 gives them. */
  roofLivePsf: psf.optional(), snowPsf: psf.optional(),
  /** Square to the surface, each as a positive number: pressing on it, and pulling off it. */
  windPressurePsf: psf.optional(), windSuctionPsf: psf.optional(),
  /** More on part of the line, as a drift gives. */
  strips: z.array(z.strictObject({ case: loadCase, fromFt: zero, toFt: plus, psf })).max(12).default([]),
  /** At one place through a connection to the web, square to the surface: toward the frames is positive. */
  points: z.array(z.strictObject({ case: loadCase, atFt: zero, loadLb: z.number().finite(), what: words })).max(20).default([]),
  /** A case that doesn't act on this line, and why. Any other case left out is reported as missing. */
  notActing: z.partialRecord(z.enum(["Lr", "S", "W", "Wu"]), words).default({}),
  source: words,
});

const EVIDENCE = ["published", "tested", "calculated"] as const;
const basis = { basis: z.enum(EVIDENCE), source: words };

/** The panel on the outer flange, where something shows that it holds the flange. */
export const cfsPanelSchema = z.strictObject({
  ...basis,
  /** Strength of the panel and its anchorage against the sideways force the line puts in it, by the design method, lb per ft of line. */
  sidewaysPlf: plus,
  /** What takes that force out of the panel, and where its strength and stiffness are worked out (S100 I6.4.1). */
  anchorage: words,
  /** The panel's fastening also keeps the section from twisting. */
  holdsTwist: z.boolean(),
  /** What the evidence is for: deck, fastening, span, anything it depends on. */
  conditions: z.array(words).max(12).default([]),
});

/** A panel screwed through to the flange, as S100 I6.2.1 asks. */
export const cfsThroughFastenedSchema = z.strictObject({
  panelDepthIn: plus, panelThicknessIn: plus, panelFyKsi: plus, ribSpacingIn: plus,
  /** Blanket insulation between panel and purlin, before it is pressed. */
  insulationIn: zero,
  fastener: z.enum(["no_12_screw_or_larger", "3_16_rivet_or_larger", "smaller"]),
  washerIn: zero, standoff: z.boolean(), spacingIn: plus,
  /** Through the middle of the flange, near enough. */
  centered: z.boolean(),
  source: words,
});

/** A reduction found by testing the roof system itself (S100 I6.2.2, AISI S908). It holds for what was tested. */
export const cfsTestedFactorSchema = z.strictObject({
  gravity: plus.max(1).optional(), uplift: plus.max(1).optional(),
  report: words,
  depthIn: z.tuple([plus, plus]), thicknessIn: z.tuple([plus, plus]), mostSpanFt: plus,
  conditions: z.array(words).min(1).max(12),
});

export const cfsBridgingSchema = z.strictObject({
  /** In every span, the lines of braces that hold both flanges, evenly spaced. */
  perSpan: z.number().int().min(1).max(6),
  kind: z.enum(["sag_rod", "sag_angle", "bridging"]),
  /** Strength of each brace at each flange, by the design method. */
  eachFlangeLb: plus,
  ...basis,
  /** What takes the braces' force out of the line. */
  anchorage: words,
  /** none: clamped, welded or clipped on. Left out, or bolted, the holes stay an open check. */
  holes: z.enum(["none", "bolted"]).optional(),
  /** Weight of the braces of one line, lb per ft of brace, for the steel's total. */
  plf: zero.default(0),
});

export const cfsRestraintSchema = z.strictObject({
  panel: cfsPanelSchema.optional(),
  throughFastened: cfsThroughFastenedSchema.optional(),
  tested: cfsTestedFactorSchema.optional(),
  bridging: cfsBridgingSchema.optional(),
  /** Where the moment changes sign counted as a brace, and the lap counted as braced: a customary method that S100 doesn't give. Only with its source. */
  inflection: z.strictObject({ source: words }).optional(),
  /** What holds the free end of an overhang against moving sideways and twisting. */
  freeEnds: words.optional(),
  /** What keeps the section from twisting between braces where the load isn't through the web. */
  twist: words.optional(),
}).default({});

export const cfsPurlinSupportSchema = z.strictObject({
  /** flange: the inner flange sits on the support. web: a clip or plate takes the web, and the flange bears on nothing. */
  on: z.enum(["flange", "web"]),
  bearingIn: plus.max(40).optional(),
  /** The flange is bolted or welded to the support. */
  fastened: z.boolean().default(false),
  /** none: welded or clamped. Left out, or bolted, the holes stay an open check wherever the section bends over the support. */
  holes: z.enum(["none", "bolted"]).optional(),
  /** Strength of the connection each way, by the design method, with its own limits compared by the engineer. down is only for a web connection. */
  downLb: plus.optional(), upLb: plus.optional(),
  source: words.optional(),
  /** What keeps both flanges from moving sideways and the section from rolling here. */
  heldBy: words.optional(),
});
export type CfsPurlinSupport = z.output<typeof cfsPurlinSupportSchema>;

export const cfsPurlinSchema = z.strictObject({
  role: z.enum(["purlin", "girt"]),
  /** Fy, Fu and where they are given. */
  fyKsi: plus.max(100), fuKsi: plus.max(120), materialSource: words,
  method: z.enum(["ASD", "LRFD"]),
  sections: z.array(cfsZeeSchema).min(1).max(6),
  /** Between supports, one end to the other, with a length past the first or last named as an overhang. */
  spansFt: z.array(plus.max(60)).min(1).max(30),
  /** Which section each span has, counted from 0. One for all where left out: the first. */
  spanSections: z.array(z.number().int().min(0).max(5)).max(30).optional(),
  leftOverhangFt: plus.max(15).optional(), rightOverhangFt: plus.max(15).optional(),
  /** At each support between the ends: one piece runs through, two pieces only meet, or they lap. One for all, or one for each. */
  joints: z.union([z.enum(["through", "meet"]), cfsLapSchema, z.array(z.union([z.enum(["through", "meet"]), cfsLapSchema])).max(29)]).default("meet"),
  supports: z.union([cfsPurlinSupportSchema, z.array(cfsPurlinSupportSchema).max(31)]),
  /** Along the surface, center to center: the width this line carries. */
  spacingFt: plus.max(20),
  /** A purlin's roof: rise in 12. */
  slopeIn12: zero.max(12).default(0),
  /** Which way a purlin's outer flange points. A girt's points up or down its wall the same way. */
  outerFlange: z.enum(["upslope", "downslope"]).default("upslope"),
  /** From the web's middle to where the panel's load comes onto the flange. */
  loadOffWebIn: zero.max(6),
  loads: cfsPurlinLoadsSchema,
  restraint: cfsRestraintSchema,
  /** The screws that hold the panel against suction. */
  panelScrews: z.union([z.strictObject({ elsewhere: words }), z.strictObject({ diameterIn: plus, headIn: plus, nominalTensionLb: plus, spacingIn: plus, panelThicknessIn: plus, panelFuKsi: plus, source: words })]).optional(),
  /** Service loads, each a sum of cases with their factors, and the limit for it. */
  service: z.array(z.strictObject({ name: words, factors: z.partialRecord(loadCase, z.number().finite().min(-2).max(2)), spanOver: z.number().finite().min(60).max(1200), source: words })).max(6).default([]),
});
export type CfsPurlinInput = z.input<typeof cfsPurlinSchema>;
export type CfsPurlinParsed = z.output<typeof cfsPurlinSchema>;

const NEAR = 1e-9;
/** What makes a lap one the tests and rules used here stand for, or each thing that doesn't. */
export function lapLimits(lap: CfsLap, left: CfsZee, right: CfsZee, m: CfsMaterial): readonly string[] {
  const deep = Math.max(left.depthIn, right.depthIn);
  const [thin, thick] = [Math.min(left.thicknessIn, right.thicknessIn), Math.max(left.thicknessIn, right.thicknessIn)];
  const out: string[] = [];
  const need = (ok: boolean, text: string) => { if (!ok) out.push(text); };
  need(lap.nested, "The webs aren't in contact, one section nested in the other.");
  need(Math.abs(left.depthIn - right.depthIn) < NEAR, "The two sections aren't the same depth.");
  need(Math.min(lap.leftFt, lap.rightFt) * 12 >= 1.5 * deep - NEAR, `The lap is under 1.5 depths (${(1.5 * deep).toFixed(1)} in) on a side of the support.`);
  need(thick / thin <= 1.3 + NEAR, `One section is ${(thick / thin).toFixed(2)} times as thick as the other, over 1.3.`);
  need(lap.boltsEachEnd >= 2, "There are fewer than two web bolts at each end of the lap.");
  need(lap.flangeBolts >= 2, "There are fewer than two bolts through the flanges to the support.");
  need(m.fyKsi <= 70, `Fy of ${m.fyKsi} ksi is over 70 ksi.`);
  for (const s of [left, right]) {
    need(zeeWebFlat(s) / s.thicknessIn <= 150, `${s.name}'s h/t is over 150.`);
    need(s.radiusIn / s.thicknessIn <= 5.5, `${s.name}'s bend is over 5.5 thicknesses.`);
  }
  return [...new Set(out)];
}

/** S100 I6.2.1, a panel screwed through to one flange and the other flange free: the factor on the local strength under suction, or what is outside the rule. */
export function throughFastenedFactor(
  t: z.output<typeof cfsThroughFastenedSchema>, s: CfsZee, m: CfsMaterial,
  at: { readonly spanFt: number; readonly continuous: boolean; readonly lapsDepths: number | null; readonly unevenSpans: boolean; readonly supportsHeld: boolean },
): { readonly r: number; readonly note: string } | { readonly outside: readonly string[] } {
  const out: string[] = [];
  const need = (ok: boolean, text: string) => { if (!ok) out.push(text); };
  const b = Math.min(s.topFlangeIn, s.bottomFlangeIn);
  const flat = b - (s.radiusIn + s.thicknessIn) * (1 + Math.tan((s.lipAngleDeg * Math.PI) / 360));
  need(s.depthIn <= 12, "the member is over 12 in deep");
  need(s.depthIn / s.thicknessIn >= 60 && s.depthIn / s.thicknessIn <= 170, "d/t is outside 60 to 170");
  need(s.depthIn / b >= 2.8 && s.depthIn / b <= 5.5, "depth over flange width is outside 2.8 to 5.5");
  need(b >= 2.125, "the flange is under 2.125 in wide");
  need(flat / s.thicknessIn >= 16 && flat / s.thicknessIn <= 43, "the flange's flat is outside 16 to 43 thicknesses");
  need(at.spanFt <= 33, "the span is over 33 ft");
  need(at.supportsHeld, "nothing is stated to hold both flanges sideways at the supports");
  need(t.panelFyKsi >= 50, "the panel's Fy is under 50 ksi");
  need(t.panelThicknessIn >= 0.018, "the panel is under 0.018 in thick");
  need(t.panelDepthIn >= 1.125, "the panel's ribs are under 1-1/8 in");
  need(t.ribSpacingIn <= 12, "the panel's ribs are over 12 in apart");
  need(t.insulationIn <= 6, "the insulation is over 6 in");
  need(t.fastener !== "smaller", "the fasteners are smaller than No. 12 screws or 3/16 in rivets");
  need(t.washerIn >= 0.5, "the washers or heads are under 1/2 in");
  need(!t.standoff, "the screws are standoff screws");
  need(t.spacingIn <= 12, "the fasteners are over 12 in apart");
  need(t.centered, "the fasteners aren't near the middle of the flange");
  need(m.fuKsi / m.fyKsi >= 1.08, "Fu/Fy is under 1.08");
  const joined = at.continuous && !at.unevenSpans;
  if (joined) need(at.lapsDepths === null || at.lapsDepths >= 1.5, "a lap is under 1.5 depths");
  if (out.length) return { outside: out };
  if (joined) return { r: 0.7, note: "continuous Z, R 0.70" };
  const simple = s.depthIn <= 6.5 ? 0.7 : s.depthIn <= 8.5 ? 0.65 : 0.5;
  const pressed = at.continuous ? 1 : 1 - 0.01 * t.insulationIn;
  return { r: simple * pressed, note: `${at.continuous ? "next to a span over 20% different, taken as a simple span" : "simple span"}, R ${simple.toFixed(2)}${pressed < 1 ? ` times ${pressed.toFixed(2)} for the insulation` : ""}` };
}
