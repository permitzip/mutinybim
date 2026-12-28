// SPDX-License-Identifier: Apache-2.0
import { elementsOfKind, paramValue, sheetReferenceKey, type ModelState } from "@permitzip/bim-kernel";

/** Only explicit citations in editable instance text. A bare number can be a mark or a size. */
export function sheetCitationUpdates(model: ModelState, sheetId: string, number: string) {
  const sheet = model.elements[sheetId];
  const updates: { id: string; values: Record<string, string> }[] = [];
  if (sheet?.kind !== "sheet" || sheet.deleted || sheet.number.trim() === number.trim()) return updates;
  const literal = sheet.number.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!literal) return updates;
  // Whitespace can be part of a live sheet number. A reference to M-101 A
  // must stay with that sheet when M-101 changes.
  const key = sheetReferenceKey(sheet.number);
  const longer = elementsOfKind(model.elements, "sheet")
    .filter(other => !other.deleted && other.id !== sheetId)
    .map(other => sheetReferenceKey(other.number))
    .filter(other => other.startsWith(key));
  if (longer.includes(key)) return updates;
  // A suffix, decimal or detail path may identify a different drawing.
  const citation = new RegExp(`(\\bsheet\\s+)${literal}(?=$|[\\s,;:)]|[.!?](?=\\s|$))|(\\bsee\\s+)${literal}(?=\\s+notes?\\b)`, "gi");
  for (const part of elementsOfKind(model.elements, "part")) {
    const type = model.elements[part.typeId];
    if (type?.kind !== "part_type") continue;
    const values: Record<string, string> = {};
    for (const param of type.definition.instanceParams) {
      if (param.kind !== "text" || param.formula) continue;
      const value = paramValue(type.definition, part.values, param.name);
      if (typeof value !== "string") continue;
      const next = value.replace(citation, (match, sheetPrefix: string | undefined, seePrefix: string | undefined, offset: number) => {
        const prefix = sheetPrefix ?? seePrefix ?? "";
        if (longer.length) {
          const rest = value.slice(offset + prefix.length).toLowerCase();
          if (longer.some(other => rest.startsWith(other))) return match;
        }
        return prefix + number.trim();
      });
      if (next !== value) values[param.name] = next;
    }
    if (Object.keys(values).length) updates.push({ id: part.id, values });
  }
  return updates.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
