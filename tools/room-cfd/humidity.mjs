// SPDX-License-Identifier: Apache-2.0
// The EnergyPlus zone is the moisture control volume. The dry OpenFOAM
// solver supplies measured aperture masses, never a synthetic RH field.
import { DENSITY_KG_M3, SPECIFIC_HEAT_J_KG_K } from "./reference-air.mjs";
import { z } from "zod";
import { psychrometricState } from "../../packages/bim-pack-mechanical/src/calc/psychrometrics/engine.ts";

const ratio = z.number().positive().max(0.2);
const rate = z.number().min(-1e6).max(1e6);
const mass = z.number().nonnegative().max(3.6e7);
export const humidityReport = z.looseObject({
  humidityRatio:ratio,relativeHumidityPct:z.number().positive().lt(100),
  pressurePa:z.number().min(30000).max(120000),outdoorHumidityRatio:ratio,
  openingLatentW:rate,internalLatentW:rate,mechanicalWaterKgS:z.number().min(-2000).max(2000),
  systemSteps:z.int().min(1).max(60),
  airLoops:z.array(z.looseObject({
    handlerId:z.string().min(1).max(128),dryKg:mass,supplyWaterKg:mass,returnWaterKg:mass,
  })).min(1).max(4),
});

// EnergyPlus 26.1 PsyCpAirFnW, in J/(kg dry air K). Use the first
// unmodified zone endpoint so every grid and retry has the same reference.
export function roomSpecificHeat(parent,withHumidity) {
  const first = parent?.steps?.[0]?.humidity;
  if (!withHumidity) {
    if (first!==undefined) throw Error("Unexpected humidity in a dry room study.");
    return SPECIFIC_HEAT_J_KG_K;
  }
  const report = humidityReport.safeParse(first);
  if (!report.success) throw Error("Check the first native zone humidity measurement.");
  return 1004.84+1858.95*Math.max(1e-5,report.data.humidityRatio);
}

export function reviewHumidity(spec,liveHVAC,openings) {
  if (!spec.withHumidity) return;
  if (!spec.withAirLoops || !spec.withModelHVAC || !liveHVAC?.airLoops?.length ||
      openings?.some(o=>o.adjacency?.kind!=="outside")) {
    throw Error("Zone humidity requires detailed model air loops and exterior openings only.");
  }
  return "One well-mixed EnergyPlus zone. Check weather or design-day moisture, latent gains and supply conditions. "+
    "CFD fixes specific heat across all intervals and grids using the zone humidity ratio at the end of the first native EnergyPlus interval. "+
    "Exterior openings use site humidity and measured dry-air transfer. No spatial humidity, condensation or moisture buoyancy.";
}

const state = (temperatureK,humidityRatioKgPerKg,barometricPressurePa) =>
  psychrometricState({dryBulbC:temperatureK-273.15,humidityRatioKgPerKg,barometricPressurePa});

// EnergyPlus uses vapor enthalpy (PsyHgAirFnWTdb) in its zone moisture
// equation, J / kg of water, consistent with the mechanical equipment.
const vaporJkg = airK=>2500940+1858.95*(airK-273.15);
const zoneWaterKg = (loop,h)=>loop.supplyWaterKg-loop.dryKg*h.humidityRatio;

export function checkHumidity(step,expected) {
  if (expected===undefined && step.humidity===undefined) return;
  const h = humidityReport.parse(step.humidity);
  if (expected===undefined || (h.openingLatentW!==0 && step.openingW===undefined) ||
      !(Math.abs(h.openingLatentW-(expected ?? 0))<1e-6) ||
      h.systemSteps!==step.hvac?.systemSteps || h.airLoops.length!==step.hvac?.airLoops?.length) {
    throw Error("Unconfirmed zone moisture source or clock.");
  }
  const zone = state(step.airK,h.humidityRatio,h.pressurePa);
  if (zone.saturated || Math.abs(zone.relativeHumidity*100-h.relativeHumidityPct)>0.1 ||
      [...Object.values(step.faces),...(step.solar?.windows ?? [])].some(face=>!(face.temperatureK>zone.dewPointC+273.15))) {
    throw Error("Check zone humidity, pressure and surface condensation risk.");
  }
  let net = 0;
  for (const [i,r] of h.airLoops.entries()) {
    const b = step.hvac.airLoops[i];
    if (r.handlerId!==b.handlerId || !(Math.abs(r.dryKg-b.massFlowKgS*step.durationS)<1e-6) ||
        Math.max(r.supplyWaterKg,r.returnWaterKg)>0.2*r.dryKg+1e-8) {
      throw Error("Check moisture transport on each serving air handler.");
    }
    net += zoneWaterKg(r,h);
  }
  if (!(Math.abs(net/step.durationS-h.mechanicalWaterKgS)<1e-10)) throw Error("Inconsistent mechanical moisture.");
}

// Positive recorded mass leaves the room. Inflow and outflow can coexist
// on one aperture. Never count the mechanical intake as a second source.
export function openingLatentW(air,envelope,durationS) {
  const h = envelope.humidity;
  const records = air.ventilation.records.filter(r=>r.kind==="opening");
  const ports = air.openings?.ports ?? [];
  if (ports.length!==records.length || new Set(ports.map(p=>p.id)).size!==ports.length ||
      !(durationS>0 && Number.isFinite(durationS))) throw Error("Check the opening moisture meter.");
  let dryKg = 0, waterKg = 0;
  for (const [i,p] of ports.entries()) {
    const r = records[i];
    const expected = -p.intoRoomM3s*DENSITY_KG_M3*durationS;
    if (r.id!==p.id || !(Math.abs(r.massKg-expected)<=Math.max(1e-9*durationS,1e-4*Math.abs(expected)))) {
      throw Error("Opening moisture must follow each measured band.");
    }
    dryKg += r.massKg;
    if (r.massKg<0 && state(p.temperatureK,h.outdoorHumidityRatio,h.pressurePa).saturated) {
      throw Error("Check weather humidity against the entering air temperature.");
    }
    waterKg -= r.massKg*(r.massKg<0 ? h.outdoorHumidityRatio : h.humidityRatio);
  }
  if (!(Math.abs(dryKg)<=1e-6*durationS)) throw Error("Unbalanced opening moisture.");
  return rate.parse(waterKg/durationS*vaporJkg(envelope.airK));
}

