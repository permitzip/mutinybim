// SPDX-License-Identifier: Apache-2.0
import { add, cosine, exactly, mul, neg, outward, reciprocal, root, sine, square, sub, type Interval } from "../interval";
import { hitchSteps, isOffsetHitch, readTrailerHitchWitness, snapshotTrailerHitch, type TrailerHitchInput, type TrailerHitchVerdict, type TrailerHitchWitness } from "./trailer-hitch-witness";

export type TrailerHitchAnswer =
  | { readonly status: "checked"; readonly witness: TrailerHitchWitness }
  | { readonly status: "not_proven"; readonly reason: string; readonly witness: null };
const hull = (a: Interval,b: Interval): Interval => [Math.min(a[0],b[0]),Math.max(a[1],b[1])];
/** Producer uses second-order Taylor enclosure with a global derivative bound;
 * no exponential, root finding, or additional interval implementation.
 */
function step(x: number,h: number,k: number,length: number): Interval {
  const inv=reciprocal(exactly(length));
  const speed=sub(exactly(k),mul(sine(exactly(x)),inv));
  const remainder=mul(mul(mul(exactly(h),exactly(h)),exactly(0.5)),mul(inv,add(exactly(Math.abs(k)),inv)))[1];
  const y=add(add(exactly(x),mul(exactly(h),speed)),[-remainder,remainder]);
  // Permit independently associated outward interval arithmetic in the reader.
  return outward(y[0]-1e-12,y[1]+1e-12);
}

/** Hitch set back, second joint, or both. The reader's file derives the motion and its bounds. Here the rates are
 * grouped by the hitch's motion along (u) and across (v) the tongue.
 */
