// SPDX-License-Identifier: Apache-2.0
import { serviceHasMember } from "../connections/links";
import { linkAdapterId, type ServiceLink } from "../connections/types";
import type { BimElement, PartInstance } from "../types";

import { activeServiceRegistry, type ServiceRegistry } from "../services/registry";
import type { ServiceAdapterId } from "../services/types";

type Elements = Readonly<Record<string, BimElement>>;
type Supply = { readonly label: string; readonly basis: string };
const byRegistry = new WeakMap<ServiceRegistry, ReadonlyMap<ServiceAdapterId, Supply | null>>();

/** Only a service that opts in can name an adapter's links. Conflicting rows cannot pick a label by insertion order. */
function supplies(registry: ServiceRegistry) {
  const cached = byRegistry.get(registry);
  if (cached) return cached;
  const map = new Map<ServiceAdapterId, Supply | null>();
  for (const row of registry.rows) {
    if (!row.adapter || !row.assetSupplyBasis) continue;
    map.set(row.adapter, map.has(row.adapter) ? null : { label: row.label, basis: row.assetSupplyBasis });
  }
  byRegistry.set(registry, map);
  return map;
}

/** A supply chain longer than this is reported, not walked further. */
export const ASSET_FEED_CHAIN_MAX = 32;

/** One step of a supply chain: a link and the equipment it comes from. */
export interface AssetFeedStep {
  /** The service link. */
  readonly linkId: string;
  /** How the link is written: its source and positions (`MDP-2,4,6`), else `T-1 to LP-1`. */
  readonly link: string;
  /** The link's stored role. */
  readonly role: string;
  /** The equipment the link comes from. */
  readonly sourceId: string;
  /** The source's mark, else its id. */
  readonly source: string;
}

/** A supply system an asset is on: the link serving it and the chain above it. */
export interface AssetSupplySystem {
  /** The link that serves the asset. */
  readonly id: string;
  /** `Power: MDP-2,4,6 > T-1`, from the top of the chain down to the asset's own link. */
  readonly name: string;
  /** The asset's connectors the link serves. */
  readonly connectors: readonly string[];
  /** The asset's own link first, then each link above it. */
  readonly chain: readonly AssetFeedStep[];
  /** True when the chain reached a source nothing feeds; false when it stopped early (see the register's problems). */
  readonly complete: boolean;
}

const markOf = (el: BimElement | undefined, id: string): string => (el?.kind === "part" && el.mark.trim() ? el.mark.trim() : id);

function step(elements: Elements, link: ServiceLink): AssetFeedStep {
  const sourceId = link.source.elementId;
  const source = markOf(elements[sourceId], sourceId);
  let text = source;
  if (link.source.positions.length > 0) text = `${source}-${[...link.source.positions].sort((a, b) => a - b).join(",")}`;
  else {
    const first = link.members[0];
    if (first) text = `${source} to ${markOf(elements[first.elementId], first.elementId)}`;
  }
  return { linkId: link.id, link: text, role: link.role, sourceId, source };
}

/**
 * The supply links serving a part's connectors, by connector id. A connector
 * that names a link the model doesn't hold, or a link that doesn't list it
 * back, is a problem and gives nothing. Other trades' links are skipped.
 */
function linksServing(elements: Elements, part: PartInstance, problems: string[], who: string, adapter?: ServiceAdapterId): { readonly connector: string; readonly link: ServiceLink }[] {
  const out: { connector: string; link: ServiceLink }[] = [];
  for (const connector of Object.keys(part.served ?? {}).sort()) {
    const id = part.served?.[connector] ?? "";
    const link = elements[id];
    if (link?.kind !== "service_link") {
      problems.push(`${who}connector ${connector} is served from ${id || "a blank link id"}, which ${link ? `is a ${link.kind.replace(/_/g, " ")}, not a service link` : "isn't in the model"}, so no system is read from it`);
      continue;
    }
    if (adapter !== undefined && linkAdapterId(link) !== adapter) continue;
    if (!serviceHasMember(link, part.id, connector)) {
      problems.push(`${who}connector ${connector} names ${step(elements, link).link} (${link.id}), but that link doesn't list it, so no system is read from it`);
      continue;
    }
    out.push({ connector, link });
  }
  return out;
}

/** The chain above one link: that link, then the link serving its source, until a source nothing feeds. */
function chainFrom(elements: Elements, first: ServiceLink, part: PartInstance, problems: string[]): { readonly chain: AssetFeedStep[]; readonly complete: boolean } {
  const chain: AssetFeedStep[] = [];
  const seen = new Set<string>([part.id]);
  let link: ServiceLink = first;
  for (;;) {
    const s = step(elements, link);
    chain.push(s);
    const source = elements[s.sourceId];
    if (source?.kind !== "part") {
      problems.push(`the source of ${s.link} (${link.id}), ${s.sourceId}, ${source ? `is a ${source.kind.replace(/_/g, " ")}, not a part` : "isn't in the model"}, so the chain above it can't be read`);
      return { chain, complete: false };
    }
    if (seen.has(source.id)) {
      problems.push(`the supply chain loops back to ${s.source} at ${s.link}, so it stops there`);
      return { chain, complete: false };
    }
    seen.add(source.id);
    const before = problems.length;
    const above = linksServing(elements, source, problems, `${s.source}: `, linkAdapterId(first));
    const candidates = [...new Map(above.map((a) => [a.link.id, a.link])).values()];
    const [next] = candidates;
    if (!next) return { chain, complete: problems.length === before };
    if (candidates.length > 1) {
      const names = candidates.map((f) => step(elements, f).link).sort();
      problems.push(`${s.source} is fed by more than one link (${names.join(", ")}), so the chain stops there`);
    }
    // A broken parallel link could also supply this part. Never imply the remaining route is unique.
    if (problems.length !== before) return { chain, complete: false };
    if (chain.length >= ASSET_FEED_CHAIN_MAX) {
      problems.push(`the supply chain is longer than ${ASSET_FEED_CHAIN_MAX} links, so it stops at ${s.source}`);
      return { chain, complete: false };
    }
    link = next;
  }
}

/** Trace each incoming supply independently. Stay on its adapter above the asset. */
export function assetSupplySystems(elements: Elements, part: PartInstance, problems: string[]): { systems: AssetSupplySystem[]; bases: string[] } {
  const byLink = new Map<string, { link: ServiceLink; connectors: string[] }>();
  const bases = new Set<string>();
  for (const { connector, link } of linksServing(elements, part, problems, "")) {
    const entry = byLink.get(link.id) ?? { link, connectors: [] };
    entry.connectors.push(connector);
    byLink.set(link.id, entry);
  }
  const systems: AssetSupplySystem[] = [];
  if (!byLink.size) return { systems, bases: [] };
  const labels = supplies(activeServiceRegistry());
  for (const { link, connectors } of byLink.values()) {
    const adapter = linkAdapterId(link);
    const profile = labels.get(adapter);
    if (profile === null) problems.push(`Multiple services name the supply for ${adapter}, so ${link.id} has no unique system`);
    if (!profile) continue;
    const { chain, complete } = chainFrom(elements, link, part, problems);
    const name = `${profile.label}: ${[...chain].reverse().map((s) => s.link).join(" > ")}`;
    bases.add(profile.basis);
    systems.push({ id: link.id, name, connectors, chain, complete });
  }
  return { systems, bases: [...bases].sort() };
}
