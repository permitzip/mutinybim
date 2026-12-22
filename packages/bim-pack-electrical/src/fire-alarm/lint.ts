import { clip, type RuleContext, type RuleDef } from "@permitzip/bim-lint";
import type { BimElement, PartInstance, ServiceLink } from "@permitzip/bim-kernel";
import { atOf } from "../lint/electrical";
import {
  FIRE_ALARM_CIRCUIT_TYPES,
  acceptedCircuitTypes,
  circuitDesign,
  fireAlarmRoleOf,
  isFireAlarmCircuit,
  servedBy,
} from "./model";

/**
 * Fire-alarm model integrity: is each device on a circuit, and does each
 * circuit have a panel. It reads the stored circuit links, never a drawn
 * line, and it says nothing about whether the design is correct: spacing,
 * capacity, listings and code compliance are not checked here.
 */

const RULE = "fire-alarm-connectivity";
const FIX = "bim_run_script";
const TYPES = FIRE_ALARM_CIRCUIT_TYPES.join(", ");

const name = (el: BimElement): string => (el.kind === "part" && el.mark.trim() !== "" ? el.mark.trim() : el.id);

function emit(ctx: RuleContext, subject: string, severity: "error" | "warning", ids: readonly string[], at: string, message: string, hint: string): void {
  ctx.emit({ rule: RULE, severity, subject, elementIds: [...ids], at: atOf(ctx, at), message: clip(message), fix: { tool: FIX, hint: clip(hint, 120) } });
}

function checkDevice(ctx: RuleContext, part: PartInstance): void {
  const els = ctx.model.elements;
  const role = fireAlarmRoleOf(els, part);
  // A panel is a source; a part with no fire-alarm role is not ours.
  if (role === null || role === "panel") return;
  const targets = servedBy(part).map((id) => ({ id, el: els[id] }));
  const circuits = targets.flatMap((t) => (isFireAlarmCircuit(t.el) ? [t.el] : []));
  const dangling = targets.filter((t) => t.el === undefined);
  for (const t of dangling) {
    emit(ctx, `unknown_circuit:${t.id}`, "error", [part.id], part.id, `${name(part)} refers to circuit ${t.id}, which is not in the model`, "assign it to an existing circuit, or restore the circuit");
  }
  if (circuits.length === 0 && dangling.length === 0) {
    emit(ctx, "no_circuit", "warning", [part.id], part.id, `${name(part)} is not on a fire-alarm circuit`, "add it to a circuit with fireAlarm.assignDevices");
    return;
  }
  const accepted = acceptedCircuitTypes(els, part);
  if (accepted === null) return;
  for (const link of circuits) {
    const { circuitType, name: circuitName } = circuitDesign(link);
    if (circuitType === null || accepted.includes(circuitType)) continue;
    emit(
      ctx, `type_mismatch:${link.id}`, "error", [part.id, link.id], part.id,
      `${name(part)} accepts ${accepted.join(" or ")} circuits (its type says so) but is on ${circuitType} circuit ${circuitName}`,
      "move it to a circuit of an accepted type, or correct the type's accepted circuit types",
    );
  }
}

function checkCircuit(ctx: RuleContext, link: ServiceLink): void {
  const els = ctx.model.elements;
  const { name: circuitName, circuitType } = circuitDesign(link);
  const panel = els[link.source.elementId];
  const at = panel?.kind === "part" ? panel.id : (link.members[0]?.elementId ?? link.id);
  if (circuitType === null) {
    emit(ctx, "no_type", "error", [link.id], at, `Circuit ${circuitName} has no valid type; it must be one of ${TYPES}`, "set the circuit type to SLC, NAC or IDC");
  }
  if (panel === undefined) {
    emit(ctx, "unknown_panel", "error", [link.id], at, `Circuit ${circuitName} refers to panel ${link.source.elementId}, which is not in the model`, "assign the circuit to an existing fire-alarm panel");
  } else if (panel.kind !== "part" || fireAlarmRoleOf(els, panel) !== "panel") {
    emit(ctx, "not_a_panel", "error", [link.id, panel.id], at, `Circuit ${circuitName} is assigned to ${name(panel)}, which is not a fire-alarm panel`, "assign the circuit to a fire-alarm control panel");
  }
}

export const fireAlarmRules: readonly RuleDef[] = [
  {
    id: RULE,
    version: 1,
    pack: "electrical",
    severity: "warning",
    title: "A fire-alarm device with no circuit, a circuit with no valid panel or type, or a device on a circuit type it does not accept. Model integrity only: no spacing, capacity or code check",
    scope: "element",
    kinds: ["part", "service_link"],
    reads: ["service_link", "part"],
    run: (ctx, el) => {
      if (el.kind === "part") checkDevice(ctx, el);
      else if (isFireAlarmCircuit(el)) checkCircuit(ctx, el);
    },
  },
];
