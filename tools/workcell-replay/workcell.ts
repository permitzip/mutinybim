import { defineScript, parts, units, workcells, type StraightSlider } from "@permitzip/bim-script";

/** Portable synthetic fixture. The relation remains part of this script,
 * while frame definitions and the parked parts persist in the normal model. */
export const transfer = {
  format: "mutiny.straight-slider.v1",
  parent: { partId: "guide", frame: "Rail" },
  child: { partId: "shuttle", frame: "Shoe" },
  from: { name: "Home", travelMm: 0 },
  to: { name: "Transfer", travelMm: units.in_(units.m(2), "mm") },
} satisfies StraightSlider;

type BoxDefinition = ReturnType<ReturnType<typeof parts.part>["build"]>;

function plate(name: string, widthMm: number, x: number, z: number, frame?: {name: string; at: NonNullable<BoxDefinition["datumFrames"]>[number]["originMm"]}): BoxDefinition {
  const builder = parts.part("Synthetic transfer cell", { type: name, category: "generic" });
  const width = builder.param("width", { label: "Width along transfer", value: units.mm(widthMm) });
  builder.planSymbol([{ kind: "rect", center: [0,0], size: [x, width] }]);
  if (frame) builder.datumFrame({ name:frame.name, at:frame.at, yawDeg:90 });
  return { ...builder.draft(), geometry: [{ kind: "box", center: [0,0,0], size: [x, width, z] }] };
}

const rail = plate("Rail base", 4500, 200, 100, { name: "Rail", at: [0,100,300] });
const shuttle = plate("Native shuttle", 400, 100, 100, { name: "Shoe", at: [0,{ formula: "-width / 2" },20] });
const vendor = plate("Vendor slide stand-in (authored box)", 500, 140, 100, { name: "Shoe", at: [0,{ formula: "-width / 2 + 30" },20] });
const unmatched = plate("Unmatched replacement", 500, 140, 100, { name: "OtherShoe", at: [0,-220,20] });
const post = plate("Temporary obstacle", 120, 80, 200);

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {
    action: { type: "choice", label: "Phase", choices: ["author","check","post-in","post-out","width","vendor","no-frame","park-transfer","park-home","home-only","transfer-only","reverse"].map(value => ({ value, label:value })), default: "check" },
    angle: { type: "number", label: "Bay rotation in degrees", default: 0, min: -180, max: 180 },
  },
  run(ctx, { action, angle }) {
    const a = angle * Math.PI/180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const vector = (x: number, y: number) => ({ x: x*c-y*s, y: x*s+y*c });
    const xy = (x: number, y: number) => { const q = vector(x,y); return { x: 1700+q.x, y: 2300+q.y }; };
    if (action === "author") {
      ctx.edit({ type:"create_level", levelId:"bay-deck", name:"Bay deck", elevationMm:0 });
      ctx.edit({ type:"create_level", levelId:"bay-layout", name:"Equipment datum", elevationMm:4000 });
      ctx.edit({ type:"create_element", elementId:"deck", kind:"slab", levelId:"bay-deck",
        placement:{ kind:"area", outline:[xy(-900,-1200),xy(3800,-1200),xy(3800,1200),xy(-900,1200)] }, size:{ thicknessMm:120 } });
      ctx.edit({ type:"create_element", elementId:"side-wall", kind:"wall", levelId:"bay-deck",
        placement:{ kind:"line", start:xy(-900,1000), end:xy(3800,1000) }, size:{ heightMm:2500, thicknessMm:150 } });
      ctx.edit({ type:"place_part", partId:"guide", typeId:"guide-type", partType:rail,
        levelId:"bay-deck", position:xy(0,0), offsetMm:100, rotationDeg: angle-90, mark:"RAIL-1" });
      // Intentionally place the unconnected slide off-guide, on a different
      // model level, with a different yaw. Resolve and stage its true Home.
      ctx.edit({ type:"place_part", partId:"shuttle", typeId:"shuttle-type", partType:shuttle,
        levelId:"bay-layout", position:xy(180,160), offsetMm:-3620, rotationDeg:angle+43, mark:"SHUTTLE-1" });
      ctx.edit({ type:"place_part", partId:"post", typeId:"post-type", partType:post,
        levelId:"bay-deck", position:xy(1700,450), offsetMm:380, rotationDeg:angle-90, mark:"POST-1" });
      workcells.placeSlide(ctx, transfer, "Home");
    }
    if (action === "post-in" || action === "post-out") {
      ctx.edit({ type:"move_elements", ids:["post"], delta:vector(0,action === "post-in" ? -450 : 450) });
    }
    if (action === "width") {
      ctx.edit({ type:"set_parameters", id:"shuttle-type", scope:"type", values:{ width:600 } });
      workcells.placeSlide(ctx, transfer, "Home");
    }
    if (action === "vendor" || action === "no-frame") {
      ctx.edit({ type:"set_part_type", typeId:action, partType:action === "vendor" ? vendor : unmatched, partIds:["shuttle"] });
      workcells.placeSlide(ctx, transfer, "Home");
    }
    if (action === "park-transfer" || action === "park-home") {
      workcells.placeSlide(ctx, transfer, action === "park-transfer" ? "Transfer" : "Home");
    }
    const spec = action === "home-only" ? { ...transfer, to: { ...transfer.to, travelMm:0 } }
      : action === "transfer-only" ? { ...transfer, from: { ...transfer.from, travelMm:2000 } }
      : action === "reverse" ? { ...transfer, from:transfer.to, to:transfer.from } : transfer;
    ctx.label(`Synthetic transfer cell / ${action}`);
    ctx.report("slide", workcells.checkSlide(ctx, spec));
  },
});
