// SPDX-License-Identifier: Apache-2.0
/** A declared trailer hitched over, behind or ahead of the leader's rear-axle midpoint, with one
 * unsteered axle, or a front axle that steers with its tongue and an unsteered rear axle.
 * Angles unwrapped radians; signed leader rear-axle distance metres, curvature 1/m.
 * Angles only, on flat ground without tyre slip: no vehicle/obstacle envelopes, steering lock,
 * coupling capacity, clothoid or safety claim. Two fixed axles turn about a point midway between
 * them only when they carry equal load; otherwise give the axle distance to where they do turn.
 * Numeric assurance inherits the shared interval sine's hardened host trig,
 * not a formal libm error guarantee.
 */
import { add, cosine, exactly, mul, reciprocal, root, sine, square, sub, type Interval } from "../interval";
import { copyPlainData } from "@permitzip/bim-kernel";
import { z } from "zod";

export interface TrailerHitchSegment {
  readonly signedLengthM: number;
  readonly curvaturePerM: number;
}
/** The joint where a trailer's front axle turns under its body, as on a wagon or a dolly. */
export interface TrailerSecondJoint {
  /** From the front axle's pivot back to the rear axle. */
  readonly axleDistanceM: number;
  /** Tongue heading minus body heading. */
  readonly initialAngleRad: Interval;
  readonly limitRad: number;
}
export interface TrailerHitchInput {
  /** From the hitch back to the trailer's axle, or to its front axle when there is a second joint. */
  readonly trailerAxleDistanceM: number;
  /** From the leader's guided axle back to the hitch: positive behind it, negative ahead of it. Left out, the hitch is over it. */
  readonly hitchSetBackM?: number | undefined;
  /** Leader heading minus trailer heading, or minus tongue heading when there is a second joint. */
  readonly initialAngleRad: Interval;
  readonly limitRad: number;
  readonly secondJoint?: TrailerSecondJoint | undefined;
  readonly segments: readonly TrailerHitchSegment[];
}
export type TrailerHitchVerdict = "within_declared_limit" | "outside_declared_limit" | "not_proven";
export interface TrailerSecondJointAnswer { readonly verdict: TrailerHitchVerdict; readonly endRad: Interval; readonly rangeRad: Interval }
export interface TrailerHitchWitness {
  /** 2 when the declaration gives a set back or a second joint, otherwise 1. */
  readonly schema: "mutiny.trailer-hitch/1" | "mutiny.trailer-hitch/2";
  readonly assurance: "hardened-host-trig";
  readonly request: TrailerHitchInput;
  /** Uniform power-of-two grid per segment, endpoint encloses every possible initial angle. */
  readonly endpoints: readonly (readonly Interval[])[];
  readonly endRad: Interval;
  readonly rangeRad: Interval;
  /** The same grid for the second joint. Its range also covers the motion between grid points. */
  readonly secondJoint?: (TrailerSecondJointAnswer & { readonly endpoints: readonly (readonly Interval[])[] }) | undefined;
  readonly verdict: TrailerHitchVerdict;
}
export type TrailerHitchRead =
  | {
    readonly status: "accepted"; readonly verdict: TrailerHitchVerdict; readonly endRad: Interval; readonly rangeRad: Interval;
    /** With a second joint, the hitch's own answer. `verdict` then covers both joints. */
    readonly hitchVerdict?: TrailerHitchVerdict;
    readonly secondJoint?: TrailerSecondJointAnswer;
    /** Why a declaration with a set back or a second joint is not proven. */
    readonly reason?: string;
  }
  | { readonly status: "rejected"; readonly reason: string };
