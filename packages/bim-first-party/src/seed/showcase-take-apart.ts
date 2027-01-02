// SPDX-License-Identifier: Apache-2.0
import { partDefinition, stagedIsoViewCommands, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { INSTALL_SEQUENCE_SHEET_ID, installSequenceSheetOptions, installStepPictures, type InstallSequenceInput } from "@permitzip/bim-kernel/calc-sheets";

const sheetId = "sheet-m740-take-apart";
/** A sample, so the building's own schedules leave it out. */
export const TAKE_APART_GROUP = "group-m740-skid";
const at = (x: number, y: number) => ({ x: 120_000 + x, y: 620_000 + y });

/** From the middle of the skid, and up from the floor, in mm. */
type Box = readonly [x0: number, x1: number, y0: number, y1: number, z0: number, z1: number];
const FRAME = "showcase-skid-frame";
const PIECES: Readonly<Record<string, { readonly name: string; readonly boxes: readonly Box[]; readonly on?: string }>> = {
  [FRAME]: { name: "Frame", boxes: [[-1200, 1200, -600, 600, 0, 150]] },
  "showcase-skid-pump-plinth": { name: "Casing plinth", boxes: [[-800, -250, -250, 250, 150, 250]], on: FRAME },
  "showcase-skid-motor-plinth": { name: "Motor plinth", boxes: [[150, 700, -250, 250, 150, 250]], on: FRAME },
  "showcase-skid-pump": { name: "Impeller casing", boxes: [[-780, -260, -200, 200, 250, 650]] },
  "showcase-skid-motor": { name: "Motor", boxes: [[160, 680, -200, 200, 250, 600]] },
  "showcase-skid-bearing": { name: "Bearing stand", boxes: [[-200, 100, -120, 120, 150, 500]] },
  "showcase-skid-guard": { name: "Shaft guard", boxes: [[-240, 140, -200, -180, 150, 560], [-240, 140, 180, 200, 150, 560], [-240, 140, -180, 180, 540, 560]] },
  "showcase-skid-tray": { name: "Strainer tray", boxes: [[-1150, -850, -200, 200, 150, 180]], on: FRAME },
  "showcase-skid-cartridge": { name: "Strainer cartridge", boxes: [[-1130, -880, -150, 150, 180, 480]] },
  "showcase-skid-hood": { name: "Strainer hood", boxes: [[-1150, -850, -200, -180, 180, 500], [-1150, -850, 180, 200, 180, 500], [-870, -850, -180, 180, 180, 500], [-1150, -850, -200, 200, 500, 520]] },
  "showcase-skid-valve": { name: "Valve", boxes: [[-620, -420, -100, 100, 650, 950]] },
  "showcase-skid-actuator": { name: "Valve actuator", boxes: [[-600, -440, -80, 80, 950, 1150]] },
  "showcase-skid-cover": { name: "Cover", boxes: [[-840, -820, -420, 420, 150, 1230], [740, 760, -420, 420, 150, 1230], [-820, 740, -420, -400, 150, 1230], [-820, 740, 400, 420, 150, 1230], [-840, 760, -420, 420, 1230, 1250]], on: FRAME },
  "showcase-skid-controller": { name: "Motor controller", boxes: [[0, 400, -150, 150, 1250, 1650]] },
};

/** What `checks.takeApart` says comes off, by round. This package runs no checks, so bim-script's showcase-take-apart test asks for real. */
const off = ([["cartridge", 1, "-x"], ["controller", 1, "up"], ["hood", 1, "up"], ["cover", 2, "up"], ["tray", 2, "up"], ["actuator", 3, "up"], ["guard", 3, "up"], ["motor", 3, "up"],
  ["bearing", 4, "up"], ["motor-plinth", 4, "up"], ["valve", 4, "up"], ["pump", 5, "up"], ["pump-plinth", 6, "up"], ["frame", 7, "up"]] as const)
  .map(([id, round, direction]) => ({ partId: `showcase-skid-${id}`, round, direction }));
const nameOf = (id: string) => PIECES[id]?.name ?? id;
const inRound = (round: number) => off.filter((p) => p.round === round);
/** Short, so each fits under its own picture. */
const TITLES = ["Set the frame", "Set the casing plinth", "Set the impeller casing", "Valve, bearing, plinth", "Motor, guard, actuator", "Cover and strainer tray", "Controller and strainer"];
/** Three across beside the parts table, filling the sheet. The note takes the two cells after step 7. */
const PICTURES = { x: 185, y: 20, width: 203, height: 188, columns: 3 };
const PICTURE_SCALE = 18;
/** Close round the skid: 2,400 by 1,200 and 1,650 high. */
const CROP = { center: { ...at(0, 0), z: 825 }, halfSize: { x: 1250, y: 650, z: 850 }, rotationDeg: 0 };
/** One step for each round, last off first in. */
const steps: InstallSequenceInput = {
  assembly: "Pump skid",
  members: off.map((p) => p.partId),
  steps: TITLES.map((title, i) => {
    const pieces = inRound(TITLES.length - i), sideways = pieces.filter((p) => p.direction !== "up");
    return { title, elements: pieces.map((p) => p.partId), note: [pieces.length > 1 ? "In any order, each straight down" : "Straight down", ...sideways.map((p) => `but the ${nameOf(p.partId).toLowerCase()} straight in from ${p.direction}`)].join(", ") + "." };
  }),
};
export const SHOWCASE_SKID = {
  off, steps, floor: "showcase-skid-floor", link: "showcase-skid-motor-control",
  controller: "showcase-skid-controller", motor: "showcase-skid-motor", cover: "showcase-skid-cover",
} as const;

/** Named as a study, not as equipment: M-305 lists any family or piece called "pump" beside the real units, and these are boxes. */
function pieceType(typeName: string, solids: readonly Box[]): PartTypeDefinition {
  const boxes = solids.map(([x0, x1, y0, y1, z0, z1]) => ({ center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2] as [number, number, number], size: [x1 - x0, y1 - y0, z1 - z0] as [number, number, number] }));
  return partDefinition("Skid study", {
    typeName, category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
    geometry: boxes.map((box) => ({ kind: "box", ...box })),
    symbol: boxes.map(({ center: [x, y], size: [w, d] }) => ({ kind: "rect", center: [x, y], size: [w, d] })),
    tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "showcase-take-apart-1" },
  });
}

