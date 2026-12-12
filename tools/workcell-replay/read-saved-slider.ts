import { defineScript, workcells } from "@permitzip/bim-script";

// Generic reader: the caller only names the child's element ID. There is no
// hardcoded guide, frame, pose, travel, or geometry in this source.
export default defineScript({
  kind:"layout",
  reads:{all:true},
  parameters:{child:{type:"text",label:"Saved slider child element ID"}},
  run(ctx,{child}) { ctx.report("saved slider",workcells.checkSavedSlide(ctx,child)); },
});
