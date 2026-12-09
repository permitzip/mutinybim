// SPDX-License-Identifier: Apache-2.0
import { building, defineScript, documents, equipment, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, {name:"Technical room sample",elevation:units.mm(0)});
    const pt = (x:number,y:number) => ({x:units.mm(x),y:units.mm(y)});
    const type = parts.part("Sample service cabinet", {type:"Plan-fit training",category:"mechanical_equipment"});
    type.box({length:units.mm(1000),width:units.mm(700),height:units.mm(850)});
    type.connector("front", {id:"in",label:"Inlet",shape:"rect",width:units.mm(300),height:units.mm(200),domain:"duct",systemKind:"return_air"});
    type.clearance({id:"service",name:"Sample service access",purpose:"service_access",face:"front",depth:units.mm(800)});
    const typeId = ctx.id("technical-unit");
    ctx.edit({type:"save_part_types",label:"Sample service cabinet",types:[{typeId,definition:type.build()}]});
    const unit = equipment.place(ctx, {level,type:typeId,mark:"TF-SAMPLE-01",at:pt(1500,1000),height:units.mm(0),rotationDeg:0});
    const generous = building.space(ctx,{level,number:"TF-A",name:"Wide alcove",outline:[pt(0,-500),pt(3200,-500),pt(3200,2400),pt(0,2400)]});
    const tight = building.space(ctx,{level,number:"TF-B",name:"Tight alcove",outline:[pt(0,-500),pt(2450,-500),pt(2450,2400),pt(0,2400)]});
    const sheet = documents.sheet(ctx,{number:"Q-992",name:"Sample technical room fit",titleBlock:"ansi_b_mutinybim"});
    const review = documents.technicalRoomFit(ctx,{equipmentId:unit.id,drawingBasisIds:[sheet],inletIds:["in"],clearanceIds:["service","headroom"],
      variants:[{name:"Wide option",regionId:generous},{name:"Tight option",regionId:tight}]});
    ctx.report("Technical room fit, plan evidence only",review);
    ctx.note({publicNote:"Created one synthetic equipment instance and two plan alternatives. This is not a fit approval."});
    ctx.label("Compare one fixed cabinet across two actual plan regions");
  },
});
