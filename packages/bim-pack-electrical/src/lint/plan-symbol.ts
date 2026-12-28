// SPDX-License-Identifier: Apache-2.0
import {
  DETAIL_LEVELS, elementSymbolId, isSolidProgramModel, resolveSymbol, symbolById,
  type ModelState, type PartInstance, type PartTypeElement,
} from "@permitzip/bim-kernel";
import { distributionKindOf } from "../connections/systems";

/** Review ambiguous graphics, never infer electrical properties from lettering.
 * A class symbol wins over both sources in the plan and live legend. */
export function planSymbolConcern(type: PartTypeElement, part: PartInstance, elements: ModelState["elements"]): string | null {
  const def = type.definition;
  if (!def.symbol.length || def.model?.planDisplay === "model") return null;
  const disconnect = def.category === "electrical_equipment" && def.symbol.some(s => s.kind === "text" && /^D[SF]$/i.test(s.text.trim()))
    && distributionKindOf(type, part) === "disconnect";
  const program = def.model && isSolidProgramModel(def.model) ? def.model : undefined;
  const lamps = def.category === "lighting_fixture" ? program?.symbols.filter(s =>
    s.view === "plan" && (s.symbolId === "electrical.plan_downlight" || s.symbolId === "electrical.plan_downlight_em") && symbolById(s.symbolId)) : undefined;
  if (!disconnect && !lamps?.length) return null;
  const override = elementSymbolId(elements, part);
  if (override && symbolById(override)) return null;

  const direct = resolveSymbol(def, part.values);
  for (const level of DETAIL_LEVELS) {
    const marks = direct.filter(s => !s.detailLevels || s.detailLevels.includes(level));
    if (disconnect && !program?.symbols.some(s => s.view === "plan" && s.detailLevels.includes(level))) {
      const label = marks.find(s => s.kind === "text" && /^D[SF]$/i.test(s.text.trim()));
      // Allow the old mounting bar and fuse slash, but leave drawn handles alone.
      const box = marks.find(s => s.kind === "rect" && s.fill !== "solid");
      if (label?.kind === "text" && box?.kind === "rect" && box.size.x > 0 && box.size.y > 0) {
        const inside = (p: { x: number; y: number }) =>
          Math.abs(p.x - box.center.x) <= box.size.x / 2 && Math.abs(p.y - box.center.y) <= box.size.y / 2;
        if (inside(label.at) && marks.every(s => s.kind === "rect" || s.kind === "text" || (s.kind === "line" && inside(s.from) && inside(s.to)))) {
          return "uses a boxed " + label.text.trim() + " for its disconnect";
        }
      }
    }
    if (lamps?.some(s => s.detailLevels.includes(level)) && marks.some(s =>
      (s.kind === "circle" || s.kind === "rect") && s.fill && s.center.x === 0 && s.center.y === 0 &&
      (s.kind === "circle" ? s.radius > 0 : s.size.x > 0 && s.size.y > 0))) {
      return "layers a custom fixture body over a downlight at " + level + " detail";
    }
  }
  return null;
}
