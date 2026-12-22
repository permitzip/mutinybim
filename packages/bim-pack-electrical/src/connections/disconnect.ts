// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import {
  builtinPartType, elementsOfKind, executeCommand, linkAdapterId, linkDesign, serviceHasMember,
  type Command, type ModelState, type PartInstance, type ServiceLink,
} from "@permitzip/bim-kernel";
import { distributionOf } from "./systems";

type Batch = Extract<Command, { type: "batch_edits" }>;
type Step = Batch["commands"][number];
const id = z.string().min(1);
export const disconnectPlanInput = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("insert"), equipment: id, disconnectId: id.optional(), mark: id.optional(),
    typeId: id.optional(), fused: z.boolean().optional(), sourceId: id.optional(), positions: z.array(z.number().int().positive()).optional(),
    ratingA: z.number().positive().optional(), downstreamLinkId: id.optional(),
    dxMm: z.number().finite().optional(), dyMm: z.number().finite().optional(), heightMm: z.number().finite().optional(),
  }).strict(),
  z.object({ action: z.literal("remove"), equipment: id }).strict(),
]);
type Request = z.output<typeof disconnectPlanInput>;

class DisconnectProblem extends Error {}

/** One load can have other services. Never guess which of two power inputs to reroute. */
function electricalFeed(links: readonly ServiceLink[], part: PartInstance) {
  const feeds = links.filter((link) => linkAdapterId(link) === "electrical" && serviceHasMember(link, part.id));
  const link = feeds[0];
  if (!link) return undefined;
  const ends = link.members.filter((member) => member.elementId === part.id);
  const member = ends[0];
  if (feeds.length !== 1 || ends.length !== 1 || !member) {
    throw new DisconnectProblem(`Equipment "${part.mark || part.id}" has multiple electrical inputs. Review its feeds before changing a disconnect.`);
  }
  return { link, member };
}

function breakerRating(link: ServiceLink): number | undefined {
  const design = linkDesign(link, "electrical");
  if (design === undefined) return undefined;
  if (design && typeof design === "object" && !Array.isArray(design)) {
    if (!("ratingA" in design) || design.ratingA === undefined) return undefined;
    if (typeof design.ratingA === "number" && Number.isFinite(design.ratingA) && design.ratingA > 0) return design.ratingA;
  }
  throw new DisconnectProblem(`Check the breaker rating on ${link.id} before inserting a disconnect.`);
}

function freeId(model: ModelState, base: string) {
  let result = base;
  for (let n = 2; model.elements[result]; n++) result = base + "-" + n;
  return result;
}

function insert(model: ModelState, part: PartInstance, upstream: ServiceLink | undefined,
  spec: Extract<Request, { action: "insert" }>) {
  const breakerA = upstream && breakerRating(upstream);
  const ratingA = spec.ratingA ?? breakerA ?? 30;
  const dedicated = upstream?.members.length === 1;
  const switchA = dedicated ? Math.max(ratingA, breakerA ?? 0) : ratingA;
  const sourceId = upstream?.source.elementId ?? spec.sourceId;
  let typeId = spec.typeId;
  if (typeId === undefined) {
    const source = sourceId ? model.elements[sourceId] : undefined;
    const system = source?.kind === "part" ? distributionOf(model.elements, source)?.system : null;
    if (sourceId && !system) throw new DisconnectProblem(`Cannot read the supply voltage of "${sourceId}". Include the source and its type and check its voltage and phases.`);
    const voltage = system?.lineToLine ?? 480;
    if (system && (system.phases !== 3 || (voltage !== 208 && voltage !== 480))) {
      throw new DisconnectProblem(`No starter disconnect for ${voltage} V, ${system.phases}-phase. Specify a compatible typeId.`);
    }
    const amps = spec.fused ? (switchA > 60 ? 100 : 60) : (switchA > 30 ? 60 : 30);
    if (switchA > amps) throw new DisconnectProblem(`No starter disconnect rated for ${switchA} A. Specify a compatible typeId.`);
    typeId = `builtin:disconnect-${spec.fused ? "fused" : "nf"}-${amps}-${voltage}@1`;
  }
  const name = part.mark.trim() || part.id;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "eq";
  const disconnectId = spec.disconnectId ?? freeId(model, `disc-${slug}`);
  const mark = spec.mark ?? `SD-${name}`;
  const stored = model.elements[typeId];
  const definition = stored?.kind === "part_type" ? stored.definition : builtinPartType(typeId)?.definition;
  if (!definition) throw new DisconnectProblem(`Include disconnect type "${typeId}" in the model or choose a library switch.`);
  const fields = new Set(definition.instanceParams.map(p => p.name));
  const place: Step = {
    type: "place_part", typeId, partId: disconnectId, mark, levelId: part.levelId,
    ...(stored ? {} : { partType: definition }),
    position: { x: Math.round(part.position.x + (spec.dxMm ?? -900)), y: Math.round(part.position.y + (spec.dyMm ?? 0)) },
    offsetMm: Math.round(spec.heightMm ?? (part.offsetMm || 1200)),
    values: { ...(fields.has("panel_name") ? { panel_name: mark } : {}), ...(fields.has("serves") ? { serves: name } : {}) },
  };
  // Resolve the actual instance, including formula-driven ratings and custom types.
  const trial = executeCommand(model, place);
  if (!trial.ok) throw new DisconnectProblem(trial.error.message);
  const disc = trial.model.elements[disconnectId];
  const info = disc?.kind === "part" ? distributionOf(trial.model.elements, disc) : null;
  if (info?.kind !== "disconnect") throw new DisconnectProblem(`"${typeId}" is not a disconnect switch. Choose a disconnect part type.`);
  if (info.busA === null || info.busA < switchA) throw new DisconnectProblem(`Choose a disconnect switch rated at least ${switchA} A. Check the selected type's switch rating.`);

  const commands: Step[] = [place];
  const member = upstream?.members.find(m => m.elementId === part.id);
  if (upstream) commands.push({ type: "remove_link_members", linkId: upstream.id, elementIds: [part.id] });
  let upstreamLinkId: string | null = null;
  if (upstream && dedicated) {
    // Keep the actual link, its design, breaker positions, port and physical assignments.
    upstreamLinkId = upstream.id;
    commands.push({ type: "add_link_members", linkId: upstream.id, members: [{ elementId: disconnectId }], inferRoleWhenEmpty: true });
  } else if (sourceId) {
    upstreamLinkId = freeId(model, `ckt-${sourceId}-to-${disconnectId}`);
    commands.push({ type: "create_service_link", linkId: upstreamLinkId, sourceId,
      ...(spec.positions ? { positions: spec.positions } : {}), members: [{ elementId: disconnectId }],
      description: `${name} (via ${mark})`, electrical: { ratingA } });
  }
  const downstreamLinkId = spec.downstreamLinkId ?? freeId(model, `ckt-${disconnectId}-to-${slug}`);
  commands.push({ type: "create_service_link", linkId: downstreamLinkId, sourceId: disconnectId,
    members: [member ?? { elementId: part.id }], description: `${name} local feed`, electrical: { ratingA } });
  const command: Batch = { type: "batch_edits", label: `Add local disconnect ${mark}`, commands };
  return { command, result: { disconnectId, mark, typeId, upstreamLinkId, downstreamLinkId } };
}

