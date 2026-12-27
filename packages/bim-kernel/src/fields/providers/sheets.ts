import { PARAM_UNIT_BINDINGS } from "@permitzip/bim-units";
import { disciplineOnDrawings } from "../../disciplines/registry";
import { compareSheetReportOrder, suggestSheetDiscipline } from "../../drawing/set-order";
import { activePackSet } from "../../packs/scope";
import type { PackSet } from "../../packs/set";
import type { FieldProvider, FieldReadContext } from "../../registry/types";
import { elementsOfKind } from "../../store";
import type { BimElement, Sheet } from "../../types";
import { locked } from "./support";

/**
 * What a list of sheets sorts and groups by: a sheet's discipline and its
 * place in the set. Its number, title and revision stay with the v1 sheet list
 * (`SHEET_FIELDS`), so a list that names only those reads as it always did.
 */

/** Heads the sheets no discipline claims, as in the sheet browser. */
export const NO_DISCIPLINE_HEADING = "Other";

/** The discipline a person reads for this sheet: the one it was given, else the one its number suggests (A-101). */
function disciplineOf(sheet: Sheet): string | null {
  const id = sheet.props?.discipline?.trim().toLowerCase() || suggestSheetDiscipline(sheet.number);
  return id ? disciplineOnDrawings(id) : null;
}

interface SetPlaces {
  readonly set: PackSet;
  /** From 1. A removed sheet has none. */
  readonly bySheet: ReadonlyMap<string, number>;
  /** Where each discipline's first sheet comes; null: sheets with none. */
  readonly byDiscipline: ReadonlyMap<string | null, number>;
}

const placesByModel = new WeakMap<FieldReadContext["elements"], SetPlaces>();

/** Every sheet's place, sorted once per model state and add-on set. */
function setPlaces(elements: FieldReadContext["elements"]): SetPlaces {
  const set = activePackSet();
  const known = placesByModel.get(elements);
  if (known?.set === set) return known;
  const sheets = elementsOfKind(elements, "sheet")
    .filter((s) => !s.deleted)
    .map((s) => ({ id: s.id, number: s.number, sortOrder: s.props?.sortOrder ?? null, discipline: disciplineOf(s) }))
    .sort(compareSheetReportOrder);
  const byDiscipline = new Map<string | null, number>();
  sheets.forEach((s, i) => {
    if (!byDiscipline.has(s.discipline)) byDiscipline.set(s.discipline, i + 1);
  });
  const places: SetPlaces = { set, bySheet: new Map(sheets.map((s, i) => [s.id, i + 1])), byDiscipline };
  placesByModel.set(elements, places);
  return places;
}

const asSheet = (el: BimElement): Sheet | null => (el.kind === "sheet" ? el : null);
const onSheets = { classes: ["doc.sheet"], group: "Identity", deps: { elementKinds: ["sheet"] } } as const;

export const SHEET_FIELD_PROVIDER: FieldProvider = {
  id: "sheets",
  fields: [
    {
      ...onSheets,
      path: "discipline",
      label: "DISCIPLINE",
      valueType: "text",
      writer: locked("Change it in the sheet's properties."),
      description: "The sheet's discipline as people read it, or the one its number suggests. Sorts and groups in the order the set binds, not A to Z.",
      groupHeading: { none: NO_DISCIPLINE_HEADING },
      sortBy: (el, ctx) => {
        const sheet = asSheet(el);
        return sheet ? (setPlaces(ctx.elements).byDiscipline.get(disciplineOf(sheet)) ?? null) : null;
      },
      read: (el) => {
        const sheet = asSheet(el);
        return sheet ? disciplineOf(sheet) : null;
      },
    },
    {
      ...onSheets,
      path: "set_order",
      label: "SET ORDER",
      valueType: "quantity",
      ...PARAM_UNIT_BINDINGS.none,
      aggregation: "none",
      writer: locked("It follows the sheets' numbers and sort order."),
      description: "The sheet's place in the set, from 1: a sort order given to a sheet first, then discipline and number as the set prints.",
      read: (el, ctx) => setPlaces(ctx.elements).bySheet.get(el.id) ?? null,
    },
  ],
};
