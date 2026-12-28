import type { PackRefusal } from "../packs/points";
import type { PackSet } from "../packs/set";
import { activePackSet } from "../packs/scope";
import type { BimElement } from "../types";
import { compareGates, gateDigest, gatesOf, type GateComparison, type GatePricing } from "./freeze";
import { readGateBody, type GateElement } from "./records";

/**
 * Two stored gates compared by id (#2261): the design record frozen at one
 * stage against the as-built frozen later, or any two gates of one model.
 * `compareGates` works on two gate bodies; this finds them among the model's
 * records, says which one is missing in words, and refuses a gate whose stored
 * digest no longer matches its body (its totals changed after it was frozen,
 * so they can't be trusted). Read only: nothing is written, and money is
 * worked in the reader's process only, as `compareGates` does.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** One stored gate, as a list of the model's gates shows it. */
export interface GateSummary {
  readonly id: string;
  readonly stageId: string;
  /** What a person reads ("Construction documents", "As built at handover"). */
  readonly label: string;
  readonly purpose: string;
  /** The copy it was frozen on (`main` for the main copy). */
  readonly lineageId: string;
  readonly revision: number;
  /** Who froze it: their display name, else their subject. */
  readonly frozenBy: string;
  /** ISO 8601. */
  readonly frozenAt: string;
  /** `sha256:<hex>` over the gate body, as stored. */
  readonly digest: string;
  /** Whether the stored digest still matches the body. False: the record changed after it was frozen. */
  readonly intact: boolean;
  /** How many quantity lines it holds. */
  readonly quantityLines: number;
}

/** Two gates compared (`compareGateRecords`): the `compareGates` result, with each gate's summary. */
export interface GateRecordComparison extends Omit<GateComparison, "from" | "to"> {
  readonly from: GateSummary;
  readonly to: GateSummary;
}

/** A gate record's summary. */
export function gateSummary(el: GateElement): GateSummary {
  const read = readGateBody(el.gate);
  const body = read.ok ? read.value : el.gate;
  const by = body.frozenBy;
  return {
    id: el.id,
    stageId: body.stageId,
    label: body.label,
    purpose: body.purpose,
    lineageId: body.lineageId,
    revision: body.revision,
    frozenBy: by.displayName !== undefined && by.displayName.trim() !== "" ? by.displayName : by.subject,
    frozenAt: body.frozenAt,
    digest: el.digest,
    intact: gateIntact(el),
    quantityLines: body.totals.quantities.lines.length,
  };
}

/** Whether a gate's stored digest still matches its body, as it was frozen. */
export function gateIntact(el: GateElement): boolean {
  try {
    return el.digest === gateDigest(el.gate);
  } catch (err) {
    console.error("[bim-kernel/lifecycle] a gate's body can't be hashed; read as changed", { id: el.id, err });
    return false;
  }
}

/** The model's gates, oldest first: by revision, then when each was frozen (gates frozen in one script share a revision), then id. */
export function gateSummaries(elements: Elements): GateSummary[] {
  return gatesOf(elements)
    .map(gateSummary)
    .sort((a, b) => a.revision - b.revision || (a.frozenAt < b.frozenAt ? -1 : a.frozenAt > b.frozenAt ? 1 : 0) || a.id.localeCompare(b.id));
}

function gateById(elements: Elements, id: string): GateElement | null {
  return gatesOf(elements).find((g) => g.id === id) ?? null;
}

function missing(elements: Elements, id: string): string {
  const el = Object.hasOwn(elements, id) ? elements[id] : undefined;
  if (el !== undefined) return `${id} is a ${el.kind} record, not a gate`;
  const ids = gateSummaries(elements).map((g) => g.id);
  return ids.length === 0 ? `there is no gate ${id}: this model has no frozen stages yet` : `there is no gate ${id} in this model (its gates: ${ids.join(", ")})`;
}

/**
 * Gate `from` against gate `to`, by record id. Refuses, in words, a gate that
 * isn't in the model, a record that isn't a gate, the same gate twice, and a
 * gate whose digest no longer matches its body.
 */
export function compareGateRecords(elements: Elements, from: string, to: string, pricing?: GatePricing, set: PackSet = activePackSet()): GateRecordComparison | PackRefusal {
  if (from === to) return { refused: `Name two different gates; both are ${from}` };
  const a = gateById(elements, from);
  if (!a) return { refused: `Not compared: ${missing(elements, from)}` };
  const b = gateById(elements, to);
  if (!b) return { refused: `Not compared: ${missing(elements, to)}` };
  for (const g of [a, b]) {
    if (!gateIntact(g)) return { refused: `Not compared: gate ${g.id} no longer matches the digest it was frozen with, so its totals can't be trusted` };
  }
  const cmp = compareGates(a.gate, b.gate, pricing, set);
  return { ...cmp, from: gateSummary(a), to: gateSummary(b) };
}
