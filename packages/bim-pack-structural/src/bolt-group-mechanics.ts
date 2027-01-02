// SPDX-License-Identifier: Apache-2.0
/** Crawford & Kulak (1971) / AISC Manual Part 7 nonlinear load-deformation constants. */
export const ICR_DELTA_MAX_IN = 0.34;
export const ICR_MU = 10;
export const ICR_LAMBDA = 0.55;

/** AISC 360-22 J3.11. For an eccentric group, use the transverse
 * long-slot envelope since each bolt has its own reaction direction. */
export function bearingFactors(deformationConsidered: boolean, longSlot = false) {
  const tearout = longSlot ? 1 : deformationConsidered ? 1.2 : 1.5;
  return { tearout, bearing: 2 * tearout };
}

interface IcrSolution {
  readonly cIcr: number;
  readonly r0In: number | null;
  readonly icrCoordsRelCgIn: { readonly x_in: number; readonly y_in: number } | null;
  readonly equilibriumResidual: number;
  readonly converged: boolean;
  readonly boltDistances: readonly (number | null)[];
  readonly boltDeformations: readonly number[];
  readonly boltForceRatios: readonly number[];
}

/**
 * Solve exact 3-DOF static equilibrium for the Instantaneous Center of Rotation
 * in the load-aligned coordinate system (u, v) where the load acts downward
 * (-v) along u = e >= 0.
 *
 * For any fixed u_ic, horizontal equilibrium F_u(u_ic, v_ic) = 0 is strictly
 * increasing in v_ic across [min(v_i), max(v_i)], guaranteeing a unique inner
 * root v_ic*(u_ic). Outer bisection on u_ic in (-inf, e] solves
 * M_ic(u_ic, v_ic*) - F_v(u_ic, v_ic*) * (e - u_ic) = 0 to < 1e-10.
 */
export function solveIcr2D(
  relBolts: readonly { readonly x: number; readonly y: number }[],
  ex: number,
  ey: number,
  angleDeg: number,
): IcrSolution {
  const n = relBolts.length;
  const theta = (angleDeg * Math.PI) / 180;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  // Load direction u_load = (sinT, -cosT).
  // Right-handed load-aligned axes: e1 = (cosT, sinT), e2 = (-sinT, cosT), so load is -e2.
  const ePerpSigned = ex * cosT + ey * sinT;
  const flip = ePerpSigned < 0 ? -1 : 1;
  const e = Math.abs(ePerpSigned);

  if (e < 1e-9) {
    // Pure concentric shear: no rotation (r0 -> infinity), every bolt shares load equally.
    return {
      cIcr: n,
      r0In: null,
      icrCoordsRelCgIn: null,
      equilibriumResidual: 0,
      converged: true,
      boltDistances: relBolts.map(() => null),
      boltDeformations: relBolts.map(() => ICR_DELTA_MAX_IN),
      boltForceRatios: relBolts.map(() => 1),
    };
  }

  const uv = relBolts.map((b) => ({
    u: flip * (b.x * cosT + b.y * sinT),
    v: -b.x * sinT + b.y * cosT,
  }));

  let vMin = Infinity;
  let vMax = -Infinity;
  let uMin = Infinity;
  for (const p of uv) {
    if (p.v < vMin) vMin = p.v;
    if (p.v > vMax) vMax = p.v;
    if (p.u < uMin) uMin = p.u;
  }

  const evalAt = (uic: number, vic: number) => {
    let dMax = 0;
    const ds = new Array<number>(n);
    for (let k = 0; k < n; k++) {
      const p = uv[k];
      const d = p ? Math.hypot(p.u - uic, p.v - vic) : 0;
      ds[k] = d;
      if (d > dMax) dMax = d;
    }
    let fu = 0;
    let fv = 0;
    let mic = 0;
    const deltas = new Array<number>(n);
    const ratios = new Array<number>(n);
    for (let k = 0; k < n; k++) {
      const p = uv[k];
      const d = ds[k] ?? 0;
      if (!p || d < 1e-12 || dMax < 1e-12) {
        deltas[k] = 0;
        ratios[k] = 0;
        continue;
      }
      const delta = ICR_DELTA_MAX_IN * (d / dMax);
      const r = Math.pow(1 - Math.exp(-ICR_MU * delta), ICR_LAMBDA);
      deltas[k] = delta;
      ratios[k] = r;
      fu += (-(p.v - vic) / d) * r;
      fv += ((p.u - uic) / d) * r;
      mic += d * r;
    }
    const eqM = mic - fv * (e - uic);
    return { fu, fv, mic, eqM, ds, deltas, ratios };
  };

  const solveVic = (uic: number) => {
    if (vMax - vMin < 1e-12) {
      const res = evalAt(uic, vMin);
      return { vic: vMin, ...res };
    }
    let lo = vMin;
    let hi = vMax;
    for (let iter = 0; iter < 60; iter++) {
      const mid = 0.5 * (lo + hi);
      if (evalAt(uic, mid).fu < 0) lo = mid;
      else hi = mid;
    }
    const vic = 0.5 * (lo + hi);
    return { vic, ...evalAt(uic, vic) };
  };

  const scale = Math.max(1, vMax - vMin, Math.abs(uMin), e);
  let hi = e;
  let lo = Math.min(uMin, 0) - scale;
  while (solveVic(lo).eqM >= 0 && lo > -1e9) {
    lo *= 4;
  }

  for (let iter = 0; iter < 70; iter++) {
    const mid = 0.5 * (lo + hi);
    if (solveVic(mid).eqM < 0) lo = mid;
    else hi = mid;
  }
  const uic = 0.5 * (lo + hi);
  const sol = solveVic(uic);

  // Transform IC back to CG-relative (x, y) coordinates:
  // u = flip * (x cosT + y sinT), v = -x sinT + y cosT
  // Let uUnflipped = flip * uic => x = uUnflipped * cosT - vic * sinT, y = uUnflipped * sinT + vic * cosT
  const uUnflipped = flip * uic;
  const xIc = uUnflipped * cosT - sol.vic * sinT;
  const yIc = uUnflipped * sinT + sol.vic * cosT;
  const r0In = Math.hypot(xIc, yIc);
  const momentScale = Math.max(1, sol.mic);
  const residual = Math.max(Math.abs(sol.fu), Math.abs(sol.eqM) / momentScale);

  return {
    cIcr: sol.fv,
    r0In,
    icrCoordsRelCgIn: { x_in: xIc, y_in: yIc },
    equilibriumResidual: residual,
    converged: residual < 1e-6 && sol.fv > 0,
    boltDistances: sol.ds,
    boltDeformations: sol.deltas,
    boltForceRatios: sol.ratios,
  };
}
