// SPDX-License-Identifier: Apache-2.0
import { type Command, type CommissioningTemplate } from "@permitzip/bim-kernel";
import { COMMISSIONING_CHECKLIST_SHEET_ID, commissioningChecklistSheetOptions } from "@permitzip/bim-kernel/calc-sheets";

export const COMMISSIONING_SHEET = "sheet-m710-commissioning";
export const COMMISSIONING_FAN_BLOCK = "calc-m710-fans";
export const COMMISSIONING_PUMP_BLOCK = "calc-m710-pumps";

/**
 * Illustrative functional checklists for the Showcase's fans and pumps
 * (#2287). Supplied here, as a project would supply its own: not any
 * commissioning guideline's form. Steps drop out by what each unit has, and a
 * step's target is read from the unit's type each time the sheet draws.
 */
export const SHOWCASE_FAN_CHECKLIST: CommissioningTemplate = {
  id: "showcase.fan-functional",
  label: "Fan functional checklist",
  applies: { categories: ["mechanical_equipment"], families: ["Exhaust fan, inline cabinet", "Supply fan, cabinet"] },
  steps: [
    { key: "installed", text: "Installed, supports and isolation in place" },
    { key: "duct", text: "Duct connections complete", when: [{ connector: "duct" }] },
    { key: "rotation", text: "Rotation correct on bump start", when: [{ connector: "electrical", systemKind: "power" }] },
    { key: "voltage", text: "Supply voltage matches the motor", when: [{ connector: "electrical", systemKind: "power" }], target: { param: "voltage", unit: "V" } },
    { key: "airflow", text: "Airflow at design", target: { param: ["airflow", "exhaust_cfm"], unit: "cfm" } },
    { key: "static", text: "External static pressure at design", target: { param: "static_pressure", unit: "in_wc" } },
    { key: "proof", text: "Fan proof reported to controls", when: [{ connector: "electrical", systemKind: "electrical.controls" }] },
  ],
};

export const SHOWCASE_PUMP_CHECKLIST: CommissioningTemplate = {
  id: "showcase.pump-functional",
  label: "Pump functional checklist",
  applies: { families: ["Recirculation pump", "Domestic water booster pump"] },
  steps: [
    { key: "installed", text: "Installed, isolation valves open, strainer clean" },
    { key: "rotation", text: "Rotation correct on bump start", when: [{ connector: "electrical" }] },
    { key: "flow", text: "Flow at design", target: { param: "pump_rated_gpm", unit: "gpm" } },
    { key: "head", text: "Head at design", target: { param: "pump_rated_head_ft", unit: "ft" } },
    { key: "shutoff", text: "Shutoff head on a closed valve", target: { param: "pump_shutoff_head_ft", unit: "ft" } },
    { key: "drive", text: "Drive speed at design", when: [{ param: "drive" }], target: { param: "drive_speed_pct" } },
  ],
};

/**
 * M-710: commissioning checklists for the Showcase's fans and pumps, as two
 * live blocks. Each block stores only its template; every time the sheet draws
 * it finds the units the template is for, drops the steps a unit has nothing
 * for and reads each design target from the model. Nothing read is written at
 * seed time: change EF-1's airflow and the sheet prints the new target.
 */
export function showcaseCommissioningSheet(): readonly Command[] {
  const SHEET = COMMISSIONING_SHEET;
  const block = (itemId: string, x: number, title: string, template: CommissioningTemplate): Command => ({
    type: "add_field_block", itemId, sheetId: SHEET, at: { x, y: 56 }, textSize: 1.5,
    block: { template: title, title, calc: { template: COMMISSIONING_CHECKLIST_SHEET_ID, options: commissioningChecklistSheetOptions({ template }) } },
  });
  return [
    { type: "create_sheet", sheetId: SHEET, number: "M-710", name: "EQUIPMENT COMMISSIONING CHECKLISTS", discipline: "mechanical", group: "Mechanical", sortOrder: 710, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-m710-commissioning", ownerId: SHEET, at: { x: 19, y: 20 }, width: 318, textSize: 2.4,
      paragraphs: [
        { runs: [{ text: "EQUIPMENT COMMISSIONING CHECKLISTS: FANS AND PUMPS, READ FROM THE MODEL.", bold: true }] },
        { runs: [{ text: "Each block holds one supplied template: the equipment it is for and its steps. Every time the sheet draws, it finds the units the template is for, drops the steps a unit has nothing for (no controls connector, no drive stated) and lists them with the reason, and reads each design target from the unit's type. A target the model does not hold prints MISSING; a value with no stated unit says so." }] },
        { runs: [{ text: "RTU-1's own field checklist stays with its controls (M-701). Run it: documents.commissioningChecklist reads the same rows; the commissioning-checklist example places a block like these." }] },
        { runs: [{ text: "Templates are illustrative, not any commissioning guideline's form. Targets are design values, not field results." }] },
      ],
    },
    block(COMMISSIONING_FAN_BLOCK, 19, "FAN FUNCTIONAL CHECKLIST (LIVE)", SHOWCASE_FAN_CHECKLIST),
    block(COMMISSIONING_PUMP_BLOCK, 184, "PUMP FUNCTIONAL CHECKLIST (LIVE)", SHOWCASE_PUMP_CHECKLIST),
  ];
}
