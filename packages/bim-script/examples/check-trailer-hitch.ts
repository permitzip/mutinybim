// SPDX-License-Identifier: Apache-2.0
/** The declared paths on G-477: how far a trailer folds at its hitch, and a wagon at both its joints. The angles only, not what the trailer sweeps. */
import { checks, defineScript, type TrailerHitchInput } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Check how far a trailer folds at its hitch." },
  reads: {},
  parameters: {},
  async run(ctx) {
    const forward: TrailerHitchInput = {
      trailerAxleDistanceM: 8, initialAngleRad: [0.1, 0.1], limitRad: 0.3,
      segments: [{ signedLengthM: 10, curvaturePerM: 0 }],
    };
    // 2.8 m around a 4 m radius is 40 degrees of turn.
    const turn: TrailerHitchInput = { trailerAxleDistanceM: 4.5, initialAngleRad: [0, 0], limitRad: 0.6, segments: [{ signedLengthM: 2.8, curvaturePerM: 0.25 }] };
    const wagon: TrailerHitchInput = {
      trailerAxleDistanceM: 2, hitchSetBackM: 1, initialAngleRad: [0.05, 0.05], limitRad: 0.6,
      secondJoint: { axleDistanceM: 3, initialAngleRad: [-0.05, -0.05], limitRad: 0.6 },
      segments: [{ signedLengthM: -4.5, curvaturePerM: 0 }],
    };
    const cases: readonly (readonly [string, TrailerHitchInput])[] = [
      ["Pull forward", forward],
      ["Back up, then pull forward", { ...forward, segments: [{ signedLengthM: -12, curvaturePerM: 0 }, { signedLengthM: 12, curvaturePerM: 0 }] }],
      ["Start at the limit", { ...forward, initialAngleRad: [0.3, 0.3] }],
      ["Tight turn, hitch over the axle", turn],
      ["Tight turn, hitch 2.2 m behind it", { ...turn, hitchSetBackM: 2.2 }],
      ["Back up a wagon", wagon],
    ];
    for (const [name, input] of cases) {
      const { witness } = await checks.trailerHitch(input);
      const { check } = await checks.trailerHitch(input, { witness });
      ctx.report(name, check.status === "accepted" ? check.verdict : check.reason);
      if (check.status === "accepted" && check.secondJoint) ctx.report(`${name}, second joint`, check.secondJoint.verdict);
    }
  },
});
