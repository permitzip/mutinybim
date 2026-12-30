// SPDX-License-Identifier: Apache-2.0
import { defineCalc } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { RESIDENTIAL_PACK_ID } from "../ids";
import { round2, round4 } from "../shared";

export const DECK_FOOTING_CALC_ID = "residential.deck_footing_sizing" as const;

const DECK_FOOTING_NOTICE =
  "Default statics screening inputs; verify soil capacity, frost depth, and local amendments for permit work.";

/**
 * Pure statics screening calculation for cylindrical and square deck/porch pier
 * footings from tributary area, gravity loads, **stated** allowable soil
 * bearing pressure, and pier depth. No code or manufacturer footing tables are
 * embedded.
 */
export const deckFootingSizingInput = z.strictObject({
  tributary_area_ft2: z.number().positive(),
  dead_load_psf: z.number().nonnegative().default(10),
  live_load_psf: z.number().positive().default(40),
  snow_load_psf: z.number().nonnegative().optional(),
  soil_bearing_psf: z.number().positive(),
  frost_depth_in: z.number().positive(),
  pier_above_grade_in: z.number().nonnegative().default(0),
  concrete_waste_pct: z.number().min(0).max(50).default(0),
  bag_yield_ft3: z.number().positive().default(0.6),
});

export type DeckFootingSizingInput = z.output<typeof deckFootingSizingInput>;

export const DECK_FOOTING_SIZING_EXAMPLE: z.input<typeof deckFootingSizingInput> = {
  tributary_area_ft2: 48,
  dead_load_psf: 10,
  live_load_psf: 40,
  soil_bearing_psf: 1500,
  frost_depth_in: 36,
  pier_above_grade_in: 6,
  concrete_waste_pct: 5,
};

export interface DeckFootingSizingDetail {
  readonly governingLiveOrSnowPsf: number;
  readonly totalLoadPsf: number;
  readonly axialPostLoadLbf: number;
  readonly requiredAreaFt2: number;
  readonly exactCircularDiameterIn: number;
  readonly minCircularDiameterIn: number;
  readonly providedCircularAreaFt2: number;
  readonly minSquareSideIn: number;
  readonly bearingUtilization: number;
  readonly pierHeightIn: number;
  readonly concreteVolumeFt3: number;
  readonly concreteVolumeCy: number;
  readonly orderConcreteVolumeCy: number;
  readonly bags80Lb: number;
}

