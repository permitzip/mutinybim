// SPDX-License-Identifier: Apache-2.0

import { defineCalc, type CalcIssue, type CalcValue, type Citation } from "@permitzip/bim-calc";
import { ENERGY_CODE_INPUT_DEFS, energyCodeValueIssue, MECHANICAL_CODE_BASES } from "@permitzip/bim-pack-thermal";
import { z } from "zod";
import { evaluateBuildingEconomizer, evaluateEnergyCode, type BuildingEconomizerResult } from "./evaluate";
import { energyCodeProject, energyCodeUnits, findEnergyCodeUnit, type EnergyCodeUnit } from "./read-units";
import { comcheckTable, ENERGY_CODE_REVIEW_NOTE, energyCodeStatus, energyCodeStatusText, openItemsTable, requirementsTable, type CheckedUnit, type EnergyCodeTable } from "./tables";

const CODE_LABEL = "IECC 2021 C403";
const cite = (section: string): readonly Citation[] => [{ source: "code", code: "IECC", edition: "2021", clause: section, text: `IECC 2021 ${section}` }];

/** What the check does not read, said on every result. */
export const ENERGY_CODE_NOT_CHECKED = [
  "compressor staging with an economizer (Table C403.5.1)",
  "duct and pipe insulation and sealing (C403.11)",
  "terminal reheat (C403.6)",
  "chilled water, hydronic and refrigeration systems",
  "kitchen and garage exhaust",
  "commissioning (C408) and the additional efficiency credits (C406)",
] as const;

const energyCodeInput = z
  .object({
    units: z.array(z.string().min(1).max(128)).min(1).max(50).optional().describe("Placed units by id or mark, or part type ids. Default: every placed fan cooling unit."),
    code_basis: z.enum(MECHANICAL_CODE_BASES as ["iecc_2021"]).default("iecc_2021").describe("The code edition to check against."),
    climate_zone: z.string().min(1).max(4).optional().describe('Climate zone such as "4A". Default: the site\'s stated zone. An estimated zone is never used.'),
    occupancy: z.enum(["all_other", "group_r"]).optional().describe("Group R, or any other occupancy. When left out, all other is used and the result says so: it has the lower economizer limit."),
    stories_above_grade: z.number().int().min(1).max(200).optional().describe("Stories above grade plane, for gravity dampers."),
    ventilation_hours: z.enum(["under_8000", "8000_or_more"]).optional().describe("Hours a year the ventilation runs, for energy recovery."),
    given: z.record(z.string().min(1).max(128), z.record(z.string().min(1).max(64), z.union([z.number(), z.string().max(400), z.boolean()]))).optional().describe("Values for a unit the model doesn't hold yet, by the unit's id or mark, then parameter name."),
  })
  .strict();

export interface EnergyCodeCheckDetail {
  readonly codeBasis: "iecc_2021";
  readonly climateZone: string | null;
  readonly climateZoneNote: string;
  readonly occupancy: "all_other" | "group_r";
  readonly occupancyAssumed: boolean;
  readonly units: readonly Omit<CheckedUnit, "data">[];
  readonly building: BuildingEconomizerResult;
  /** Cooling parts left out, with why. */
  readonly skipped: readonly string[];
  readonly notChecked: readonly string[];
  readonly tables: { readonly requirements: EnergyCodeTable; readonly openItems: EnergyCodeTable; readonly comcheck: EnergyCodeTable };
}

