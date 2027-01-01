// SPDX-License-Identifier: Apache-2.0
import type { CoreProfile } from "./core.js";
import type { MemberSectionMm } from "./section-profile";

const ring = (points: MemberSectionMm["outline"]): readonly (readonly [number, number])[] => points.map((p) => [p.x, p.y]);
/** A section the drawing code has no row for: its own contour, sizes and weight, under the name the model gives it. */
export function coreProfile(s: MemberSectionMm): CoreProfile {
  const { kind, depth, width, web, flange, slope, root, toe, outside, inside } = s.sizes, curves = { ...(root ? { r: root } : {}), ...(toe ? { toe } : {}), ...(slope ? { slope } : {}) };
  return {
    name: s.name, kind, family: "model", source: "model", loops: [ring(s.outline), ...(s.hole ? [[...ring(s.hole)].reverse()] : [])], area: s.areaMm2, perimeter: s.aroundMm, massPub: s.massKgPerM, massFrom: s.massSource, digest: s.digest, ...(s.inexact.length ? { inexact: s.inexact.join(", ") } : {}), ...(s.simplified.length ? { simplified: s.simplified.join(", ") } : {}),
    ...(kind === "I" || kind === "C" ? { d: depth, bf: width, tw: web, tf: flange, ...curves } : kind === "L" ? { h: depth, b: width, t: web, ...curves } : kind === "RHS" ? { h: depth, b: width, t: web, ro: outside, ri: inside } : { D: depth, t: web }),
  };
}
