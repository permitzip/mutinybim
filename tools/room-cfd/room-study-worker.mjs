// SPDX-License-Identifier: Apache-2.0
// Run only as the trusted host's isolated child. One immutable snapshot per
// invocation. The host, which alone has access to the live head, revokes the
// process on cancellation, model change or lost access.
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { roomRequest } from "./room-request.mjs";
import { reviewedExchange, roomSnapshot } from "./reviewed-exchange.mjs";
import { roomSummary, viewerFile } from "./room-review.mjs";
import { planFromModel } from "./room-study-plan.mjs";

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
  if (record.status!=="complete") return {failed:true};
  if (record.result?.qualified!==true) {
    // Send only the bounded diagnostic. Solver logs can contain private case data.
    const limit = record.result?.timeStep?.stepLimit;
    return {failed:true,...(limit && {stepLimit:limit})};
  }
  if (record.fingerprint!==approval || roomSnapshot(plan,current).fingerprint!==approval) return {stale:true};
  return {field:viewerFile(record,model)};
}

if (!process.send) throw Error("The room worker requires the trusted editor host.");
// Do not leave native children running if the host is stopped during a solve.
// The Linux host starts this worker as the leader of a private process group.
process.on("disconnect",()=>process.kill(-process.pid,"SIGKILL"));
process.once("message", message=>{
  const reply = result=>process.send(result,()=>process.exit(0));
  work(message).then(reply,()=>reply({failed:true}));
});
