// SPDX-License-Identifier: Apache-2.0
import type { JobMember, Vec3 } from "./frame-joints";

/** Two pieces joined end to end. */
export interface SpliceState { readonly a: string; readonly aEnd: "start" | "end"; readonly b: string; readonly bEnd: "start" | "end" }
export const spliceKey = (s: { readonly a: string; readonly aEnd: string }): string => `${s.a}:${s.aEnd}:splice`;

const plus = (p: Vec3, d: Vec3, k: number): Vec3 => [p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k], minus = (a: Vec3, b: Vec3): Vec3 => plus(a, b, -1), dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const tipOf = (m: JobMember, end: "start" | "end"): Vec3 => plus(m.origin, m.axes.x, end === "start" ? 0 : m.modelLength);

/** The two ends of two members that come together in one line, or why they do not. */
export function spliceEnds(a: JobMember, b: JobMember): SpliceState | { readonly problem: string } {
  const pairs = (["start", "end"] as const).flatMap((aEnd) => (["start", "end"] as const).map((bEnd) => ({ aEnd, bEnd, apart: Math.hypot(...minus(tipOf(a, aEnd), tipOf(b, bEnd))) }))).sort((p, q) => p.apart - q.apart), [near] = pairs;
  if (!near || near.apart > 50) return { problem: `the ends of ${a.id} and ${b.id} do not come together` };
  const d = minus(tipOf(b, near.bEnd), tipOf(a, near.aEnd)), along = dot(d, a.axes.x);
  if (Math.abs(dot(a.axes.x, b.axes.x)) < 0.9999999 || Math.hypot(...plus(d, a.axes.x, -along)) > 0.01) return { problem: `${a.id} and ${b.id} are not in one line` };
  const out = near.aEnd === "end" ? 1 : -1, further = dot(minus(tipOf(b, near.bEnd === "start" ? "end" : "start"), tipOf(b, near.bEnd)), a.axes.x) * out;
  return further <= 0 || along * out < -0.01 ? { problem: `${a.id} and ${b.id} lie over each other` } : { a: a.id, aEnd: near.aEnd, b: b.id, bEnd: near.bEnd };
}