function remove(model: ModelState, links: readonly ServiceLink[], feed: ReturnType<typeof electricalFeed>) {
  if (!feed) throw new DisconnectProblem("This equipment is not fed from a local disconnect.");
  const { link: downstream, member } = feed;
  const disc = model.elements[downstream.source.elementId];
  if (disc?.kind !== "part" || distributionOf(model.elements, disc)?.kind !== "disconnect") {
    throw new DisconnectProblem("Include the local disconnect and its type and check that it feeds this equipment.");
  }
  const upstream = electricalFeed(links, disc)?.link;
  if (downstream.members.length !== 1 || (upstream && upstream.members.length !== 1)
    || links.some(link => (link.source.elementId === disc.id && link !== downstream)
      || (link !== upstream && serviceHasMember(link, disc.id)))) {
    throw new DisconnectProblem("This switch serves other connections. Review them before removing the disconnect.");
  }
  const commands: Step[] = [];
  const restoredLinkId = upstream?.id ?? null;
  if (restoredLinkId) commands.push({ type: "remove_link_members", linkId: restoredLinkId, elementIds: [disc.id] });
  commands.push({ type: "delete_elements", ids: [downstream.id, disc.id], policy: "cascade" });
  if (restoredLinkId) {
    commands.push({ type: "add_link_members", linkId: restoredLinkId, members: [member], inferRoleWhenEmpty: true });
    const runs = downstream.realizedBy;
    if (runs?.length) {
      const realizedBy = [...new Set([...(upstream?.realizedBy ?? []), ...runs])];
      commands.push({ type: "edit_service_link", linkId: restoredLinkId, realizedBy });
    }
  }
  const command: Batch = { type: "batch_edits", label: `Remove local disconnect ${disc.mark || disc.id}`, commands };
  return { command, result: { removedDisconnectId: disc.id, restoredLinkId } };
}

/** A read-only proposal for the editor and BIMScript. Apply through normal host permissions and undo. */
export function planDisconnect(model: ModelState, input: Request) {
  const parts = elementsOfKind(model.elements, "part");
  const part = parts.find(p => p.id === input.equipment) ??
    parts.find(p => p.mark.trim().toLowerCase() === input.equipment.trim().toLowerCase());
  if (!part) return { refused: `Equipment "${input.equipment}" was not found in the model.` };
  const links = elementsOfKind(model.elements, "service_link");
  try {
    const feed = electricalFeed(links, part);
    return input.action === "insert" ? insert(model, part, feed?.link, input) : remove(model, links, feed);
  } catch (error) {
    if (error instanceof DisconnectProblem) return { refused: error.message };
    throw error;
  }
}
