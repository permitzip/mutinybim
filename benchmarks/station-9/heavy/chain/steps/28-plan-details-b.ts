// Generated from the Station 9 tender reads; the generator is not part of this folder. Do not edit by hand.
import { defineScript } from "@permitzip/bim-script";

const DETAILS = [
  [
    "wall",
    "wall-5f0940cf35bab6ec-1",
    "Ran: A801-R0/2,2.1 vestibule 100: 300 mm spandrel bays with composite metal inserts, flush finish behind spandrel. A802-R0/1,2,6 at SW grid 2: 300 mm grid to exterior glazing/cladding line; 125 mm between sheathing and cladding support line."
  ],
  [
    "wall",
    "wall-36dd037fc6c2d9ec-1",
    "Ran: A801-R0/2 at vestibule 100, grid C: 300 mm across the south return and aligned spandrel edges."
  ],
  [
    "opening",
    "s9ac-win-L1-GV017",
    "Ran: A802-R0/1,6, west curtainwall at grid B: 300 mm grid 2 to exterior line. Rigid insulation in pocket, spray foam, rod and caulk, AVB sealed over metal transition into pocket, with drywall edge trim."
  ],
  [
    "opening",
    "s9ac-win-L1-GH007",
    "Ran: A101-R0 calls 1/A804 at sleep 114A. A804-R0/1,1.1: approx. 610 mm between exterior panel seams; 25 mm jamb flashing return. Rigid insulation and sealed metal AVB transition extend into pocket."
  ],
  [
    "wall",
    "wall-1597968468174e86-1",
    "Ran: A804-R0/4,6 at vestibule 116 and NE corner: 285 mm from CMU end to grid 9 at the wrapped column; 16 mm Type X on strapping and mineral wool safing. Curtainwall clips concealed."
  ],
  [
    "opening",
    "door-7bea859e912b0df7",
    "Ran: A804-R0/4 vestibule 116: jamb pocket has wood blocking at girt, sealed metal AVB transition into glazing pocket and concealed clips to column. Adjacent 285 mm column offset is recorded on the host wall."
  ],
  [
    "opening",
    "door-939a29cebdc55e4b",
    "Ran: A802-R0/4 west end, A803-R0/5 east pier, A503-R1/3.2 typical head: 4.5 mm minimum steel at jamb/head; lap and seal AVB transition to frame and steel. Head opening underside 4267 mm AFF."
  ],
  [
    "opening",
    "door-9807dbec2824bbd4",
    "Ran: A803-R0/5 shared pier: 500 mm between frame reference lines, approx. 335 mm grid B to outer CMP face. A803-R0/5 and A503-R1/3.2: 4.5 mm min jamb/head steel and AVB transition onto factory door frame."
  ],
  [
    "opening",
    "door-73fa158630205abd",
    "Ran: A803-R0/5 shared pier: 500 mm between frame reference lines, approx. 335 mm grid B to outer CMP face. A803-R0/5 and A503-R1/3.2: 4.5 mm min jamb/head steel and AVB transition onto factory door frame."
  ],
  [
    "opening",
    "door-631a10198efbc913",
    "Ran: A803-R0/5 shared pier: 500 mm between frame reference lines, approx. 335 mm grid B to outer CMP face. A803-R0/5 and A503-R1/3.2: 4.5 mm min jamb/head steel and AVB transition onto factory door frame."
  ],
  [
    "opening",
    "door-05346e361c3c44c0",
    "Ran: A803-R0/3 east end: 250 mm from frame reference line to masonry face, 13 mm typical CMP joint. A803-R0/5 shared pier and A503-R1/3.2 head: 4.5 mm min steel; seal AVB transition onto frame and steel."
  ]
] as const;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening"] },
  parameters: {},
  run(ctx) {
    ctx.label("Station 9 A801–A804 plan detail values");
    for (const [kind, id, detail] of DETAILS) {
      const element = ctx.model.find(id) as { kind: string; values?: Record<string, unknown> } | undefined;
      if (element?.kind !== kind) throw new Error("Plan detail target differs for " + id);
      if (element.values?.["station9.plan_detail"] !== detail) {
        ctx.edit({ type: "set_element_values", elementIds: [id], values: { "station9.plan_detail": detail } });
      }
    }
    ctx.report("Station 9 A801–A804 plan detail values", { reviewed: DETAILS.length });
  },
});