const HITCH_DATA_LIMITS = {depth:8,entries:30000,characters:16384};
const invalidWire = (): never => { throw new RangeError("Invalid trailer hitch wire data"); };
const intervalSchema = z.tuple([z.number().min(-10000).max(10000),z.number().min(-10000).max(10000)]).refine(([lo,hi])=>lo<=hi);
const segmentSchema = z.strictObject({signedLengthM:z.number().min(-20).max(20).refine(x=>Math.abs(x)>=0.001),curvaturePerM:z.number().min(-1).max(1)});
const axleDistanceSchema = z.number().min(0.5).max(20), startSchema = intervalSchema.refine(([lo,hi])=>lo>=-1.4&&hi<=1.4), limitSchema = z.number().min(0.001).max(1.4);
const requestSchema: z.ZodType<TrailerHitchInput> = z.strictObject({trailerAxleDistanceM:axleDistanceSchema,hitchSetBackM:z.number().min(-5).max(5).optional(),initialAngleRad:startSchema,limitRad:limitSchema,secondJoint:z.strictObject({axleDistanceM:axleDistanceSchema,initialAngleRad:startSchema,limitRad:limitSchema}).optional(),segments:z.array(segmentSchema).min(1).max(8).refine(x=>x.reduce((s,v)=>s+Math.abs(v.signedLengthM),0)<=40)});
const endpointsSchema = z.array(z.array(intervalSchema).min(1).max(2048)).min(1).max(8), verdictSchema = z.enum(["within_declared_limit","outside_declared_limit","not_proven"]);
const witnessSchema: z.ZodType<TrailerHitchWitness> = z.strictObject({schema:z.enum(["mutiny.trailer-hitch/1","mutiny.trailer-hitch/2"]),assurance:z.literal("hardened-host-trig"),request:requestSchema,endpoints:endpointsSchema,endRad:intervalSchema,rangeRad:intervalSchema,secondJoint:z.strictObject({endpoints:endpointsSchema,endRad:intervalSchema,rangeRad:intervalSchema,verdict:verdictSchema}).optional(),verdict:verdictSchema});
function snapshotWitness(v:unknown):TrailerHitchWitness|null {
  const parsed=witnessSchema.safeParse(copyPlainData(v,invalidWire,HITCH_DATA_LIMITS));
  return parsed.success?parsed.data:null;
}
/** An optional value that is there but undefined counts as left out. A receipt gets no such allowance. */
export function snapshotTrailerHitch(v:unknown):TrailerHitchInput|null {
  const parsed=requestSchema.safeParse(copyPlainData(v as TrailerHitchInput,invalidWire,HITCH_DATA_LIMITS,{optional:["hitchSetBackM","secondJoint"]}));
  return parsed.success?parsed.data:null;
}
/** Whether a declaration uses the offset motion and its receipt, rather than the original centered ones. */
export const isOffsetHitch = (v: TrailerHitchInput): boolean => v.hitchSetBackM!==undefined || v.secondJoint!==undefined;
/** The offset motion's bound shrinks faster with the step, so twice the step is still tighter, and two joints fit the same receipt. */
export function hitchSteps(s: TrailerHitchSegment,offset=false): number {
  let n=1;
  while(Math.abs(s.signedLengthM)/n>(offset?0.02:0.01)) n*=2;
  return n;
}
const eq = (a: Interval,b: Interval) => a[0]===b[0] && a[1]===b[1];
function sameRequest(a: TrailerHitchInput,b: TrailerHitchInput): boolean {
  const p=a.secondJoint, q=b.secondJoint;
  return a.hitchSetBackM===b.hitchSetBackM && (p&&q?p.axleDistanceM===q.axleDistanceM && p.limitRad===q.limitRad && eq(p.initialAngleRad,q.initialAngleRad):p===q)
    && a.trailerAxleDistanceM===b.trailerAxleDistanceM && a.limitRad===b.limitRad && eq(a.initialAngleRad,b.initialAngleRad)
    && a.segments.length===b.segments.length && a.segments.every((x,j)=>{ const y=b.segments[j]; return y!==undefined && x.signedLengthM===y.signedLengthM && x.curvaturePerM===y.curvaturePerM; });
}
const hull = (a: Interval,b: Interval): Interval => [Math.min(a[0],b[0]),Math.max(a[1],b[1])];
const contains = (a: Interval,b: Interval) => a[0]<=b[0] && a[1]>=b[1];

