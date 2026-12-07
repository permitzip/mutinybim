import type { FittingFamily, FittingFamilyRow } from "@permitzip/bim-kernel";
import { CONDUIT_BEND_METHODS, CONDUIT_MAX_BENDS_DEG, conduitBendRadiusMm, conduitSizeIssue, type ConduitBendMethod } from "./products";

/**
 * Conduit fittings the Electrical add-on routes with: a bend made to any
 * angle up to 90° at the minimum radius for the conduit's trade size and
 * how it is bent (NEC Chapter 9 Table 2, `products.ts`), and a cap for an
 * open end. Conduit doesn't branch: no tee is offered, so a branch refuses
 * and the person ends the run at a box. A run may bend at most 360° in all
 * between pull points.
 */

const BEND_ID = "conduit.bend";
const CAP_ID = "conduit.cap";

const BEND: FittingFamily = {
  id: BEND_ID,
  name: "Conduit bend",
  smacnaType: "",
  domain: "conduit",
  fittingTypes: ["elbow"],
  shapes: ["conduit"],
  angles: "any",
  maxTurnDeg: 90,
  params: [
    { key: "method", label: "Bent with", kind: "choice", options: [...CONDUIT_BEND_METHODS], default: "other" },
    // Radius over trade size; set per size from the bend radius table when placed.
    { key: "r_over_w", label: "Radius / trade size", kind: "number", unit: "ratio", default: 8, min: 1, max: 40 },
  ],
  geometry: "radius_elbow",
  loss: "not_calculated",
  description: "A field bend or factory elbow at the minimum radius for its trade size (NEC Chapter 9 Table 2): one-shot and full shoe benders, or any other bend. Turns any angle up to 90°.",
};

const CAP: FittingFamily = {
  id: CAP_ID,
  name: "Conduit cap",
  smacnaType: "",
  domain: "conduit",
  fittingTypes: ["cap"],
  shapes: ["conduit"],
  params: [],
  geometry: "flat_cap",
  loss: "not_calculated",
  description: "A cap or plug closing a conduit's open end (a stub-up or a spare way in a duct bank).",
};

function methodOf(given: Readonly<Record<string, number | string>> | undefined): ConduitBendMethod {
  return given?.["method"] === "one_shot" ? "one_shot" : "other";
}

export const CONDUIT_FITTINGS: readonly FittingFamilyRow[] = [
  {
    family: BEND,
    defaults: [{ scope: "conduit", slot: "elbow_round", choice: { family: BEND_ID } }],
    mismatch: (_family, fitting) => {
      for (const size of fitting.sizes) {
        const why = conduitSizeIssue(size);
        if (why) return why;
      }
      return null;
    },
    sizedParams: (_family, sizes, given): Readonly<Record<string, number | string>> => {
      const size = sizes[0];
      if (size?.shape !== "conduit") return {};
      const radius = conduitBendRadiusMm(size.tradeSizeMm, methodOf(given));
      return radius === null ? {} : { r_over_w: Math.round((radius / size.tradeSizeMm) * 1000) / 1000 };
    },
    sizeIssue: conduitSizeIssue,
    runTurnLimit: {
      maxDeg: CONDUIT_MAX_BENDS_DEG,
      reason: "conduit may bend at most 360° between pull points (NEC 358.26, 344.26, 342.26, 352.26, 348.26). End the run at a pull box and route on from it",
    },
  },
  {
    family: CAP,
    defaults: [{ scope: "conduit", slot: "cap", choice: { family: CAP_ID } }],
    mismatch: (_family, fitting) => {
      for (const size of fitting.sizes) {
        const why = conduitSizeIssue(size);
        if (why) return why;
      }
      return null;
    },
  },
];
