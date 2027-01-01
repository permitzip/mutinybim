// SPDX-License-Identifier: Apache-2.0
/** Two synthetic wet systems, one of them unfinished, each answered on its own row. Run once on a scratch copy. */
import { building, defineScript, documents, parts, plumbing, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const levelId = ctx.model.levels()[0]?.id ?? building.level(ctx, { name:"Level 1", elevation:units.mm(0) });
    const x = 331000;
    for (const [key,y] of [["north",289000],["south",292000]] as const) {
      const system = {id:"ex-fp616-"+key,name:"Synthetic "+key+" system",kind:"fire_protection_wet"} as const;
      const id = "S616-"+key, main = "s616-"+key;
      ctx.edit({type:"route_run",levelId,domain:"pipe",system,elevationMm:2500,
        size:{shape:"pipe",nominalMm:25.4,material:"black_steel",spec:"sch40"},
        idPrefix:main,points:[{x,y},{x:x+5000,y}]});
      const head = parts.part("FP-616 sprinkler",{category:"pipe_accessory",type:id});
      head.cylinder({diameter:units.mm(40),height:units.mm(50)});
      head.connectorAt({id:"inlet",label:"Inlet",domain:"pipe",systemKind:system.kind,shape:"round",diameter:units.in(1),
        at:[units.mm(0),units.mm(0),units.mm(50)],facing:[-1,0,0],flowDirection:"in",role:"load"});
      const partType = parts.fpDeviceType(head.build(),"sprinkler",
        units.of("k_factor",5.6,"gpm/psi^0.5"),units.of("pressure",10,"psi"));
      ctx.edit({type:"place_part",partId:id,typeId:id+"-type",mark:id,partType,levelId,
        position:{x:x+5000,y},offsetMm:2450,discipline:"fire_protection"});
      ctx.edit({type:"connect_runs",a:{elementId:main+"-s1",port:"end"},b:{elementId:id,port:"inlet"}});
      // The south pipes have no Hazen-Williams C yet, so that system refuses. It doesn't borrow the north's.
      if (key === "north") ctx.edit({type:"set_system_design",systemId:system.id,
        design:{pipe:{hazenC:120,frictionMethod:"hazen_williams"}}});
    }
    const result = plumbing.wetSystems(ctx,{systemIds:["ex-fp616-north","ex-fp616-south"]});
    ctx.report("Wet systems",{snapshot:result.snapshotDigest,rows:result.rows.map(({systemId,report,refused}) =>
      report ? {systemId,entryPsi:report.entryPsi,flowGpm:report.totalGpm} : {systemId,refused})});
    const sheet = documents.sheet(ctx,{id:"sheet-fp616",number:"FP-616",name:"WET SYSTEMS",
      titleBlock:"ansi_b_mutinybim",discipline:"fire_protection",group:"Fire protection"});
    const view = documents.formSchedule(ctx,{kind:"fire_protection.wet_systems"});
    documents.place(ctx,sheet,view,{x:units.mm(165),y:units.mm(100)},1,"none");
    ctx.note({publicNote:"Synthetic systems only. Each is solved alone and nothing is added up."});
  },
});
