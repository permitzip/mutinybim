// SPDX-License-Identifier: Apache-2.0
// Internal projection of an accepted study. No external result ingestion.
import { patches } from "./thermal-foam.mjs";

const sum = numbers => numbers.reduce((a,b) => a+b,0);
const energyCheck = values => {
  if (!values.every(Number.isFinite)) throw Error("Incomplete room heat ledger.");
};

function refinement(previousJ,currentJ,durationS,limit) {
  const deltaJ = currentJ-previousJ;
  const fraction = Math.abs(deltaJ)/Math.max(0.05*durationS,Math.abs(currentJ));
  energyCheck([deltaJ,fraction]);
  return {deltaJ,fraction,limit,review:fraction>limit};
}

/** Derive the face and room accounts inside the trusted host, after all release checks.
 * A room-wide pass cannot resolve a local mesh warning. */
export function faceLedger(runs,originM,dimensionsM,limits) {
  const [coarse,fine,refined] = runs;
  if (runs.length !== 3 || runs.some(r => r.mode !== "two-way" || !r.steps.length ||
      r.steps.length !== refined.steps.length)) throw Error("Expected three complete room runs.");
  const intervals = refined.steps.map((step,i) => {
    const {stepId,durationS,air,envelope} = step;
    if (runs.some(r => r.steps[i].stepId !== stepId || r.steps[i].durationS !== durationS) ||
        !(durationS>0) || air.end-air.start !== durationS) throw Error("Room ledger intervals differ.");
    const faces = patches.map((patch,j) => {
      const f = envelope.faces[patch];
      const axis = Math.floor(j/2);
      const centreM = dimensionsM.map((span,d) => originM[d]+span*(axis === d ? j%2 : 0.5));
      if (!f.id || !(f.areaM2>0) || runs.some(r => {
        const other = r.steps[i].envelope.faces[patch];
        return other.id !== f.id || other.areaM2 !== f.areaM2;
      })) throw Error("Room ledger surfaces differ.");
      const coarseJ = coarse.steps[i].air.energyJ[patch], fineJ = fine.steps[i].air.energyJ[patch];
      const toAirJ = air.energyJ[patch], toSolidJ = f.toSolidW*durationS;
      const mesh = refinement(coarseJ,fineJ,durationS,limits.meshFraction);
      const time = refinement(fineJ,toAirJ,durationS,limits.timeFraction);
      const interfaceJ = toAirJ+toSolidJ;
      const meanToAirWm2 = toAirJ/(f.areaM2*durationS);
      energyCheck([...centreM,f.areaM2,f.temperatureK,meanToAirWm2,interfaceJ,f.toAirW]);
      if (f.coefficient !== 0 || f.nativeToAirW !== 0 || Math.abs(f.toAirW-toAirJ/durationS)>1e-6 ||
          Math.abs(interfaceJ)>durationS*1e-5) throw Error("Unverified surface convection replacement.");
      return {patch,id:f.id,centreM,areaM2:f.areaM2,temperatureK:f.temperatureK,
        toAirJ,toSolidJ,meanToAirWm2,interfaceJ,mesh,time,review:mesh.review || time.review};
    });
    const gainsJ = envelope.internalW*durationS;
    const wallInJ = sum(faces.map(f => Math.max(0,f.toAirJ)));
    const wallOutJ = sum(faces.map(f => Math.max(0,-f.toAirJ)));
    const storedJ = air.storageJ;
    const unexplainedJ = gainsJ+wallInJ-wallOutJ-storedJ;
    energyCheck([gainsJ,wallInJ,wallOutJ,storedJ,unexplainedJ,air.residualJ]);
    if (Math.abs(unexplainedJ+air.residualJ)>1e-5) throw Error("Room storage accounting changed.");
    return {stepId,startS:air.start,endS:air.end,gainsJ,wallInJ,wallOutJ,storedJ,unexplainedJ,faces};
  });
  const review = intervals.flatMap(row => row.faces.filter(f => f.review).map(f => ({
    stepId:row.stepId,patch:f.patch,id:f.id,mesh:f.mesh.review,time:f.time.review,
  })));
  return {intervals,review,warning:review.length
    ? "Review local heat sensitivity before using these faces. The room check is aggregate."
    : "Research window only. Local sensitivity checks do not validate placement."};
}
