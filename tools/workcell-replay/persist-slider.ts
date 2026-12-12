import { defineScript, workcells, type StraightSliderAttachment } from "@permitzip/bim-script";

/** Only for installing/editing the synthetic demo. A later reader does not need this source. */
const attachment = {
  format:"mutiny.straight-slider.v1",
  parent:{partId:"guide",frame:"Rail"},
  childFrame:"Shoe",
  from:{name:"Home",travelMm:0},
  to:{name:"Transfer",travelMm:2000},
  parked:"Home",
} satisfies StraightSliderAttachment;

export default defineScript({
  kind:"layout",
  reads:{all:true},
  parameters: {
    action:{type:"choice",label:"Edit",choices:["install","width","parent","park","transfer","post-in","remove-frame"].map(value=>({value,label:value})),default:"install"},
    angle:{type:"number",label:"Bay rotation",default:0,min:-180,max:180},
  },
  run(ctx,{action,angle}) {
    if(action==="install") ctx.edit({type:"set_straight_slider",childId:"shuttle",attachment});
    if(action==="width")ctx.edit({type:"set_parameters",id:"shuttle-type",scope:"type",values:{width:600}});
    if(action==="parent") {
      // Deliberately move the rail 200 mm upstream parallel to its bay axis.
      const q=angle*Math.PI/180;
      ctx.edit({type:"move_elements",ids:["guide"],delta:{x:-200*Math.cos(q),y:-200*Math.sin(q)}});
    }
    if(action==="park" || action==="transfer") ctx.edit({type:"park_straight_slider",childId:"shuttle",...(action==="transfer"?{at:"Transfer"}:{})});
    if(action==="post-in"){
      const q=angle*Math.PI/180;
      ctx.edit({type:"move_elements",ids:["post"],delta:{x:450*Math.sin(q),y:-450*Math.cos(q)}});
    }
    if(action==="remove-frame") {
      const noFrame={ familyName:"Replacement",typeName:"No named frame",category:"generic" as const,
        source:{kind:"script" as const},typeParams:[],instanceParams:[],typeValues:{},connectors:[],tagFields:[],
        geometry:[{kind:"box" as const,center:[0,0,0] as [number,number,number],size:[100,600,100] as [number,number,number]}],
        symbol:[{kind:"rect" as const,center:[0,0] as [number,number],size:[100,600] as [number,number]}] };
      ctx.edit({type:"set_part_type",partIds:["shuttle"],typeId:"shuttle-no-frame",partType:noFrame});
    }
    ctx.label(`Native saved slider / ${action}`);
    ctx.report("saved slider",workcells.checkSavedSlide(ctx,"shuttle"));
  },
});
