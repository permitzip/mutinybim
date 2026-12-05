import type { BimElement, ElementId, ModelState } from "../types";
import { organizationMembersOf } from "./members";
import { isOrganized, organizationOf, phaseCreatedOf, phaseDemolishedOf, type Organization } from "./model";

export function phaseName(org: Organization, phaseId: string): string {
  const i = org.phaseIndex.get(phaseId);
  return (i === undefined ? undefined : org.phases[i]?.entry.name) ?? phaseId;
}

/** A demolition in the same phase is temporary and is allowed. */
export function phaseOrderProblem(org: Organization, created: string, demolished: string | null): string | null {
  if (demolished === null || (org.phaseIndex.get(demolished) ?? 0) >= (org.phaseIndex.get(created) ?? 0)) return null;
  return `It can't be demolished in "${phaseName(org, demolished)}": it is created in "${phaseName(org, created)}", which comes later.`;
}

function isPhase(el: BimElement | undefined): boolean {
  return el?.kind === "organization" && el.entry.type === "phase";
}

/** Check the combined phase sequence the branch's individual commands couldn't see. */
export function mergedPhaseOrderProblem(before: ModelState, after: ModelState, writes: readonly ElementId[]): { id: ElementId; message: string } | null {
  const candidates = new Set<ElementId>();
  let editedPhase = false;
  for (const id of writes) {
    const was = before.elements[id];
    const now = after.elements[id];
    if (was === now) continue;
    editedPhase ||= isPhase(was) || isPhase(now);
    if (now?.phaseDemolished !== undefined && (now.phaseCreated !== was?.phaseCreated || now.phaseDemolished !== was?.phaseDemolished)) candidates.add(id);
  }
  if (!editedPhase && candidates.size === 0) return null;

  const priorOrg = organizationOf(before);
  const org = organizationOf(after);
  const orderChanged = editedPhase && (org.phases.length !== priorOrg.phases.length || org.phases.some((phase, i) => phase.id !== priorOrg.phases[i]?.id));
  // A reordered phase can affect untouched elements. Use the same demolition index as the direct phase reorder.
  if (orderChanged) for (const id of organizationMembersOf(before.elements).demolished) candidates.add(id);

  for (const id of candidates) {
    const el = after.elements[id];
    if (!el || !isOrganized(el) || ("deleted" in el && el.deleted)) continue;
    const created = phaseCreatedOf(org, el);
    const demolished = phaseDemolishedOf(org, el);
    const message = phaseOrderProblem(org, created, demolished);
    if (!message) continue;
    // Do not block unrelated work because a saved model already had the same problem.
    const old = before.elements[id];
    if (old && isOrganized(old) && !("deleted" in old && old.deleted) && phaseCreatedOf(priorOrg, old) === created && phaseDemolishedOf(priorOrg, old) === demolished && phaseOrderProblem(priorOrg, created, demolished)) continue;
    return { id, message };
  }
  return null;
}
