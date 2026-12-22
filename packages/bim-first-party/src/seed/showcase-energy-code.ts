// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState, ParamValue, PartTypeDefinition } from "@permitzip/bim-kernel";
import type { EnergyCodeCheckDetail, EnergyCodeTable } from "@permitzip/bim-pack-mechanical";
import { ENERGY_CODE_INPUT_DEFS, ENERGY_CODE_PARAMS as P } from "@permitzip/bim-pack-thermal";
import { builtinCalcRegistry } from "@permitzip/bim-calc";

/**
 * M-312: rooftop units checked against IECC 2021 C403 (`mech.energy_code_check`,
 * the calc behind `mechanical.energyCodeCheck`).
 *
 * Four synthetic part types: a 4 ton size, the same unit at 5 tons with the
 * same options, a 7.5 ton size with every option, and one with only nominal
 * tons. The 5 ton size passes 54,000 Btu/h, so it needs an economizer, relief
 * air and demand control ventilation. The sheet prints the calc's own tables.
 *
 * The types are saved but not placed: units in the campus would join its loads
 * and its energy model. A script can check them live by their type ids.
 */
export const ENERGY_CODE_SHEET = "sheet-m312";

const COMMON = {
  heating_type: "gas", [P.equipmentClass]: "packaged_air_conditioner", [P.zoning]: "single_zone", [P.fanVolumeControl]: "constant",
  [P.automaticStart]: true, [P.setbackControl]: true, [P.outdoorDamperMotorized]: true, [P.outdoorDamperLeakage]: 4, afue: 81,
} as const;
const NO_ECONOMIZER = { ...COMMON, [P.economizer]: "none", [P.modulatingOutdoorDamper]: false, [P.exhaustAirCfm]: 0, seer2: 14, eer: 11.5, heating_capacity_btuh: 64_000 } as const;

interface UnitType { readonly id: string; readonly name: string; readonly values: Readonly<Record<string, ParamValue>> }
const TYPES: readonly UnitType[] = [
  { id: "showcase.energy-code-4-ton", name: "4 TON", values: { ...NO_ECONOMIZER, cooling_capacity_btuh: 48_000, supply_airflow_cfm: 1_600, outdoor_cfm: 150, [P.fanMotorHp]: 1 } },
  { id: "showcase.energy-code-5-ton", name: "5 TON, SAME OPTIONS", values: { ...NO_ECONOMIZER, cooling_capacity_btuh: 60_000, supply_airflow_cfm: 2_000, outdoor_cfm: 190, [P.fanMotorHp]: 1.5 } },
  {
    id: "showcase.energy-code-7-ton", name: "7.5 TON, ALL OPTIONS",
    values: {
      ...COMMON, cooling_capacity_btuh: 88_000, heating_capacity_btuh: 120_000, supply_airflow_cfm: 3_000, outdoor_cfm: 290, eer: 11.2, [P.ieer]: 15, [P.fanMotorHp]: 3, [P.fanVolumeControl]: "single_zone_variable", [P.fanLowSpeedPct]: 60, [P.fanLowPowerPct]: 30,
      [P.economizer]: "air", [P.economizerHighLimit]: "fixed_dry_bulb", [P.economizerHighLimitF]: 65, [P.economizerRelief]: "barometric", [P.economizerFaultDetection]: true, [P.modulatingOutdoorDamper]: true, [P.demandControlVentilation]: true,
      [P.exhaustAirCfm]: 2_700, [P.exhaustDamperMotorized]: false, [P.exhaustDamperLeakage]: 20,
    },
  },
  { id: "showcase.energy-code-nominal", name: "5 TON, NOMINAL SIZE ONLY", values: { cooling_tons: 5, supply_cfm: 2_000 } },
];
export const ENERGY_CODE_TYPES = TYPES.map((t) => t.id);