function proveOffsetHitch(request: TrailerHitchInput): TrailerHitchWitness {
  const {trailerAxleDistanceM,hitchSetBackM=0,secondJoint,limitRad,segments}=request;
  const one=exactly(1), tongue=reciprocal(exactly(trailerAxleDistanceM)), body=secondJoint?reciprocal(exactly(secondJoint.axleDistanceM)):null;
  const past=(a: Interval,limit: number)=>a[0]>limit || a[1]<-limit;
  const judge=(outside: boolean,range: Interval,limit: number): TrailerHitchVerdict=>outside?"outside_declared_limit":range[0]>-limit && range[1]<limit?"within_declared_limit":"not_proven";
  const endpoints: Interval[][]=[], secondEndpoints: Interval[][]=[];
  let p=request.initialAngleRad, range=p, outside=past(p,limitRad);
  let q: Interval=secondJoint?.initialAngleRad ?? [0,0], secondRange=q, secondOutside=secondJoint!==undefined && past(q,secondJoint.limitRad);
  for(const s of segments) {
    const n=hitchSteps(s,true), h=exactly(s.signedLengthM/n), size=exactly(Math.abs(h[0])), k=exactly(s.curvaturePerM), bend=exactly(Math.abs(s.curvaturePerM));
    const ck=mul(exactly(hitchSetBackM),k), r=root(add(one,square(ck))), half=mul(exactly(0.5),square(h));
    const motion=(a: Interval)=>{
      const sin=sine(a), cos=cosine(a), u=add(cos,mul(ck,sin)), v=sub(sin,mul(ck,cos)), tongueRate=mul(v,tongue);
      return {u,v,tongueRate,rate:sub(k,tongueRate)};
    };
    const advance=(x: number,rate: Interval,second: Interval): Interval=>{
      const y=add(add(exactly(x),mul(h,rate)),mul(half,second));
      // Permit independently associated outward interval arithmetic in the reader.
      return outward(y[0]-1e-12,y[1]+1e-12);
    };
    const near=(x: number,pace: Interval): Interval=>{ const reach=mul(size,pace)[1]; return add(exactly(x),[-reach,reach]); };
    const hitchPace=add(bend,mul(r,tongue)), stepHitch=(x: number)=>{
      const box=motion(near(x,hitchPace));
      return advance(x,motion(exactly(x)).rate,neg(mul(mul(box.u,tongue),box.rate)));
    };
    const states: Interval[]=[], others: Interval[]=[];
    for(let j=0;j<n;j++) {
      const next=hull(stepHitch(p[0]),stepHitch(p[1])), swept=hull(p,next);
      if(secondJoint && body) {
        const pace=mul(r,add(tongue,body)), start=motion(p), box=motion(swept);
        const stepSecond=(x: number)=>{
          const wide=near(x,pace), sin=sine(wide);
          const rate=sub(start.tongueRate,mul(mul(start.u,sine(exactly(x))),body)), boxRate=sub(box.tongueRate,mul(mul(box.u,sin),body));
          const byHitch=add(mul(box.u,tongue),mul(mul(box.v,sin),body)), bySecond=mul(mul(box.u,cosine(wide)),body);
          return advance(x,rate,sub(mul(byHitch,box.rate),mul(bySecond,boxRate)));
        };
        const other=hull(stepSecond(q[0]),stepSecond(q[1])), ends=hull(q,other);
        const stray=mul(mul(exactly(0.125),square(h)),mul(pace,add(bend,pace)))[1]+1e-12;
        others.push(other); secondRange=hull(secondRange,add(ends,[-stray,stray])); q=other; secondOutside ||= past(q,secondJoint.limitRad);
      }
      states.push(next); range=hull(range,swept); p=next; outside ||= past(p,limitRad);
    }
    endpoints.push(states); secondEndpoints.push(others);
  }
  const own=judge(outside,range,limitRad), summary={schema:"mutiny.trailer-hitch/2",assurance:"hardened-host-trig",request,endpoints,endRad:p,rangeRad:range} as const;
  if(!secondJoint) return {...summary,verdict:own};
  const other=judge(secondOutside,secondRange,secondJoint.limitRad), both=[own,other];
  const verdict=both.includes("outside_declared_limit")?"outside_declared_limit":both.includes("not_proven")?"not_proven":"within_declared_limit";
  return {...summary,secondJoint:{endpoints:secondEndpoints,endRad:q,rangeRad:secondRange,verdict:other},verdict};
}
function accepted(witness: TrailerHitchWitness,request: TrailerHitchInput): TrailerHitchAnswer {
  return readTrailerHitchWitness(witness,request).status==="accepted"?{status:"checked",witness}:{status:"not_proven",reason:"reader did not accept enclosure",witness:null};
}
export function proveTrailerHitch(authored: TrailerHitchInput): TrailerHitchAnswer {
  try {
    const request=snapshotTrailerHitch(authored);
    if(!request) return {status:"not_proven",reason:"unsupported hitch declaration",witness:null};
    if(isOffsetHitch(request)) return accepted(proveOffsetHitch(request),request);
    const endpoints: Interval[][]=[];
    let current=request.initialAngleRad, range=current;
    let outside=current[0]>request.limitRad || current[1]<-request.limitRad;
    for(const s of request.segments) {
      const n=hitchSteps(s), h=s.signedLengthM/n, states: Interval[]=[];
      for(let j=0;j<n;j++) {
        current=hull(step(current[0],h,s.curvaturePerM,request.trailerAxleDistanceM),step(current[1],h,s.curvaturePerM,request.trailerAxleDistanceM));
        states.push(current); range=hull(range,current);
        outside ||= current[0]>request.limitRad || current[1]<-request.limitRad;
      }
      endpoints.push(states);
    }
    const verdict: TrailerHitchVerdict=outside?"outside_declared_limit":range[0]>-request.limitRad && range[1]<request.limitRad?"within_declared_limit":"not_proven";
    const witness: TrailerHitchWitness={schema:"mutiny.trailer-hitch/1",assurance:"hardened-host-trig",request,endpoints,endRad:current,rangeRad:range,verdict};
    return accepted(witness,request);
  } catch { return {status:"not_proven",reason:"hitch enclosure unavailable",witness:null}; }
}
