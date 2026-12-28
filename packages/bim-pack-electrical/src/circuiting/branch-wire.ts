// SPDX-License-Identifier: Apache-2.0
import { NEC_EDITIONS, necEdition, parseConductorSize, resolveNecEdition, sizeIndex, type NecEdition } from "@permitzip/bim-calc";
import { elementsOfKind, linkAdapterId, type ConductorSet, type ModelState, type ServiceLink } from "@permitzip/bim-kernel";
import { necRulesFor } from "../calc/aggregation-rules";
import { equipmentGround } from "../calc/nec";
import { electricalLinkDesign } from "../catalog/feeder-types";
import { readModelElectricalCodeRecord } from "../connections/recorded-code";

// A panel may have a schedule edition even before the project's Code Study.
// Never choose between conflicting editions or displace a recorded code.
function wireEdition(model: ModelState, panelId: string): NecEdition | null {
  const { adoption, jurisdiction } = readModelElectricalCodeRecord(model);
  if (adoption || jurisdiction) {
    const result = resolveNecEdition({ ...(adoption ? { projectAdoption: adoption } : {}), ...(jurisdiction ? { jurisdiction } : {}) });
    if (result.ok) return result.edition;
    if (adoption) return null;
  }
  let edition: NecEdition | null = null;
  for (const view of elementsOfKind(model.elements, "view")) {
    const form = view.props?.formSchedule;
    if (form?.kind !== "panel" || form.elementId !== panelId) continue;
    const year = NEC_EDITIONS.find(y => form.rules === "nec-" + y);
    if (!year) continue;
    if (edition && edition.edition !== year) return null;
    edition = necEdition(year);
  }
  return edition;
}

/** Single-set branch override for voltage drop. Start at the breaker's minimum,
 * never the last override. Preserve a deliberately larger equipment ground. */
export function branchWireForVoltageDrop(model: ModelState, link: ServiceLink, phaseSize: string, material: ConductorSet["material"], ratingA: number | null, edition?: NecEdition | null) {
  if (link.role !== "branch" || linkAdapterId(link) !== "electrical") return { refused: "Choose an electrical branch circuit." };
  const design = electricalLinkDesign(link);
  const old = design?.conductors;
  if (design?.feederType || (old && old.sets !== 1)) return { refused: "Check the ground separately for a wire type or parallel sets." };
  if (!ratingA || !Number.isFinite(ratingA) || ratingA <= 0) return { refused: "Enter the breaker rating to size the equipment ground." };
  const nec = edition ?? wireEdition(model, link.source.elementId);
  if (!nec) return { refused: "Choose an NEC edition to size the equipment ground." };
  const base = necRulesFor(nec).conductorsFor?.(ratingA, material);
  const minimum = base && parseConductorSize(base.phaseSize);
  const phase = parseConductorSize(phaseSize);
  if (!base?.groundSize || !minimum || !phase) return { refused: "Check the breaker and wire size against the NEC tables." };
  if (sizeIndex(phase) < sizeIndex(minimum)) return { refused: "The selected wire is smaller than the breaker minimum of #" + minimum + "." };
  const ground = equipmentGround(nec, ratingA, material === "cu" ? "copper" : "aluminum", minimum, phase);
  if (!ground) return { refused: "No equipment ground was found for this breaker." };
  const prior = old?.groundSize && parseConductorSize(old.groundSize);
  if (old?.groundSize && !prior) return { refused: "Check the existing equipment ground size before changing wire." };
  const groundSize = prior && sizeIndex(prior) > sizeIndex(ground.size) ? prior : ground.size;
  // A matching neutral follows the phase. A separately specified neutral stays separate.
  const neutralSize = old?.neutralSize && old.neutralSize === old.phaseSize ? phase : old?.neutralSize;
  const conductors: ConductorSet = { sets: 1, material, phaseSize: phase, ...(neutralSize ? { neutralSize } : {}), groundSize };
  return { conductors, edition: nec.edition, minimum, tableGround: ground.tableSize };
}
