// SPDX-License-Identifier: Apache-2.0
// Publish a fixed projection after the reference, sensitivity and heat checks.
// Use the inlet state actually applied to CFD, including off intervals.
export function projectPlayback(input,fields,steps) {
  const {modelId,revision,originM,terminals,spec} = input;
  const {spaceId,caseId,playbackFrames,intervals} = spec;
  if (!fields || steps.length!==intervals || fields.frames.length!==playbackFrames*intervals) {
    throw Error("Incomplete room field series.");
  }
  const occupied = steps[0].air.occupied.map(({id,positionM})=>({id,positionM}));
  const frames = [];
  for (const {air,appliedHVAC} of steps) {
    const ports = (terminals ?? []).map(({id,kind,patch,fromM,toM,flowM3s,temperatureK})=>({
      id,kind,patch,fromM,toM,flowM3s:appliedHVAC ? appliedHVAC.massFlowKgS/1.2 : flowM3s,
      ...(kind==="supply" && {temperatureK:appliedHVAC?.temperatureK ?? temperatureK}),
    }));
    for (const p of air.openings?.ports ?? []) {
      ports.push({id:p.id,kind:p.intoRoomM3s>0 ? "supply" : "exhaust",patch:p.patch,fromM:p.fromM,toM:p.toM,
        openingId:p.elementId,band:p.band,fraction:p.fraction,...(p.travel!==undefined && {travel:p.travel}),flowM3s:Math.abs(p.intoRoomM3s),
        ...(p.intoRoomM3s>0 && {temperatureK:p.temperatureK})});
    }
    const outdoor = appliedHVAC?.outdoorAir;
    for (let i=1;i<=playbackFrames;i++) {
      const {endS,temperaturesK,velocitiesMps} = fields.frames[frames.length];
      if (endS!==air.start+(air.end-air.start)*i/playbackFrames) throw Error("Mismatched playback clock.");
      frames.push({endS,temperaturesK,velocitiesMps,terminals:ports,...(outdoor && {outdoorFlowKgS:outdoor.massFlowKgS})});
    }
  }
  return {modelId,revision,spaceId,caseId,originM,widths:fields.widths,...(fields.activeCells && {activeCells:fields.activeCells}),occupied,frames};
}
