// SPDX-License-Identifier: Apache-2.0
// Offline verification on the trusted host. Only the observations come from
// outside. Never deserialize a job or use this comparison as a release decision.
import { z } from "zod";

const positive = z.number().positive();
const endSeconds = z.int().positive().max(2880);
const probe = z.strictObject({
  localM:z.tuple([positive,positive,positive]),
  uncertaintyK:positive, uncertaintyMps:positive,
  readings:z.array(z.strictObject({
    endS:endSeconds, airK:positive, speedMps:z.number().nonnegative(),
  })).min(1).max(48),
});
const observations = z.strictObject({
  startMinute:z.int().min(0).max(1439),
  probes:z.array(probe).min(1).max(128),
  // Zone humidity is well mixed. A local RH measurement cannot stand in for it.
  zoneHumidity:z.strictObject({
    uncertaintyPct:positive.max(100),
    readings:z.array(z.strictObject({
      endS:endSeconds, relativeHumidityPct:z.number().min(0).max(100),
    })).min(1).max(48),
  }).optional(),
});

// Paired errors in the units of a single channel. Report bias as simulation
// minus observation. Do not combine sensors, normalize near zero or drop outliers.
export function pairedErrors(predicted,measured,uncertainty) {
  const count = predicted.length;
  const bounded = uncertainty!==undefined;
  if (!count || measured.length!==count || (bounded && !(uncertainty>0 && Number.isFinite(uncertainty)))) {
    throw Error("Check sample counts and absolute instrument uncertainty.");
  }
  let sum = 0, absolute = 0, squared = 0, peak = 0, outside = 0;
  for (let i=0;i<count;i++) {
    if (!Number.isFinite(predicted[i]) || !Number.isFinite(measured[i])) throw Error("Incomplete observation pair.");
    const error = predicted[i]-measured[i];
    sum += error;
    absolute += Math.abs(error);
    squared += error*error;
    peak = Math.max(peak,Math.abs(error));
    // Subtraction in kelvin can put an exact decimal endpoint just outside
    // the instrument band. Bound roundoff at the scale of the two readings.
    if (bounded && Math.abs(error)-uncertainty>Number.EPSILON*Math.max(Math.abs(predicted[i]),Math.abs(measured[i]))) outside++;
  }
  if (!Number.isFinite(squared)) throw Error("Check measurement units.");
  return {count,bias:sum/count,mae:absolute/count,rmse:Math.sqrt(squared/count),peak,...(bounded && {uncertainty,outside})};
}

const nearSensor = (a,b)=>a.every((v,i)=>Math.abs(v-b[i])<=1e-6);

// The host re-reads the authorized snapshot and the live reviewed job.
// Return only statistics in the order of the observations, never identifiers.
export function compareRoomObservations(job,currentSnapshot,data) {
  const parsed = observations.safeParse(data);
  if (!parsed.success) throw Error("Check the room observation file, units and instrument uncertainties.");
  const {startMinute,probes,zoneHumidity} = parsed.data;
  const {fingerprint,spec,occupied,originM} = currentSnapshot();
  const record = job.read();
  if (!fingerprint || record.status!=="complete" || record.fingerprint!==fingerprint ||
      record.result?.qualified!==true || record.result.mode!=="two-way") {
    throw Error("A current qualified two-way study is required.");
  }
  const {steps} = record.result;
  if (startMinute!==spec.start || steps.length!==spec.intervals || steps.some(({air,envelope,durationS},i)=>
    durationS!==60 || air.start!==60*i || air.end!==60*(i+1) || envelope.index!==startMinute+i)) {
    throw Error("Match the start minute and every one-minute solver interval.");
  }
  function checkClock(readings) {
    if (readings.length!==steps.length || readings.some((r,i)=>r.endS!==steps[i].air.end)) {
      throw Error("Supply one synchronized reading at each interval end.");
    }
  }
  const used = new Set();
  const comparisons = probes.map(({localM,readings,uncertaintyK,uncertaintyMps})=>{
    checkClock(readings);
    const matches = occupied.filter(p=>nearSensor(localM,p.localM));
    if (matches.length!==1 || used.has(matches[0].id)) throw Error("Use distinct, unambiguous reviewed probe positions.");
    const [point] = matches;
    used.add(point.id);
    const positionM = point.localM.map((v,d)=>v+originM[d]);
    const samples = steps.map(({air})=>{
      const matchesAtStep = air.occupied.filter(p=>p.id===point.id);
      if (matchesAtStep.length!==1) throw Error("A reviewed probe is missing or duplicated.");
      const [sample] = matchesAtStep;
      // Both positions come from the same addition in occupiedCells.
      // Only the independent instrument reading may be rounded.
      if (!Array.isArray(sample.positionM) || sample.positionM.length!==3 ||
          positionM.some((v,d)=>v!==sample.positionM[d])) throw Error("A reviewed probe moved or is missing.");
      return sample;
    });
    // The cell-centre offset is useful when assessing a steep local gradient.
    const cellOffsetM = Math.max(...samples.map(p=>Math.hypot(...positionM.map((v,d)=>v-p.centreM[d]))));
    if (!Number.isFinite(cellOffsetM)) throw Error("Missing probe cell centre.");
    return {cellOffsetM,
      airK:pairedErrors(samples.map(p=>p.airK),readings.map(r=>r.airK),uncertaintyK),
      speedMps:pairedErrors(samples.map(p=>p.speedMps),readings.map(r=>r.speedMps),uncertaintyMps)};
  });
  const report = {probes:comparisons,unmeasuredProbes:occupied.length-used.size};
  if (zoneHumidity) {
    checkClock(zoneHumidity.readings);
    report.zoneRelativeHumidityPct = pairedErrors(steps.map(s=>s.envelope.humidity?.relativeHumidityPct),
      zoneHumidity.readings.map(r=>r.relativeHumidityPct),zoneHumidity.uncertaintyPct);
  }
  return report;
}
