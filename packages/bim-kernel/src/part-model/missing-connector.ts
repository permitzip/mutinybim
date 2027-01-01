import { resolveConnectors, type PartTypeDefinition } from "../parts";
import { connectorDomainOf, systemRules } from "../routing/rules";
import { AIR_RUN_DOMAIN } from "../routing/types";
import type { PartInstance } from "../types";

/** The most connectors a refusal names. */
const MOST_NAMED = 12;

/**
 * Why a run can't join a port a part doesn't have: the ports it has, each with what it carries, and, when none of them
 * takes this kind of run, that the gap is in its part type. `domain` is the connector domain the run needs; null when
 * nobody has said, where a part with no port for a fluid has the gap.
 */
export function missingConnectorReason(name: string, part: Pick<PartInstance, "values">, definition: PartTypeDefinition, connectorId: string, domain: string | null): string {
  const has = resolveConnectors(definition, part.values);
  const named = has.slice(0, MOST_NAMED).map((c) => `${c.id} (${systemRules(c.systemKind).label.toLowerCase()})`).join(", ");
  const list = has.length === 0 ? "it has none" : `its connectors are ${named}${has.length > MOST_NAMED ? ", …" : ""}`;
  const gap = has.some((c) => (domain === null ? c.domain === "pipe" || c.domain === connectorDomainOf(AIR_RUN_DOMAIN) : c.domain === domain))
    ? ""
    : `. Its part type, ${`${definition.familyName} ${definition.typeName}`.trim()}, has no ${domain ?? "pipe or air"} connector at all. Add the ones the product has to the type, at the places and sizes its maker's drawing gives (in a script, parts.addConnectors), and every one already placed gets them`;
  return `${name} has no connector ${connectorId}; ${list}${gap}`;
}
