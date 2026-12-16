import { z } from "zod";
import { parseConductorSize, resolveNecEdition, type NecEdition } from "@permitzip/bim-calc";
import { elementsOfKind, isKnownServiceRole, linkAdapterId, serviceLinksByRun, type ModelState, type ServiceLink } from "@permitzip/bim-kernel";
import type { PackReadDef, PackReadScope } from "@permitzip/bim-kernel/packs";
import { linkConstruction } from "../catalog/feeder-types";
import { conduitProduct, conduitTradeSize } from "../conduit/products";
import { installedConduitFill, type FillConductor } from "./nec";

type Elements = ModelState["elements"];

// A jurisdiction alone does not identify the adopted local amendments. Do not
// promote draft, superseded, ambiguous or non-NEC records to governing editions.
function recordedNec(elements: Elements): NecEdition | null {
  const records = elementsOfKind(elements, "determination").filter(({ determination: d }) =>
    d.subject.kind === "model" && d.status === "recorded" && d.key === "code_of_record.electrical");
  if (records.length !== 1) return null;
  const { value, edition } = records[0]!.determination;
  const name = String(value).trim();
  const years = new Set(`${name} ${edition ?? ""}`.match(/\b(?:19|20)\d\d\b/g));
  if (years.size !== 1 || !/^(?:NEC|NFPA\s*70|National Electrical Code)(?:\s+\d{4})?$/i.test(name)) return null;
  const resolved = resolveNecEdition({ projectAdoption: { codeName: name, edition: edition ?? name, status: "confirmed" } });
  return resolved.ok ? resolved.edition : null;
}

/** One complete set per link. A segment assignment alone cannot tell us
 * which parallel set, shared neutral or shared ground occupies a raceway. */
function inventory(elements: Elements, link: ServiceLink): FillConductor[] | string {
  if (linkAdapterId(link) !== "electrical" || link.trade !== "electrical" || !isKnownServiceRole(link.role)) return "The assignment is not an electrical circuit or feeder.";
  const { conductors, feederType } = linkConstruction(elements, link);
  if (!conductors) return "The assigned link has no conductor inventory.";
  if (conductors.sets !== 1) return "Parallel sets need explicit allocation to individual raceways.";
  const positions = link.source.positions;
  if (!positions.length || positions.length > 3 || positions.some((p) => !Number.isSafeInteger(p) || p < 1) || new Set(positions).size !== positions.length) return "Breaker positions are missing or ambiguous.";
  if (typeof feederType?.insulation !== "string") return "No recorded conductor insulation for the assigned link.";
  if (positions.length !== feederType.poles) return "The breaker and feeder type disagree on pole count.";
  const insulation = feederType.insulation.trim().toUpperCase();
  if (insulation !== "THHN" && insulation !== "XHHW-2") return "Unsupported insulation or cable assembly.";
  const size = (value: unknown) => typeof value === "string" ? parseConductorSize(value) : null;
  const phase = size(conductors.phaseSize);
  const neutral = size(conductors.neutralSize);
  const ground = size(conductors.groundSize);
  if (!phase || !neutral || !ground) return "Confirm the phase, neutral and ground inventory and sizes.";
  return [
    { role: "phase", size: phase, insulation, count: positions.length },
    { role: "neutral", size: neutral, insulation, count: 1 },
    { role: "EGC", size: ground, insulation, count: 1 },
  ];
}

/**
 * One reader per complete model snapshot or lint pass. Index assignments once
 * and visit each segment's own links. No topology or route inference.
 * NEC Chapter 9 Tables 1, 4 and 5. Built-in data needs licensed review.
 */
export function conduitFillReader(model: Pick<ModelState, "elements">) {
  const { elements } = model;
  const assignments = serviceLinksByRun(elements);
  const nec = recordedNec(elements);
  return (segmentId: string) => {
    const segment = elements[segmentId];
    const links = segment?.kind === "run_segment" ? assignments.get(segment.id) ?? [] : [];
    const subject = { segmentId, linkIds: links.map((l) => l.id), edition: nec?.edition ?? null };
    const unknown = (reason: string) => ({ ...subject, status: "unverified" as const, reason });
    if (segment?.kind !== "run_segment" || segment.domain !== "conduit" || segment.size.shape !== "conduit") return unknown("Select a modeled conduit segment.");
    const { conduitType, tradeSizeMm } = segment.size;
    if (conduitProduct(conduitType)?.isCable) return unknown("Cable assemblies require their own dimensions and rules.");
    if (conduitType === "pvc") return unknown("The modeled PVC segment has no recorded schedule (40 or 80).");
    if (conduitType !== "emt") return unknown(`No installed Table 4 data for ${conduitType.toUpperCase()}.`);
    const trade = conduitTradeSize(tradeSizeMm);
    if (!trade) return unknown("Unlisted trade size.");
    if (!links.length) return unknown("No circuits or feeders assigned to this segment.");
    if (!nec) return unknown("Record one supported model NEC edition in the Code Study.");
    const { start, end } = segment;
    const lengthMm = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
    if (!Number.isFinite(lengthMm) || lengthMm <= 0) return unknown("Confirm the modeled segment length.");
    // Unit conversion and subtracting model coordinates can put exactly 609.6 mm just over the limit.
    if (lengthMm <= 24 * 25.4 + 1e-6) {
      return unknown("For segments up to 24 inches, check possible nipple exceptions separately.");
    }
    const conductors: FillConductor[] = [];
    for (const link of links) {
      const wires = inventory(elements, link);
      if (typeof wires === "string") return unknown(`${link.id}: ${wires}`);
      conductors.push(...wires);
    }
    const result = installedConduitFill(nec, conduitType, trade.metric, conductors);
    return { ...subject, conduitType, ...result };
  };
}

const fillInput = z.object({ segmentId: z.string().trim().min(1).max(200) }).strict();

/** A slice without all service links could mistake a shared conduit for an empty one. */
export function conduitFillReadIssue(scope?: PackReadScope): string | null {
  const missing = ["run_segment", "service_link", "service_catalog", "determination"].filter((kind) => !scope?.holdsAll(kind));
  return missing.length ? `Conduit fill needs complete reads of ${missing.join(", ")}. Include them in reads.kinds or use reads.all.` : null;
}

export const MODELED_CONDUIT_FILL_READ: PackReadDef = {
  id: "electrical.conduit_fill",
  label: "Check conductor fill of a modeled conduit by segmentId (NEC Chapter 9, needs licensed review)",
  run(model, input, scope) {
    const parsed = fillInput.safeParse(input);
    if (!parsed.success) return { refused: "Provide one conduit segmentId." };
    const issue = conduitFillReadIssue(scope);
    if (issue) return { refused: issue };
    return conduitFillReader(model)(parsed.data.segmentId);
  },
};
