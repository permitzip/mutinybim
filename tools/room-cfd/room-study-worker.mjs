// SPDX-License-Identifier: Apache-2.0
// Run only as the trusted host's isolated child. One immutable snapshot per
// invocation. The host, which alone has access to the live head, revokes the
// process on cancellation, model change or lost access.
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { roomRequest } from "./room-request.mjs";
import { reviewedExchange, roomSnapshot } from "./reviewed-exchange.mjs";
import { roomSummary, viewerFile } from "./room-review.mjs";
import { planFromModel } from "./room-study-plan.mjs";

// Use the same maximum as roomConverged across all approved intervals.
// Keep the raw solver diagnostics private.
function peakFraction(rows,spec) {
  if (rows.length!==spec.intervals) throw Error("Incomplete refinement.");
  return Math.max(...rows.map(row=>{
    const values = [row.heatFraction,row.terminalFraction,row.hvacFraction];
    if (spec.withOpenings) values.push(row.openingFraction);
    if (!values.every(v=>Number.isFinite(v) && v>=0)) throw Error("Invalid refinement.");
    return Math.max(...values);
  }));
}

async function work({model,intent,approval,openings}) {
  installFirstPartyAddOns();
  const plan = roomRequest.parse(await planFromModel(model,intent));
  if (plan.modelId!==model.modelId || plan.revision!==model.revision || !plan.spec.withModelHVAC ||
      plan.spec.spaceId!==intent.spaceId || !plan.spec.playbackFrames) throw Error("Check plan.");
  if (plan.spec.withOpenings && openings===undefined) return {needsOpenings:true};
  const current = () => ({model,...(openings!==undefined && {openings})});
  if (approval===undefined) return {summary:roomSummary(roomSnapshot(plan,current))};
  const job = reviewedExchange(plan,{current,review:()=>approval});
  const record = await job.done;
  if (record.status==="declined" || record.status==="stale") return {stale:true};
  if (record.status!=="complete" || record.result?.qualified!==true) {
    // Solver messages and even unsuccessful partial results can contain
    // private case data. Send only the reviewed count or a known category.
    const limit = record.result?.timeStep?.stepLimit;
    const failureCode = record.failureCode ?? record.result?.failureCode;
    if (limit) return {failed:true,stepLimit:{minimum:limit.minimum,ceiling:limit.ceiling}};
    if (["study-timeout","interval-timeout","trial-limit","refinement"].includes(failureCode)) {
      return {failed:true,failureCode};
    }
    return {failed:true};
  }
  if (record.fingerprint!==approval || roomSnapshot(plan,current).fingerprint!==approval) return {stale:true};
  const {peakCo,airDifferenceK,mesh,time} = record.result.diagnostics;
  const checks = {peakCo,airDifferenceK,meshFraction:peakFraction(mesh,plan.spec),timeFraction:peakFraction(time,plan.spec)};
  return {field:viewerFile(record,model),checks};
}

if (!process.send) throw Error("The room worker requires the trusted editor host.");
// Do not leave native children running if the host is stopped during a solve.
// The Linux host starts this worker as the leader of a private process group.
process.on("disconnect",()=>process.kill(-process.pid,"SIGKILL"));
process.once("message", message=>{
  const reply = result=>process.send(result,()=>process.exit(0));
  work(message).then(reply,()=>reply({failed:true}));
});