/** Independent local certificate check: x'=k-sin(x)/L, |x''| <= (|k|+1/L)/L.
 * Autonomy and uniqueness preserve endpoint order and make each trajectory monotone
 * on a constant-curvature segment (a fixed point cannot be crossed). Thus endpoints
 * enclose the entire segment, not just sample positions. This checker does not
 * import the producer, ask it for a step, or trust its reported summaries.
 */
function checkedEndpoint(x: number, h: number, k: number, length: number): Interval {
  const inv=reciprocal(exactly(length)), ds=exactly(h);
  // Separate leader and follower angular displacements, rather than factoring h.
  const first=add(exactly(x),sub(mul(ds,exactly(k)),mul(mul(ds,inv),sine(exactly(x)))));
  const acc=mul(add(exactly(Math.abs(k)),inv),inv);
  const error=mul(mul(exactly(0.5),mul(ds,ds)),acc)[1];
  return add(first,[-error,error]);
}

/** Offset motion, per metre s the leader axle moves, curvature k, hitch c behind it, tongue or trailer L.
 * p is leader heading minus tongue heading. In the leader's frame the hitch moves (1, -ck), so along and
 * across the tongue it moves u=cos(p)+ck sin(p) and v=sin(p)-ck cos(p). The axle below can't move sideways:
 * the tongue turns v/L and p'=k-v/L. That axle moves u along the tongue and carries the body, whose rear axle
 * is M behind, so with q tongue heading minus body heading q'=v/L-u sin(q)/M.
 * u and v never pass r=sqrt(1+(ck)^2), and u'=-v p', v'=u p'. So |p'|<=|k|+r/L=F and |q'|<=r(1/L+1/M)=G, and
 * Taylor with an interval second derivative over everywhere the step can reach encloses each endpoint:
 *   p''=-(u/L)p',   q''=(u/L+v sin(q)/M)p'-(u cos(q)/M)q'.
 * p depends on itself alone, so the autonomy argument above still holds for it. For q take any one p path: q'
 * is then a scalar equation, paths can't cross, and the least and greatest start stay least and greatest. Each
 * is stepped for every p in the hitch's own enclosure. q can turn back inside a step, but it strays from the
 * line between its ends by at most h^2/8 |q''|, and |q''|<=(|u/L|+|v/M|)F+(r/M)G<=G(|k|+G).
 * This side groups the second joint's rate by the sine and cosine of p; the producer by u and v.
 */