export const energyCodeCheckCalc = defineCalc({
  id: "mech.energy_code_check",
  version: "1.0.0",
  domain: "mechanical",
  title: "HVAC equipment energy code check",
  summary:
    "Checks each fan cooling unit's published capacity, efficiency, airflows, fans, dampers and controls against IECC 2021 C403: air economizer and its exceptions, high limit, relief, fault detection, demand control ventilation, energy recovery, minimum efficiency, damper leakage, fan power and speed control, setback, automatic start and electric heat. Each answer is required, not required or unknown, with the section, the input used and whether the product provides it. A missing input is unknown, never a pass. Also gives the values to type into COMcheck; nothing is sent there. Needs licensed review against the locally adopted, amended code.",
  codeFamily: null,
  needsModel: true,
  input: energyCodeInput,
  example: { units: ["RTU-1"], climate_zone: "4A" },
  run: (args, ctx) => {
    const refuse = (message: string) => ({ values: [], steps: [], issues: [{ severity: "error" as const, message, cite: [] }], detail: null });
    if (!ctx.model) return refuse("The energy code check needs a model.");
    const model = ctx.model;
    for (const [ref, values] of Object.entries(args.given ?? {})) {
      for (const [name, value] of Object.entries(values)) {
        const def = ENERGY_CODE_INPUT_DEFS.find((d) => d.name === name);
        const issue = def ? energyCodeValueIssue(def, value) : `"${name}" isn't a value this check reads`;
        if (issue) return refuse(`${ref}: ${issue}.`);
      }
    }
    const found = energyCodeUnits(model);
    const refs = args.units ?? found.units.map((u) => u.label);
    const givenRefs = Object.keys(args.given ?? {});
    const units: EnergyCodeUnit[] = [];
    if (args.units) {
      for (const ref of args.units) {
        const unit = findEnergyCodeUnit(model, ref, args.given?.[ref]);
        if (typeof unit === "string") return refuse(unit);
        units.push(unit);
      }
    } else {
      for (const unit of found.units) {
        const given = args.given?.[unit.label] ?? args.given?.[unit.id];
        const read = given ? findEnergyCodeUnit(model, unit.id, given) : unit;
        if (typeof read === "string") return refuse(read);
        units.push(read);
      }
    }
    const stray = givenRefs.find((r) => !refs.includes(r) && !units.some((u) => u.id === r));
    if (stray) return refuse(`Values are given for "${stray}", which isn't one of the units checked.`);
    if (units.length === 0) return refuse(`No fan cooling unit to check: a part that states cooling and supply airflow.${found.skipped.length > 0 ? ` Left out: ${found.skipped.slice(0, 5).join("; ")}.` : ""}`);

    const project = energyCodeProject(model, {
      groupR: args.occupancy === "group_r",
      ...(args.climate_zone !== undefined ? { climateZone: args.climate_zone } : {}),
      ...(args.stories_above_grade !== undefined ? { storiesAboveGrade: args.stories_above_grade } : {}),
      ...(args.ventilation_hours ? { ventilationHours: args.ventilation_hours } : {}),
    });
    const checked: CheckedUnit[] = units.map((u) => ({ id: u.id, label: u.label, typeName: u.typeName, data: u.data, checks: evaluateEnergyCode(u, project) }));
    const building = evaluateBuildingEconomizer(units, project);
    const all = checked.flatMap((u) => u.checks.map((c) => ({ u, c, status: energyCodeStatus(c) })));
    const count = (status: ReturnType<typeof energyCodeStatus>): number => all.filter((r) => r.status === status).length;
    const total = (key: string, label: string, value: number): CalcValue => ({ key, label, value, unit: "1", cite: cite("C403") });
    const issues: CalcIssue[] = [
      ...(project.climateZone ? [] : [{ severity: "warning" as const, message: `${project.zoneNote.charAt(0).toUpperCase()}${project.zoneNote.slice(1)}. Answers that depend on it are unknown.`, cite: cite("C301") }]),
      ...(args.occupancy ? [] : [{ severity: "info" as const, message: "Occupancy not given: checked as other than Group R, which has the lower economizer limit.", cite: cite("C403.5") }]),
      ...all.filter((r) => r.status === "missing" || r.status === "not_confirmed").map(({ u, c, status }) => ({
        severity: "warning" as const,
        message: `${u.label}: ${c.label.toLowerCase()} is required (${c.section}) and the product data ${status === "missing" ? "doesn't provide it" : "doesn't state it"}. ${c.reason}`,
        cite: cite(c.section),
        elementIds: [u.id],
      })),
      ...(building.within === "no" ? [{ severity: "warning" as const, message: `Too much cooling without economizers: ${building.reason}`, cite: cite(building.section) }] : []),
      ...units.flatMap((u) => u.data.issues.map((m) => ({ severity: "warning" as const, message: `${u.label}: ${m}. It counts as not stated.`, cite: [], elementIds: [u.id] }))),
      ...(args.units ? [] : found.skipped.map((m) => ({ severity: "info" as const, message: `${m}.`, cite: [] }))),
    ];
    const detail: EnergyCodeCheckDetail = {
      codeBasis: args.code_basis,
      climateZone: project.climateZone,
      climateZoneNote: project.zoneNote,
      occupancy: args.occupancy ?? "all_other",
      occupancyAssumed: args.occupancy === undefined,
      units: checked.map(({ id, label, typeName, checks }) => ({ id, label, typeName, checks })),
      building,
      skipped: args.units ? [] : found.skipped,
      notChecked: ENERGY_CODE_NOT_CHECKED,
      tables: { requirements: requirementsTable(checked, CODE_LABEL), openItems: openItemsTable(checked, CODE_LABEL), comcheck: comcheckTable(checked) },
    };
    return {
      values: [
        total("units", "Units checked", checked.length),
        total("provided", "Required and stated on the product", count("stated")),
        total("missing", "Required and not provided", count("missing")),
        total("not_confirmed", "Required, not confirmed by the product data", count("not_confirmed")),
        total("unknown", "Unknown", count("unknown")),
      ],
      steps: [
        ...all.map(({ u, c }) => ({ label: `${u.label}: ${c.label}`, detail: `${energyCodeStatusText(c)}. ${c.reason} Input: ${c.input}.`, cite: cite(c.section) })),
        { label: "Building economizer limit", detail: `${building.within === "yes" ? "Within the limit" : building.within === "no" ? "OVER THE LIMIT" : "UNKNOWN"}. ${building.reason}`, cite: cite(building.section) },
        { label: "Not checked", detail: `${ENERGY_CODE_NOT_CHECKED.join("; ")}.`, cite: [] },
        { label: "Review", detail: ENERGY_CODE_REVIEW_NOTE, cite: [] },
      ],
      issues,
      detail,
    };
  },
});

export const ENERGY_CODE_CALCS = [energyCodeCheckCalc] as const;
