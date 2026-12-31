// SPDX-License-Identifier: Apache-2.0
import { referenceFlowM3s } from "./reference-air.mjs";
import { jetAtFlow, liveJetSpec, compileJets, jetComparison } from "./jet-profile.mjs";
import { inletTurbulence, jetRans } from "./jet-rans.mjs";
import { patches } from "./room-faces.mjs";
import { operatingPorts } from "./terminal-ports.mjs";

// Always start with the nominal, normal velocities. Re-scaling an already
// density-corrected vector would carry the last trial's temperature forward.
export function prepareJets(jets, nominal, widths, initialK, model) {
  if (!jets?.[0]?.outlets?.[0]?.operatingPoints) return compileJets(jets,nominal,widths,initialK,model);
  const table = liveJetSpec.parse(jets);
  const supply = nominal.find(p => p.kind==="supply");
  if (!supply || nominal.length!==2 || !nominal.some(p => p.kind==="return")) {
    throw Error("Match one live jet to a supply and a return.");
  }
  const rated = compileJets(jetAtFlow(table,supply.flowM3s).jets,nominal,widths,initialK,model);
  function operate(hvac) {
    if (hvac===undefined) throw Error("Supply a live operating point for every jet trial.");
    const ports = operatingPorts(nominal,hvac);
    const flowM3s = ports[0].flowM3s;
    if (flowM3s===0) {
      const rans = jetRans({supplies:ports.filter(p => p.kind==="supply"),walls:patches,
        returns:ports.filter(p => p.kind==="return").map(p => p.name)});
      return {ports,rans,compare:() => ({model:"realizableKE",flowM3s,state:"off",results:[],passed:null})};
    }
    const {jets:current,bracketM3s} = jetAtFlow(table,flowM3s);
    const active = compileJets(current,ports,widths,initialK);
    const inlet = active.ports.find(p => p.jet);
    return {...active,compare:velocities => ({
      ...jetComparison(active.ports,velocities),state:"on",flowM3s,bracketM3s,
      turbulenceIntensity:inlet.turbulenceIntensity,lengthScaleM:inlet.lengthScaleM,...inletTurbulence(inlet),
    })};
  }
  return {...rated,operate};
}

// All active intervals must match on each refinement. An off interval is
// evidence of zero transport only. It cannot qualify an inactive study.
export function liveJetChecks(runs) {
  return runs.map(({steps}) => {
    const intervals = steps.map(({stepId,air,appliedHVAC}) => {
      const report = air.jetValidation;
      const flowM3s = referenceFlowM3s(appliedHVAC.massFlowKgS);
      const passed = report?.flowM3s===flowM3s && (flowM3s===0
        ? report.state==="off" && report.passed===null
        : report.state==="on" && report.passed===true);
      return {stepId,report,passed};
    });
    return {intervals,passed:intervals.every(i => i.passed) && intervals.some(i => i.report.state==="on")};
  });
}
