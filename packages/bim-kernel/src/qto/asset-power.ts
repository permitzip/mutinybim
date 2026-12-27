// SPDX-License-Identifier: Apache-2.0
import { serviceHasMember } from "../connections/links";
import { SERVICE_TRADES, linkAdapterId, type ServiceLink } from "../connections/types";
import type { BimElement, PartInstance } from "../types";

/**
 * The electrical system an asset is on (#2263), read from its served-from
 * links: the circuit or feeder that serves one of its connectors, then the
 * feeder that serves that circuit's source, and so on up to a source nothing
 * feeds (the service equipment). A panel, a transformer or a switchboard has
 * no joined run, so this is where its system comes from; a device or a
 * water heater on a circuit gets it too.
 *
 * Nothing is guessed. A link a part names that isn't in the model, or that
 * doesn't list the part back, is reported and gives no system. A chain that
 * stops early (its source is gone, it loops, a source is fed twice) keeps
 * the steps it could read, says it isn't complete and reports why.
 *
 * Names are the parts' marks (as the register's rows are) and each link's
 * positions (`MDP-2,4,6`), so the read is the same whichever add-ons are on.
 * A leaf over the model: it imports no field resolver.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** The served-from trade this read walks: power. Other trades' links (fire alarm loops, plumbing) are not read here. */
const POWER = SERVICE_TRADES[0];
/** A feeder chain longer than this is reported, not walked further. */
export const ASSET_FEED_CHAIN_MAX = 32;

/** One step of a feeder chain: a link and the equipment it comes from. */
export interface AssetFeedStep {
  /** The service link (a branch circuit or a feeder). */
  readonly linkId: string;
  /** How the link is written: its source and positions (`MDP-2,4,6`), else `T-1 to LP-1`. */
  readonly link: string;
  /** `branch` or `feeder`, as stored. */
  readonly role: string;
  /** The equipment the link comes from. */
  readonly sourceId: string;
  /** The source's mark, else its id. */
  readonly source: string;
}

/** An electrical system an asset is on: the link serving it and the chain above it. */
export interface AssetPowerSystem {
  /** The link that serves the asset. */
  readonly id: string;
  /** `Power: MDP-2,4,6 > T-1`, from the top of the chain down to the asset's own link. */
  readonly name: string;
  /** The asset's connectors the link serves. */
  readonly connectors: readonly string[];
  /** The asset's own link first, then each feeder above it. */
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
 * The power links serving a part's connectors, by connector id. A connector
 * that names a link the model doesn't hold, or a link that doesn't list it
 * back, is a problem and gives nothing. Other trades' links are skipped.
 */
function powerLinksServing(elements: Elements, part: PartInstance, problems: string[], who: string): { readonly connector: string; readonly link: ServiceLink }[] {
  const out: { connector: string; link: ServiceLink }[] = [];
  for (const connector of Object.keys(part.served ?? {}).sort()) {
    const id = part.served?.[connector] ?? "";
    const link = elements[id];
    if (link?.kind !== "service_link") {
      problems.push(`${who}connector ${connector} is served from ${id || "a blank link id"}, which ${link ? `is a ${link.kind.replace(/_/g, " ")}, not a circuit or feeder` : "isn't in the model"}, so no system is read from it`);
      continue;
    }
    if (linkAdapterId(link) !== POWER) continue;
    if (!serviceHasMember(link, part.id, connector)) {
      problems.push(`${who}connector ${connector} names ${step(elements, link).link} (${link.id}), but that link doesn't list it, so no system is read from it`);
      continue;
    }
    out.push({ connector, link });
  }
  return out;
}

/** The chain above one link: that link, then the feeder serving its source, until a source nothing feeds. */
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
      problems.push(`the feeder chain loops back to ${s.source} at ${s.link}, so it stops there`);
      return { chain, complete: false };
    }
    seen.add(source.id);
    const before = problems.length;
    const above = powerLinksServing(elements, source, problems, `${s.source}: `);
    // A source with a link it can't read may be fed through it: the chain isn't known to end here.
    if (above.length === 0) return { chain, complete: problems.length === before };
    const feeders = [...new Map(above.map((a) => [a.link.id, a.link])).values()];
    if (feeders.length > 1) {
      problems.push(`${s.source} is fed by more than one link (${feeders.map((f) => step(elements, f).link).join(", ")}); the chain follows ${step(elements, feeders[0] as ServiceLink).link}`);
    }
    if (chain.length >= ASSET_FEED_CHAIN_MAX) {
      problems.push(`the feeder chain is longer than ${ASSET_FEED_CHAIN_MAX} links, so it stops at ${s.source}`);
      return { chain, complete: false };
    }
    link = feeders[0] as ServiceLink;
  }
}

/** How a power system is written: `Power: ` and its chain from the top down. */
export function assetPowerName(chain: readonly AssetFeedStep[]): string {
  return `Power: ${[...chain].reverse().map((s) => s.link).join(" > ")}`;
}

/**
 * The electrical systems a placed part is on, one for each power link
 * serving it, in connector order. Problems (links it can't read, chains that
 * stop early) are pushed onto `problems` in words.
 */
export function assetPowerSystems(elements: Elements, part: PartInstance, problems: string[]): readonly AssetPowerSystem[] {
  const byLink = new Map<string, { link: ServiceLink; connectors: string[] }>();
  for (const { connector, link } of powerLinksServing(elements, part, problems, "")) {
    const entry = byLink.get(link.id) ?? { link, connectors: [] };
    entry.connectors.push(connector);
    byLink.set(link.id, entry);
  }
  return [...byLink.values()].map(({ link, connectors }) => {
    const { chain, complete } = chainFrom(elements, link, part, problems);
    return { id: link.id, name: assetPowerName(chain), connectors, chain, complete };
  });
}
