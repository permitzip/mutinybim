// SPDX-License-Identifier: Apache-2.0
import { levelElevationOf } from "@permitzip/bim-kernel";
import { clip, feet, type RuleDef } from "@permitzip/bim-lint";
import { ENERGY_CODE_CHECK_LABELS, evaluateEnergyCode, type EnergyCodeCheckId } from "../energy-code/evaluate";
import { energyCodeProject, energyCodeUnitOf } from "../energy-code/read-units";

const RULE = "energy-code-option-missing";

/** The options a bigger unit or more outdoor air brings in. Efficiency, dampers and controls stay in `mech.energy_code_check`. */
const OPTIONS: readonly EnergyCodeCheckId[] = ["economizer", "economizer_relief", "demand_control_ventilation", "energy_recovery", "fan_control"];
const SHORT: Partial<Readonly<Record<EnergyCodeCheckId, string>>> = { economizer_relief: "relief air", fan_control: "two-speed fan" };

/**
 * A unit past an energy-code threshold without the option it brings in. Says
 * nothing when the rated capacity or the site's climate zone isn't stated: an
 * unknown is for the calc's report, not a warning on every early model.
 */
export const energyCodeOptionRule: RuleDef = {
  id: RULE,
  version: 1,
  pack: "systems",
  severity: "warning",
  title: "A unit is past an energy-code threshold without the option it requires",
  scope: "element",
  kinds: ["part"],
  // Types carry the capacity, zones and rooms the crowding, settings the climate zone.
  partialModelReadIssue(_model, scope) {
    const missing = ["part", "part_type", "zone", "space", "level"].filter((kind) => !scope.holdsAll(kind));
    return missing.length ? `To check energy-code options, include ${missing.join(", ")} in reads.kinds or set reads.all to true.` : null;
  },
  run(ctx, el) {
    if (el.kind !== "part") return;
    const unit = energyCodeUnitOf(ctx.model, el);
    if (!unit || "skipped" in unit) return;
    const project = ctx.once(`${RULE}.project`, () => energyCodeProject(ctx.model));
    const short = evaluateEnergyCode(unit, project).filter((c) => OPTIONS.includes(c.id) && c.requirement === "required" && c.provided !== "yes");
    if (short.length === 0) return;
    const { cooling } = unit.data;
    const size = cooling.kind === "rated" ? ` (${Math.round(cooling.btuh).toLocaleString("en-US")} Btu/h)` : "";
    const list = short.map((c) => `${SHORT[c.id] ?? ENERGY_CODE_CHECK_LABELS[c.id].toLowerCase()}${c.provided === "no" ? "" : " (not stated)"}`);
    const { x, y } = el.position;
    ctx.emit({
      rule: RULE,
      severity: "warning",
      elementIds: [el.id],
      at: { level: ctx.levelNameOf(el), x_ft: feet(x), y_ft: feet(y), z_ft: feet(el.offsetMm + levelElevationOf(ctx.model.elements, el.levelId)) },
      message: clip(`${unit.label}${size} needs under IECC 2021 C403: ${list.join(", ")}.`),
      fix: { tool: "bim_run_script", hint: "mechanical.energyCodeCheck gives each section and reason; state the option with PartBuilder.energyCodeData" },
    });
  },
};