interface OffsetLeg { readonly ds: Interval; readonly turned: Interval; readonly ck: Interval; readonly tongue: Interval; readonly body: Interval | null; readonly hitchReach: number; readonly secondReach: number; readonly stray: number }
function offsetLeg(h: number,k: number,v: TrailerHitchInput): OffsetLeg {
  const ds=exactly(h), tongue=reciprocal(exactly(v.trailerAxleDistanceM)), body=v.secondJoint?reciprocal(exactly(v.secondJoint.axleDistanceM)):null;
  const ck=mul(exactly(v.hitchSetBackM??0),exactly(k)), size=exactly(Math.abs(h)), bend=exactly(Math.abs(k));
  const r=root(add(exactly(1),square(ck))), hitchPace=add(bend,mul(r,tongue)), secondPace=mul(r,body?add(tongue,body):tongue);
  return {ds,turned:mul(ds,exactly(k)),ck,tongue,body,hitchReach:mul(size,hitchPace)[1],secondReach:mul(size,secondPace)[1],stray:mul(mul(exactly(0.125),square(ds)),mul(secondPace,add(bend,secondPace)))[1]};
}
const around = (x: Interval,by: number): Interval => add(x,[-by,by]);
/** Hitch motion across and along the tongue. */
const across = (sin: Interval,cos: Interval,ck: Interval) => sub(sin,mul(ck,cos));
const along = (sin: Interval,cos: Interval,ck: Interval) => add(cos,mul(ck,sin));
function checkedHitch(x: number,g: OffsetLeg): Interval {
  // Angles turned over the whole step, rather than rates times h.
  const perTongue=mul(g.ds,g.tongue), at=exactly(x), near=around(at,g.hitchReach), sin=sine(near), cos=cosine(near);
  const first=sub(g.turned,mul(perTongue,across(sine(at),cosine(at),g.ck)));
  const bend=mul(mul(perTongue,along(sin,cos,g.ck)),sub(g.turned,mul(perTongue,across(sin,cos,g.ck))));
  return sub(add(at,first),mul(exactly(0.5),bend));
}
function checkedSecond(x: number,hitch: Interval,swept: Interval,g: OffsetLeg,body: Interval): Interval {
  const perTongue=mul(g.ds,g.tongue), perBody=mul(g.ds,body), at=exactly(x), lean=mul(perBody,sine(at));
  const first=sub(mul(sub(perTongue,mul(g.ck,lean)),sine(hitch)),mul(add(mul(g.ck,perTongue),lean),cosine(hitch)));
  const near=around(at,g.secondReach), sin=sine(swept), cos=cosine(swept), v=across(sin,cos,g.ck), u=along(sin,cos,g.ck), side=mul(perBody,sine(near));
  const hitchTurn=sub(g.turned,mul(perTongue,v)), secondTurn=sub(mul(perTongue,v),mul(u,side));
  const bend=sub(mul(add(mul(perTongue,u),mul(v,side)),hitchTurn),mul(mul(u,mul(perBody,cosine(near))),secondTurn));
  return add(add(at,first),mul(exactly(0.5),bend));
}
const past = (a: Interval,limit: number) => a[0]>limit || a[1]<-limit;
/** Strict inequalities: exact tangency and unresolved overlap never count as within. */
const judge = (outside: boolean,range: Interval,limit: number): TrailerHitchVerdict => outside?"outside_declared_limit":range[0]>-limit && range[1]<limit?"within_declared_limit":"not_proven";
const combined = (a: TrailerHitchVerdict,b: TrailerHitchVerdict): TrailerHitchVerdict => a==="outside_declared_limit" || b==="outside_declared_limit"?"outside_declared_limit":a==="not_proven" || b==="not_proven"?"not_proven":"within_declared_limit";
const unresolved = (name: string,widest: number) => `The ${name} could be on either side of its limit. At its widest the range that holds it is ${(widest*180/Math.PI).toFixed(2)} degrees across.`;
const rejected = (reason: string): TrailerHitchRead => ({status:"rejected",reason});
function readOffsetWitness(witness: TrailerHitchWitness,expected: TrailerHitchInput): TrailerHitchRead {
  const joint=expected.secondJoint, claimed=witness.secondJoint;
  if(!joint!==!claimed || (claimed && claimed.endpoints.length!==expected.segments.length)) return rejected("invalid or stale declaration");
  let hitch=expected.initialAngleRad, range=hitch, widest=hitch[1]-hitch[0], outside=past(hitch,expected.limitRad);
  let second=joint?.initialAngleRad ?? [0,0], secondRange=second, secondWidest=second[1]-second[0], secondOutside=joint!==undefined && past(second,joint.limitRad);
  for(const [j,s] of expected.segments.entries()) {
    const states=witness.endpoints[j], others=claimed?.endpoints[j], n=hitchSteps(s,true);
    if(!states || states.length!==n || (claimed && others?.length!==n)) return rejected("incomplete grid");
    const g=offsetLeg(s.signedLengthM/n,s.curvaturePerM,expected);
    for(const [i,next] of states.entries()) {
      if(!contains(next,hull(checkedHitch(hitch[0],g),checkedHitch(hitch[1],g)))) return rejected("endpoint enclosure too small");
      const swept=hull(hitch,next), other=others?.[i];
      if(joint && g.body && other) {
        if(!contains(other,hull(checkedSecond(second[0],hitch,swept,g,g.body),checkedSecond(second[1],hitch,swept,g,g.body)))) return rejected("second joint enclosure too small");
        secondRange=hull(secondRange,around(hull(second,other),g.stray));
        second=other; secondWidest=Math.max(secondWidest,second[1]-second[0]); secondOutside ||= past(second,joint.limitRad);
      }
      hitch=next; range=hull(range,swept); widest=Math.max(widest,hitch[1]-hitch[0]); outside ||= past(hitch,expected.limitRad);
    }
  }
  const own=judge(outside,range,expected.limitRad);
  if(!eq(witness.endRad,hitch) || !eq(witness.rangeRad,range)) return rejected("summary differs from checked endpoints");
  if(!joint || !claimed) {
    if(witness.verdict!==own) return rejected("summary differs from checked endpoints");
    return {status:"accepted",verdict:own,endRad:hitch,rangeRad:range,...(own==="not_proven"?{reason:unresolved("hitch angle",widest)}:{})};
  }
  // The stray bound is rounded differently on each side, so the range may differ by that much and no more.
  const other=judge(secondOutside,claimed.rangeRad,joint.limitRad), verdict=combined(own,other);
  if(!eq(claimed.endRad,second) || !contains(claimed.rangeRad,secondRange) || !contains(around(secondRange,1e-11),claimed.rangeRad) || claimed.verdict!==other || witness.verdict!==verdict)
    return rejected("summary differs from checked endpoints");
  const reasons=[...(own==="not_proven"?[unresolved("hitch angle",widest)]:[]),...(other==="not_proven"?[unresolved("second joint's angle",secondWidest)]:[])];
  return {status:"accepted",verdict,endRad:hitch,rangeRad:range,hitchVerdict:own,secondJoint:{verdict:other,endRad:second,rangeRad:claimed.rangeRad},...(verdict==="not_proven"?{reason:reasons.join(" ")}:{})};
}
export function readTrailerHitchWitness(authored: unknown, requested: TrailerHitchInput): TrailerHitchRead {
  try {
    const expected=snapshotTrailerHitch(requested),witness=snapshotWitness(authored);
    if(!expected||!witness||!sameRequest(witness.request,expected)||witness.endpoints.length!==expected.segments.length)
      return {status:"rejected",reason:"invalid or stale declaration"};
    if(witness.schema!==(isOffsetHitch(expected)?"mutiny.trailer-hitch/2":"mutiny.trailer-hitch/1")) return {status:"rejected",reason:"invalid or stale declaration"};
    if(isOffsetHitch(expected)) return readOffsetWitness(witness,expected);
    if(witness.secondJoint) return {status:"rejected",reason:"invalid or stale declaration"};
    let current=expected.initialAngleRad, range=current;
    let outside=current[0]>expected.limitRad || current[1]<-expected.limitRad;
    for(let j=0;j<expected.segments.length;j++) {
      const s=expected.segments[j], states=witness.endpoints[j];
      if (!s) return {status:"rejected",reason:"missing segment"};
      const n=hitchSteps(s), h=s.signedLengthM/n;
      if(!states || states.length!==n) return {status:"rejected",reason:"incomplete grid"};
      for(const next of states) {
        const lo=checkedEndpoint(current[0],h,s.curvaturePerM,expected.trailerAxleDistanceM);
        const hi=checkedEndpoint(current[1],h,s.curvaturePerM,expected.trailerAxleDistanceM);
        if(!contains(next,hull(lo,hi))) return {status:"rejected",reason:"endpoint enclosure too small"};
        current=next; range=hull(range,current);
        outside ||= current[0]>expected.limitRad || current[1]<-expected.limitRad;
      }
    }
    // Strict inequalities: exact tangency and unresolved overlap never count as within.
    const verdict: TrailerHitchVerdict=outside?"outside_declared_limit":range[0]>-expected.limitRad && range[1]<expected.limitRad?"within_declared_limit":"not_proven";
    if(witness.verdict!==verdict || !eq(witness.endRad,current) || !eq(witness.rangeRad,range))
      return {status:"rejected",reason:"summary differs from checked endpoints"};
    return {status:"accepted",verdict,endRad:current,rangeRad:range};
  } catch { return {status:"rejected",reason:"malformed receipt"}; }
}