export const DECK_FOOTING_SIZING_CALC = defineCalc({
  id: DECK_FOOTING_CALC_ID,
  version: "1.0.0",
  domain: RESIDENTIAL_PACK_ID,
  title: "Deck & porch pier footing sizing (statics screening)",
  summary:
    "Computes axial post load, required circular and square footing bearing area, minimum whole-inch circular pier diameter, and concrete volume (ft³, yd³, and 80-lb bags) from stated allowable soil bearing pressure and depth. No code footing tables are embedded; verify local amendments for permit work.",
  codeFamily: null,
  needsModel: false,
  input: deckFootingSizingInput,
  example: DECK_FOOTING_SIZING_EXAMPLE,
  run(raw) {
    const input = deckFootingSizingInput.parse(raw);
    const governingLiveOrSnowPsf = Math.max(input.live_load_psf, input.snow_load_psf ?? 0);
    const totalLoadPsf = input.dead_load_psf + governingLiveOrSnowPsf;
    const axialPostLoadLbf = input.tributary_area_ft2 * totalLoadPsf;
    const requiredAreaFt2 = axialPostLoadLbf / input.soil_bearing_psf;
    const exactCircularDiameterIn = round2(Math.sqrt((4 * requiredAreaFt2 * 144) / Math.PI));
    const minCircularDiameterIn = Math.max(1, Math.ceil(Math.sqrt((4 * requiredAreaFt2 * 144) / Math.PI)));
    const providedCircularAreaFt2 = round4((Math.PI * (minCircularDiameterIn / 2) ** 2) / 144);
    const minSquareSideIn = Math.max(1, Math.ceil(Math.sqrt(requiredAreaFt2 * 144)));
    const bearingUtilization = round4(requiredAreaFt2 / providedCircularAreaFt2);

    const pierHeightIn = round2(input.frost_depth_in + input.pier_above_grade_in);
    const radiusFt = minCircularDiameterIn / 24;
    const heightFt = pierHeightIn / 12;
    const rawVolumeFt3 = Math.PI * radiusFt * radiusFt * heightFt;
    const concreteVolumeFt3 = round2(rawVolumeFt3);
    const concreteVolumeCy = round4(rawVolumeFt3 / 27);
    const orderFactor = 1 + input.concrete_waste_pct / 100;
    const orderConcreteVolumeCy = round4((rawVolumeFt3 * orderFactor) / 27);
    const bags80Lb = Math.max(1, Math.ceil((rawVolumeFt3 * orderFactor) / input.bag_yield_ft3 - 1e-9));

    const cite = {
      source: "method" as const,
      code: "Simple tributary bearing statics",
      edition: "screening",
      clause: "IRC R507.3 screening (no embedded tables)",
      detail: DECK_FOOTING_NOTICE,
      text: `Tributary load P = A_trib × (D + max(L, S)) divided by stated allowable soil bearing pressure — ${DECK_FOOTING_NOTICE}`,
    };

    const detail: DeckFootingSizingDetail = {
      governingLiveOrSnowPsf,
      totalLoadPsf,
      axialPostLoadLbf,
      requiredAreaFt2,
      exactCircularDiameterIn,
      minCircularDiameterIn,
      providedCircularAreaFt2,
      minSquareSideIn,
      bearingUtilization,
      pierHeightIn,
      concreteVolumeFt3,
      concreteVolumeCy,
      orderConcreteVolumeCy,
      bags80Lb,
    };

    return {
      values: [
        { key: "total_load", label: "Total gravity load", value: totalLoadPsf, unit: "psf" as const, cite: [cite] },
        { key: "axial_post_load", label: "Axial post load", value: axialPostLoadLbf, unit: "lbf" as const, cite: [cite] },
        { key: "required_area", label: "Required bearing area", value: requiredAreaFt2, unit: "ft2" as const, cite: [cite] },
        { key: "min_circular_diameter", label: "Minimum circular footing diameter", value: minCircularDiameterIn, unit: "in" as const, cite: [cite] },
        { key: "min_square_side", label: "Minimum square footing side", value: minSquareSideIn, unit: "in" as const, cite: [cite] },
        { key: "concrete_volume_ft3", label: "Cylindrical pier concrete volume", value: concreteVolumeFt3, unit: "ft3" as const, cite: [cite] },
        { key: "concrete_volume_cy", label: "Cylindrical pier concrete volume", value: concreteVolumeCy, unit: "yd3" as const, cite: [cite] },
        { key: "order_concrete_volume_cy", label: "Order concrete volume (with waste)", value: orderConcreteVolumeCy, unit: "yd3" as const, cite: [cite] },
        { key: "bags_80lb", label: "Estimated 80-lb concrete bags", value: bags80Lb, unit: "ea" as const, cite: [cite] },
      ],
      steps: [
        {
          label: "Axial post load",
          detail: `P = ${input.tributary_area_ft2} ft² × (${input.dead_load_psf} + ${governingLiveOrSnowPsf}) psf = ${axialPostLoadLbf} lbf.`,
          cite: [cite],
        },
        {
          label: "Required bearing area & minimum diameter",
          detail: `A_req = ${axialPostLoadLbf} lbf / ${input.soil_bearing_psf} psf = ${requiredAreaFt2} ft²; d_min = ${exactCircularDiameterIn} in. -> ${minCircularDiameterIn} in. circular (or ${minSquareSideIn} in. square).`,
          cite: [cite],
        },
        {
          label: "Concrete volume",
          detail: `V = π × (${minCircularDiameterIn} / 24 ft)² × (${pierHeightIn} / 12 ft) = ${concreteVolumeFt3} ft³ (${concreteVolumeCy} yd³, order ${orderConcreteVolumeCy} yd³ / ${bags80Lb} × 80-lb bags).`,
          cite: [cite],
        },
      ],
      issues: [
        {
          severity: "info" as const,
          message: `Pier self-weight is omitted from screening bearing area. ${DECK_FOOTING_NOTICE}`,
          cite: [cite],
        },
      ],
      detail,
    };
  },
});

export const DECK_CALCS = [DECK_FOOTING_SIZING_CALC] as const;
