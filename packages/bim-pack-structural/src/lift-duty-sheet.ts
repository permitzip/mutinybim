// SPDX-License-Identifier: Apache-2.0
import { asElementId, partBaseMm, unitSystemOf, type ElementId, type ModelState } from "@permitzip/bim-kernel";
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { qty, to, type Quantity } from "@permitzip/bim-units";
import { equipmentOperatingMass } from "./frame";
import { liftDuty, type DutyRange, type LiftDuty } from "./lift-duty";

/**
 * What it takes to hoist a placed part from a level up to where it stands, as a live calculation on a sheet. The weight
 * and the height come from the model, the time and the drive efficiency from the block's options. The numbers are
 * `liftDuty`'s, the same calculation `checks.liftDuty` gives a script.
 *
 * A drawing isn't told about linked models, so it can't prove the way up clear. The sheet says so.
 */
export const LIFT_DUTY_SHEET_ID = "struct.lift_duty";

const OPTIONS: ReadonlySet<string> = new Set(["fromLevelId", "seconds", "driveEfficiencyLow", "driveEfficiencyHigh"]);
const cell = (text: string): string => text.replace(/\s*\|\s*/g, " / ").replace(/\s+/g, " ").trim();
const number = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

interface Found {
  readonly mass: Quantity<"mass"> | null;
  readonly rise: Quantity<"length"> | null;
  readonly time: Quantity<"time"> | null;
  readonly drive: DutyRange | null;
  readonly duty: LiftDuty | null;
  /** Why no shaft power is given. Empty when it is. */
  readonly why: readonly string[];
}

export function liftDutySheetSpec(model: ModelState, request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const options = request.options ?? {};
  const unknown = Object.keys(options).filter((key) => !OPTIONS.has(key)).sort();
  if (unknown.length > 0) return { refused: `The lift block doesn't take ${unknown.join(", ")}. It takes ${[...OPTIONS].join(", ")}.` };
  const part = request.subjectId === undefined ? undefined : model.elements[request.subjectId];
  if (part?.kind !== "part") return { refused: "Pick a placed part: this sheet works out hoisting it to where it stands." };
  const type = model.elements[part.typeId];
  const fromId = typeof options.fromLevelId === "string" ? asElementId(options.fromLevelId) : null;
  const from = fromId === null ? undefined : model.elements[fromId];
  const label = cell(part.mark || part.id);

  const found = ((): Found => {
    const why: string[] = [];
    const mass = equipmentOperatingMass(part, type?.kind === "part_type" ? type : undefined);
    if (!mass) why.push(`Give ${label} an operating weight.`);
    const standsOn = model.elements[part.levelId];
    let rise: Quantity<"length"> | null = null;
    if (fromId === null) why.push("Say which level it is hoisted from, as fromLevelId.");
    else if (from?.kind !== "level") why.push("The level it is hoisted from isn't in the model.");
    else if (part.planned !== undefined || standsOn?.kind !== "level") why.push(`${label} isn't placed on a level yet.`);
    else {
      const riseMm = partBaseMm(model, part) - from.elevationMm;
      if (riseMm > 0) rise = qty("length", riseMm, "mm");
      else why.push(`${label} doesn't stand above ${cell(from.name)}. Only raising is worked out.`);
    }
    const seconds = number(options.seconds), low = number(options.driveEfficiencyLow), high = number(options.driveEfficiencyHigh);
    const time = seconds !== null && seconds > 0 ? qty("time", seconds, "s") : null;
    if (options.seconds !== undefined && !time) why.push("Give seconds above zero.");
    const drive: DutyRange | null = low !== null && high !== null && low > 0 && low <= high && high <= 1 ? [low, high] : null;
    if ((options.driveEfficiencyLow !== undefined || options.driveEfficiencyHigh !== undefined) && !drive) {
      why.push("Give driveEfficiencyLow and driveEfficiencyHigh as fractions above 0 through 1, the lower one first.");
    }
    if (!mass || !rise || why.length > 0) return { mass, rise, time, drive, duty: null, why };
    try {
      const duty = liftDuty({ mass: [mass, mass], rise, travel: rise, time, ...(drive ? { driveEfficiency: drive } : {}) });
      return { mass, rise, time, drive, duty, why: duty.notes };
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      return { mass, rise, time, drive, duty: null, why: [err.message] };
    }
  })();

  const { mass, rise, time, drive, duty, why } = found;
  const metric = unitSystemOf(model) === "metric";
  // A value that isn't known prints as a dash, and the sheet says why below.
  const row = (key: string, name: string, unit: string, value: number | null | undefined, basis: string, maximumFractionDigits: number): CalcSheetInput =>
    ({ key, label: name, unit, bind: { from: "typed", value: value ?? NaN }, basis, maximumFractionDigits });
  const given = (value: unknown) => (value === null ? "not given" : "given on this block");
  const fromName = from?.kind === "level" ? cell(from.name) : "the level it is hoisted from";
  return {
    template: LIFT_DUTY_SHEET_ID,
    title: `Hoisting ${label}`,
    inputs: [
      metric ? row("weight", "Operating weight", "kg", mass && to(mass, "kg"), `${label} in the model`, 1)
        : row("weight", "Operating weight", "lb", mass && to(mass, "lb"), `${label} in the model`, 1),
      metric ? row("rise", "Raised", "m", rise && to(rise, "m"), `from ${fromName} to where it stands`, 3)
        : row("rise", "Raised", "ft", rise && to(rise, "ft"), `from ${fromName} to where it stands`, 3),
      row("time", "Time for the whole lift", "s", time && to(time, "s"), given(time), 1),
      row("drive_low", "Gears, ropes and sheaves pass on, lowest", "1", drive?.[0], given(drive), 4),
      row("drive_high", "Gears, ropes and sheaves pass on, highest", "1", drive?.[1], given(drive), 4),
      row("stored", "Energy held by the raised load, not heat", "J", duty?.storedJ[1], "mass in kg × 9.80665 × height in m", 0),
      row("into_load", "Power into the load", "W", duty?.loadW?.[1], "energy / time", 1),
      row("shaft_low", "Motor shaft, least", "W", duty?.shaftW?.[0], "power into the load / highest passed on", 1),
      row("drive_loss", "Lost as heat in gears, ropes and sheaves, most", "W", duty?.driveLossW?.[1], "power into the load / lowest passed on, less the power into the load", 1),
    ],
    lookups: [],
    steps: [{ key: "shaft_high", label: "Motor shaft, most", formula: "{into_load} + {drive_loss}", unit: "W", maximumFractionDigits: 1, ...(why.length > 0 ? { withheld: why.join(" ") } : {}) }],
    checks: [],
    citations: [],
    sections: [{
      title: "Before using these numbers",
      headers: ["#", "Note"],
      rows: [
        "The way up isn't checked here. Run checks.liftDuty, which gives no power unless the way is proven clear.",
        `Not counted: the hook and slings, ${(duty?.leftOut ?? []).join(", ") || "or any other loss"}.`,
      ].map((note, i) => [String(i + 1), note]),
    }],
    result: { key: "shaft_high", label: "Motor shaft, most (W)" },
    // Raising or lowering either level changes the lift, and so does the type's weight.
    reads: [part.typeId, part.levelId, fromId].filter((id): id is ElementId => id !== null),
  };
}

export const LIFT_DUTY_SHEET: CalcSheetTemplateRow = {
  id: LIFT_DUTY_SHEET_ID,
  label: "Hoisting a placed part",
  discipline: "structure",
  subjectKinds: ["part"],
  build: liftDutySheetSpec,
};
