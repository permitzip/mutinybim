import { connectorFormulaFailures } from "./part-connector-failures";
import { connectorOpening, localBounds, resolveConnector, resolveConnectors, resolveGeometry, resolveSymbol, type ResolvedConnector, type ResolvedPrimitive, type ResolvedSymbol } from "./parts";
import { mountedConnectors, mountedGeometry, mountedSymbol } from "./part-mount";
import { intakeOf, intakePrimitives, intakeSymbols } from "./part-model/intake-hood";
import type { PartInstance, PartTypeElement } from "./types";

/**
 * A placed part's connectors, solids and plan symbol in its own plan frame
 * (before plan rotation): the type's, with the part's mount and its hoods,
 * louvers and screens. Everything that draws or connects a placed part reads
 * these, so the live 3D, the printed drawing and routing agree.
 */

type Placed = Pick<PartInstance, "values" | "mount" | "intakes"> & Partial<Pick<PartInstance, "planned">>;

/**
 * A planned part (placement/types.ts) is not in the drawing yet: it has no
 * connectors to route to, no solids and no plan symbol until it is placed.
 */
export function placedConnectors(type: PartTypeElement, part: Placed): ResolvedConnector[] {
  if (part.planned !== undefined) return [];
  return mountedConnectors(resolveConnectors(type.definition, part.values), part.mount);
}

/**
 * The openings a hood, louver or screen covers, and those whose place or size can't be worked out. No other connector is
 * read, nor a covered one's ratings: nothing drawn depends on them.
 */
function coveredOpenings(type: PartTypeElement, part: Placed): { readonly ports: ResolvedConnector[]; readonly failed: { readonly label: string; readonly reason: string }[] } {
  const ports: ResolvedConnector[] = [];
  const failed: { label: string; reason: string }[] = [];
  if (part.planned !== undefined) return { ports, failed };
  for (const c of type.definition.connectors) {
    if (intakeOf(c, part.intakes) === null) continue;
    const port = resolveConnector(type.definition, part.values, connectorOpening(c));
    const [err] = connectorFormulaFailures(port);
    if (err) failed.push({ label: c.label, reason: err.message });
    else ports.push(port);
  }
  return { ports: mountedConnectors(ports, part.mount), failed };
}

/** The hoods, louvers and screens that aren't drawn, because their opening's size or place can't be worked out, and why. */
export function missingIntakes(type: PartTypeElement, part: Placed): readonly { readonly label: string; readonly reason: string }[] {
  return coveredOpenings(type, part).failed;
}

/** Just the hoods, louvers and screens: drawn beside a modeled part's mesh. One with no size is left off (`missingIntakes`). */
export function placedIntakePrimitives(type: PartTypeElement, part: Placed): ResolvedPrimitive[] {
  return intakePrimitives(coveredOpenings(type, part).ports, part.intakes);
}

/** The part's primitives (a modeled part's feature bounds) plus its hoods, louvers and screens. */
export function placedGeometry(type: PartTypeElement, part: Placed): ResolvedPrimitive[] {
  if (part.planned !== undefined) return [];
  return [...mountedGeometry(resolveGeometry(type.definition, part.values), part.mount), ...placedIntakePrimitives(type, part)];
}

/** Throws a `FormulaError` when the symbol can't be worked out; a plan then draws the body and says so (`resolvePartPlan`). */
export function placedSymbol(type: PartTypeElement, part: Placed): ResolvedSymbol[] {
  if (part.planned !== undefined) return [];
  const own = resolveSymbol(type.definition, part.values);
  const bounds = part.mount === "on_side" ? localBounds(mountedGeometry(resolveGeometry(type.definition, part.values), part.mount)) : null;
  return [...mountedSymbol(own, part.mount, bounds), ...intakeSymbols(coveredOpenings(type, part).ports, part.intakes)];
}