/** The skid, away from the building and hidden everywhere but on M-740. */
export function showcaseSkid(): readonly Command[] {
  const { floor, link, controller, motor } = SHOWCASE_SKID;
  return [
    { type: "create_group", groupId: TAKE_APART_GROUP, name: "M-740 Pump skid", description: "Made up; show on its own views only.", defaultVisibility: "hide" },
    { type: "create_element", elementId: floor, levelId: "L1", kind: "slab", placement: { kind: "area", outline: [at(-2000, -1500), at(2000, -1500), at(2000, 1500), at(-2000, 1500)] }, size: { thicknessMm: 150 } },
    ...Object.entries(PIECES).map(([partId, { name, boxes, on }]): Command => ({
      type: "place_part", partId, typeId: `${partId}-type`, partType: pieceType(name, boxes), levelId: "L1", position: at(0, 0), mark: name, rotationDeg: 0,
      ...(on ? { host: { kind: "part", elementId: on, at: { x: 0, y: 0 }, heightMm: 0 } } : {}),
    })),
    {
      type: "create_service_link", linkId: link, adapter: "controls", sourceId: controller, sourcePort: "controls", members: [{ elementId: motor, connector: "controls" }],
      role: "control_signal", description: "Motor control", design: { mechanical: { kind: "control" } },
    },
    { type: "assign_elements_to_group", groupId: TAKE_APART_GROUP, ids: [floor, ...Object.keys(PIECES)] },
  ];
}

/** M-740: how the skid goes back together, one picture for each round. Run after `showcaseSkid`. */
export function showcaseTakeApartSheet(model: ModelState): readonly Command[] {
  const options = installSequenceSheetOptions(steps);
  if ("refused" in options) throw new Error(`showcase: M-740 ${options.refused}`);
  const plan = installStepPictures(model, steps, "M-740", PICTURES);
  if (!plan) throw new Error("showcase: M-740 needs the skid in the model");
  return [
    { type: "create_sheet", sheetId, number: "M-740", name: "TAKE A PUMP SKID APART", discipline: "mechanical", group: "Mechanical", sortOrder: 446 },
    {
      type: "add_field_block", itemId: "block-m740-order", sheetId, at: { x: 19, y: 30 }, textSize: 2.2,
      block: { template: "Install sequence", title: "PUMP SKID: AN ORDER FOR REVIEW", calc: { template: INSTALL_SEQUENCE_SHEET_ID, options: { ...options } } },
    },
    ...plan.steps.flatMap((step): readonly Command[] => {
      const viewId = `view-m740-step-${step.number}`;
      return [
        ...stagedIsoViewCommands({
          viewId, viewportId: `vp-m740-step-${step.number}`, sheetId, name: step.name, cropBox: CROP, scale: PICTURE_SCALE, center: step.center, discipline: "mechanical",
          hiddenElementIds: [SHOWCASE_SKID.floor, ...step.hidden], halftoneElementIds: step.greyed, hatchedElementIds: step.hatched,
        }),
        { type: "set_view_properties", viewId, props: { groupDisplay: { [TAKE_APART_GROUP]: "show" } } },
      ];
    }),
    {
      type: "create_text_note", itemId: "note-m740", ownerId: sheetId, at: { x: 410, y: 430 }, width: 375, textSize: 3.6,
      paragraphs: [
        { runs: [{ text: "HOW THIS ORDER WAS FOUND", bold: true }] },
        { runs: [{ text: "checks.takeApart tried to take each piece straight up, or straight out along x or y. A piece came off only when nothing left stood on it and one way was proven clear. Everything free in one round makes one step here, and the steps run backwards: last off, first in." }] },
        { runs: [{ text: "WHERE THE WIRING DISAGREES", bold: true }] },
        { runs: [{ text: "documents.proposeInstallSequence reads connections, and puts the motor controller before the motor it runs. The controller stands on the cover, and with the cover on there is no straight way in for the motor. checks.fitOrder refuses that order and names the cover." }] },
        { runs: [{ text: "It is an order the geometry allows, for a person to review. It says nothing about strength, balance, lifting, or room for hands and tools. The skid is made up. Script: take-apart-skid." }] },
      ],
    },
  ];
}
