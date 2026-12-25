/**
 * Design vehicle dimensions checked against published figures: the 2001 Green
 * Book as tabulated in TRB CTBSSP Synthesis 3 (Table 2) and NCHRP Report 505.
 */
import type { Vec2 } from "@permitzip/bim-kernel";
import { DESIGN_VEHICLES, solveVehicleSweptPath, type DesignVehicleSpec } from "../src";

const MM_PER_FT = 304.8;

/** Front bumper to rear bumper with the vehicle straight, in feet. */
function overallLengthFt(v: DesignVehicleSpec): number {
  if (!v.trailer) return v.frontOverhangFt + v.wheelbaseFt + v.rearOverhangFt;
  const { kingpinOffsetFt, wheelbaseFt, rearOverhangFt } = v.trailer;
  return v.frontOverhangFt + v.wheelbaseFt - kingpinOffsetFt + wheelbaseFt + rearOverhangFt;
}

/**
 * Drive the front axle around a 180 degree turn, the sweep the published
 * minimum-turn templates use, and return the closest any inner body side comes
 * to the turn centre, in feet.
 */
function insideRadiusFt(vehicle: DesignVehicleSpec, centerlineRadiusFt: number): number {
  const r = centerlineRadiusFt * MM_PER_FT;
  const arc = Array.from({ length: 361 }, (_, i): Vec2 => {
    const a = (Math.PI * i) / 360;
    return { x: r * Math.sin(a), y: r - r * Math.cos(a) };
  });
  // Straight run in, a left turn about (0, r), then a straight run out.
  const route = [{ x: -60 * MM_PER_FT, y: 0 }, ...arc, { x: -100 * MM_PER_FT, y: 2 * r }];
  let closest = Infinity;
  for (const pose of solveVehicleSweptPath(route, vehicle, { stepMm: 150 }).poses) {
    for (const corners of [pose.tractorCorners, pose.trailerCorners]) {
      if (!corners) continue;
      const [frontLeft, , , rearLeft] = corners;
      for (let i = 0; i <= 50; i++) {
        const x = rearLeft.x + ((frontLeft.x - rearLeft.x) * i) / 50;
        const y = rearLeft.y + ((frontLeft.y - rearLeft.y) * i) / 50;
        closest = Math.min(closest, Math.hypot(x, y - r));
      }
    }
  }
  return closest / MM_PER_FT;
}

test("the WB-50 has its published wheelbase and 55 ft overall length", () => {
  const wb50 = DESIGN_VEHICLES.wb_50;
  expect(wb50.wheelbaseFt).toBe(14.6);
  expect(wb50.trailer).toMatchObject({ kingpinOffsetFt: 0, wheelbaseFt: 35.4, rearOverhangFt: 2 });
  expect(overallLengthFt(wb50)).toBeCloseTo(55, 6);
});

test("the WB-50 follows its turning template through 180 degrees", () => {
  // 41 ft centreline radius. A separate tractrix of the published dimensions
  // gives 16.23 ft (#1549). The published inside radius is 17.0 ft.
  const inside = insideRadiusFt(DESIGN_VEHICLES.wb_50, 41);
  expect(Math.abs(inside - 16.23)).toBeLessThan(0.05);
  expect(Math.abs(inside - 17.0)).toBeLessThan(1);
});

test("the SU-30, already correct, matches its published 28.3 ft inside radius", () => {
  expect(Math.abs(insideRadiusFt(DESIGN_VEHICLES.su_30, 38) - 28.3)).toBeLessThan(0.2);
});