// Default third-order EnergyPlus zone balance. Subtract two replays with
// the same accepted history to eliminate all three inaccessible warmup
// states. Use each replay's temperature, density and native HVAC delivery.
export function checkMoistureResponse(predictor,envelope,volumeM3,accepted=[]) {
  const dt = envelope.durationS;
  const prior = accepted.slice(-3);
  if (!(volumeM3>0 && Number.isFinite(volumeM3)) || !(dt>0 && Number.isFinite(dt)) ||
      predictor.durationS!==dt ||
      predictor.index!==envelope.index || predictor.environment!==envelope.environment ||
      predictor.humidity.systemSteps!==1 || envelope.humidity.systemSteps!==1 ||
      prior.some((s,i)=>s.durationS!==dt || s.environment!==envelope.environment ||
        s.index!==envelope.index-prior.length+i || s.humidity?.systemSteps!==1)) {
    throw Error("Use the same zone clock and one HVAC step per moisture interval.");
  }
  function source(step) {
    const h = step.humidity;
    const kg = volumeM3*state(step.airK,h.humidityRatio,h.pressurePa).dryAirDensityKgPerM3;
    const hg = vaporJkg(step.airK);
    const net = h.mechanicalWaterKgS+(h.internalLatentW+h.openingLatentW)/hg;
    const gross = Math.abs(h.mechanicalWaterKgS)+(Math.abs(h.internalLatentW)+Math.abs(h.openingLatentW))/hg;
    const rate = net/kg, tolerance = Math.max(0.05/hg,0.01*gross)/kg;
    // From interval four onward we can also check the absolute third-order
    // balance. Subtraction alone hides a bias shared by both replays.
    if (prior.length===3) {
      const [oldest,middle,last] = prior.map(s=>s.humidity.humidityRatio);
      const stored = (11*h.humidityRatio-18*last+9*middle-2*oldest)/(6*dt);
      if (!(Math.abs(stored-rate)<=tolerance)) throw Error("Check absolute zone moisture storage.");
    }
    return {rate,tolerance};
  }
  const before = source(predictor), after = source(envelope);
  const change = (envelope.humidity.humidityRatio-predictor.humidity.humidityRatio)*11/(6*dt);
  if (!(Math.abs(change-(after.rate-before.rate))<=Math.max(before.tolerance,after.tolerance))) {
    throw Error("Check the zone moisture storage and measured water transfer.");
  }
}

export function humiditySensitivity(a,b) {
  return humidityDifferences(a,b).fraction;
}

// Keep the limiting physical quantity and both signed readings available
// for a private diagnostic without exporting handler or model identities.
export function humidityDifferences(a,b) {
  if (!a.humidity && !b.humidity) return {fraction:0};
  const x = humidityReport.parse(a.humidity), y = humidityReport.parse(b.humidity);
  if (x.airLoops.length!==y.airLoops.length || a.durationS!==b.durationS ||
      !(b.durationS>0 && Number.isFinite(b.durationS))) throw Error("Moisture paths changed.");
  let peak = {fraction:0};
  const compare = (quantity,first,refined,min)=>{
    const fraction = Math.abs(first-refined)/Math.max(min,Math.abs(refined));
    if (!Number.isFinite(fraction)) throw Error("Invalid moisture comparison.");
    if (fraction>peak.fraction) peak = {fraction,quantity,first,refined};
  };
  const floor = 0.05/vaporJkg(b.airK);
  compare("humidityRatio",x.humidityRatio,y.humidityRatio,1e-5);
  compare("relativeHumidityPct",x.relativeHumidityPct,y.relativeHumidityPct,0.1);
  compare("openingLatentW",x.openingLatentW,y.openingLatentW,0.05);
  compare("internalLatentW",x.internalLatentW,y.internalLatentW,0.05);
  compare("mechanicalWaterKgS",x.mechanicalWaterKgS,y.mechanicalWaterKgS,floor);
  for (const [i,r] of x.airLoops.entries()) {
    const s = y.airLoops[i];
    if (r.handlerId!==s.handlerId) throw Error("Moisture paths changed.");
    for (const k of ["supplyWaterKg","returnWaterKg"]) compare(k,r[k],s[k],floor*b.durationS);
    // Check each signed contribution before opposite shifts can cancel.
    compare("handlerWaterKgS",zoneWaterKg(r,x)/a.durationS,zoneWaterKg(s,y)/b.durationS,floor);
  }
  return peak;
}

export function humiditySummary(steps) {
  if (!steps.length) throw Error("Missing zone moisture intervals.");
  const rows = steps.map(({envelope:s})=>{
    const h = humidityReport.parse(s.humidity);
    return {rh:h.relativeHumidityPct,dewK:state(s.airK,h.humidityRatio,h.pressurePa).dewPointC+273.15};
  });
  return {minRelativeHumidityPct:Math.min(...rows.map(r=>r.rh)),maxRelativeHumidityPct:Math.max(...rows.map(r=>r.rh)),
    maxDewPointK:Math.max(...rows.map(r=>r.dewK))};
}