function definition({ name, values }: UnitType): PartTypeDefinition {
  return {
    familyName: "Packaged rooftop unit (synthetic)",
    typeName: name,
    category: "mechanical_equipment",
    geometry: [{ kind: "box", center: [0, 0, 533.5], size: [2134, 1219, 1067] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [2134, 1219] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1" },
    connectors: [],
    typeParams: Object.entries(values).map(([key, v]) => ({
      name: key,
      label: ENERGY_CODE_INPUT_DEFS.find((d) => d.name === key)?.label ?? key.replaceAll("_", " "),
      kind: typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "text",
    })),
    typeValues: { ...values },
    instanceParams: [],
  };
}

export const showcaseEnergyCodeTypes = (): Command => ({
  type: "save_part_types",
  label: "Rooftop units for the energy code check (M-312)",
  types: TYPES.map((t) => ({ typeId: t.id, definition: definition(t) })),
});

/** The four types against the code in the Showcase's own stated climate zone. */
export function showcaseEnergyCode(model: ModelState): EnergyCodeCheckDetail {
  const inputs = { units: ENERGY_CODE_TYPES, occupancy: "all_other", stories_above_grade: 1, ventilation_hours: "under_8000" };
  const result = builtinCalcRegistry().run({ calc: "mech.energy_code_check", inputs, model });
  if (!result.ok) throw new Error(`Showcase M-312: mech.energy_code_check refused: ${result.reason}`);
  if (!result.run.detail) throw new Error(`Showcase M-312: ${result.run.issues.map((i) => i.message).join(" ")}`);
  return result.run.detail as EnergyCodeCheckDetail;
}

/** The sheet: the calc's three tables and a note. Run after `showcaseEnergyCodeTypes`. */
export function showcaseEnergyCodeSheet(model: ModelState): readonly Command[] {
  const detail = showcaseEnergyCode(model);
  const table = (key: string, t: EnergyCodeTable, center: { readonly x: number; readonly y: number }): readonly Command[] => [
    {
      type: "create_view", viewId: `view-m312-${key}`, name: t.name, viewType: "schedule",
      props: {
        discipline: "mechanical",
        scheduleV2: {
          name: t.name.toUpperCase(),
          source: { kind: "static", columns: t.columns.map((c) => ({ ...c })), rows: t.rows.map((r) => ({ ...r })) },
          columns: t.columns.map((c) => ({ id: c.key, kind: "field", path: c.key, heading: c.label, widthMm: c.widthMm })),
          filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.3, emptyText: "—" },
          footerNotes: [...t.footerNotes],
        },
      },
    } as Command,
    { type: "place_viewport", viewportId: `vp-m312-${key}`, sheetId: ENERGY_CODE_SHEET, viewId: `view-m312-${key}`, center },
  ];
  return [
    { type: "create_sheet", sheetId: ENERGY_CODE_SHEET, number: "M-312", name: "HVAC ENERGY CODE CHECK", discipline: "mechanical", group: "Mechanical", sortOrder: 412 },
    ...table("requirements", detail.tables.requirements, { x: 216, y: 92 }),
    ...table("open", detail.tables.openItems, { x: 246, y: 285 }),
    ...table("comcheck", detail.tables.comcheck, { x: 329, y: 449 }),
    {
      type: "create_text_note", itemId: "note-m312", ownerId: ENERGY_CODE_SHEET, at: { x: 480, y: 34 }, width: 300, textSize: 3,
      paragraphs: [
        { runs: [{ text: "ONE SIZE UP CHANGES WHAT THE CODE ASKS FOR", bold: true }] },
        ...[
          `Four synthetic unit types in ${detail.climateZoneNote}. The 4 ton size is under 54,000 Btu/h. The 5 ton size, with the same options, is over it: it needs an air economizer, relief air and demand control ventilation.`,
          "A value the product data doesn't state is unknown or not confirmed, never a pass. Nominal tons are not a rated capacity.",
          `Building total: ${detail.building?.reason ?? "not worked out"}`,
          `Not checked: ${detail.notChecked.join("; ")}.`,
          'On a placed unit the check rule "energy-code-option-missing" warns when the capacity crosses a limit and the option is not on the unit.',
          "Run the hvac-energy-code-check example, or check these types live: mechanical.energyCodeCheck(ctx, { units: [\"showcase.energy-code-5-ton\"] }).",
        ].map((text) => ({ runs: [{ text }] })),
      ],
    },
  ];
}
