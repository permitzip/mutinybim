// SPDX-License-Identifier: Apache-2.0
import type { BimElement, Command, ModelState } from "@permitzip/bim-kernel";
import { evaluateSiteStatistics, zoningLimitText, type SiteStatisticsResult } from "@permitzip/bim-pack-civil";

export const ZONING_LIMIT_NOTE = "note-c100-zoning-limits";

const WORDS = { option: "GIVEN FOR THIS RUN", parcel: "SET ON THE PARCEL", built_in: "NOT SET, BUILT-IN VALUE" } as const;

const sources = (stats: SiteStatisticsResult) => stats.limits.map((l) => ({ runs: [{ text: `${zoningLimitText(l).toUpperCase()}: ${WORDS[l.source]}.` }] }));

/** C-100: where each zoning limit in the summary comes from, and what the same parcel reads with none set. */
export function zoningLimitNote(model: ModelState): Command {
  const stats = evaluateSiteStatistics(model);
  const parcel = stats.parcelId ? model.elements[stats.parcelId] : undefined;
  const bare = parcel ? evaluateSiteStatistics({ elements: { ...model.elements, [parcel.id]: { ...parcel, values: {} } as BimElement } }) : null;
  return {
    type: "create_text_note", itemId: ZONING_LIMIT_NOTE, ownerId: "sheet-c100", at: { x: 573, y: 470 }, width: 160, textSize: 2.5,
    paragraphs: [
      { runs: [{ text: "WHERE THE ZONING LIMITS COME FROM", bold: true }] },
      ...sources(stats),
      ...(bare ? [{ runs: [{ text: "THE SAME PARCEL WITH NO LIMITS SET", bold: true }] }, ...sources(bare)] : []),
      { runs: [{ text: "A LIMIT THAT IS NOT SET NEVER PRINTS PASS OR FAIL ABOVE. SET THE ORDINANCE'S FIGURES WITH civil.setZoningRequirements." }] },
    ],
  };
}
