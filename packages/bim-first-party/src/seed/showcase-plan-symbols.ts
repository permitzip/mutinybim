// SPDX-License-Identifier: Apache-2.0
import { executeCommand, unitSystemOf, type Command, type ModelState } from "@permitzip/bim-kernel";
import { planNoteOptions, DECK_BARE_SYMBOL, DECK_COMPOSITE_SYMBOL, NEGATIVE_MOMENT_SYMBOL, bareDeckNote, compositeDeckNote, formatPlanLength, negativeMomentNote, slabToscFigure } from "@permitzip/bim-pack-structural";

/**
 * S-525: structural plan symbols (deck and reinforcement), drafting notes only.
 *
 * - SL-C is a slab on Level 1. Its composite-deck symbol (note beside the circle on a long
 *   tapered leader) was written from the slab's own top elevation: its TOSC line is linked.
 * - SL-D's composite-deck symbol (note above the circle on a short leader, vertical hatch) is
 *   manual: every word typed, no slab behind it.
 * - The roof deck outline carries the bare-deck symbol (note above, horizontal hatch). It is a
 *   drawn outline, not a model element.
 * - The negative-moment note has two leaders, one to each girder line it applies to; the girder
 *   lines are drawn lines, and no reinforcement is modeled.
 *
 * No deck, rib, slab design or bar is modeled; every figure in a note is the engineer's. Synthetic,
 * in its own group, shown only on S-525.
 */
const FT = 304.8;
const IN = 25.4;
const X0 = 760_000;
const Y0 = 760_000;
const at = (x: number, y: number) => ({ x: Math.round(X0 + x * FT), y: Math.round(Y0 + y * FT) });
const rect = (x: number, y: number, w: number, d: number) => [at(x, y), at(x + w, y), at(x + w, y + d), at(x, y + d)];

export const PLAN_SYMBOLS_GROUP = "group-s525-plan-symbols";
export const PLAN_SYMBOLS_SHEET = "sheet-s525";
export const PLAN_SYMBOLS_VIEW = "view-s525-plan";
export const PLAN_SYMBOLS_SCALE = 48;
export const PLAN_SYMBOL_IDS = { bare: "s525-bare", linked: "s525-composite-linked", manual: "s525-composite-manual", negative: "s525-negative" } as const;
export const PLAN_SYMBOL_SLABS = { linked: "s525-slab-c", manual: "s525-slab-d" } as const;

const slabCommands = (id: string, mark: string, x: number, offsetIn: number): readonly Command[] => {
  const outline = rect(x, 0, 28, 18);
  return [
    { type: "create_element", elementId: id, kind: "slab", levelId: "L2", placement: { kind: "area", outline }, size: { thicknessMm: Math.round(6 * IN) }, values: { mark, "material.id": "architecture.concrete_slab" } },
    { type: "set_element_placement", elementId: id, placement: { kind: "area", levelId: "L2", outline, offsetMm: Math.round(offsetIn * IN), vertical: "top" } },
  ] as never;
};

const symbol = (itemId: string, symbolId: string, x: number, y: number, { note, ...options }: Record<string, string | number | boolean>): Command =>
  ({ type: "add_drawing_item", itemId, ownerId: PLAN_SYMBOLS_VIEW, shape: "component", points: [at(x, y)], component: { symbolId, options: { viewScale: PLAN_SYMBOLS_SCALE, ...planNoteOptions(String(note ?? "")), ...options } } }) as never;

const line = (itemId: string, a: { x: number; y: number }, b: { x: number; y: number }): Command =>
  ({ type: "add_drawing_item", itemId, ownerId: PLAN_SYMBOLS_VIEW, shape: "line", points: [a, b], lineStyle: { weight: "wide" } }) as never;

/** The slabs, the plan, the symbols and sheet S-525. Takes the model so the linked symbol reads its slab's elevation. */
export function showcasePlanSymbols(model: ModelState): readonly Command[] {
  const units = unitSystemOf(model);
  // The model-linked symbol: the TOSC line is the slab's own elevation as it stands once the slab is drawn.
  // A throwaway copy with the slabs drawn, so the linked note reads the slab's elevation as it will stand.
  let probe = model;
  for (const c of [...slabCommands(PLAN_SYMBOL_SLABS.linked, "SL-C", 0, 0), ...slabCommands(PLAN_SYMBOL_SLABS.manual, "SL-D", 36, 0)]) {
    const r = executeCommand(probe, c);
    if (!r.ok) throw new Error(`showcase-plan-symbols probe ${c.type} failed: ${r.error.message}`);
    probe = r.model;
  }
  const tosc = slabToscFigure(probe.elements, PLAN_SYMBOL_SLABS.linked, units);
  const linkedNote = compositeDeckNote({ ...(tosc ? { tosc } : {}), topping: formatPlanLength(3 * IN, units), wwr: "6x6 W2.9xW2.9 WWF", profile: "3VL", gauge: "20", reference: "S0.01", instructions: "(TYP, UNO)", total: formatPlanLength(6 * IN, units) });
  const manualNote = compositeDeckNote({ tosc: `114'-0"`, topping: '3"', wwr: "6x6 W2.1xW2.1 WWF", profile: "3VLI", gauge: "20", reference: "S5.02" });
  const bareNote = bareDeckNote({ profile: "1.5WR", gauge: "22", deckType: 'TYPE "B"', reference: "S0.02" });
  const negativeNote = negativeMomentNote({ barSize: "#3", barLength: formatPlanLength(8 * FT, units), spacing: formatPlanLength(12 * IN, units), cover: formatPlanLength(1 * IN, units), location: "OVER EVERY GIRDER EXCEPT WHERE LONGER BARS ARE INDICATED" });
  return [
    ...slabCommands(PLAN_SYMBOL_SLABS.linked, "SL-C", 0, 0),
    ...slabCommands(PLAN_SYMBOL_SLABS.manual, "SL-D", 36, 0),
    { type: "create_group", groupId: PLAN_SYMBOLS_GROUP, name: "S-525 Plan symbols", description: "Deck and reinforcement plan symbols, shown only on S-525.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids: Object.values(PLAN_SYMBOL_SLABS), groupId: PLAN_SYMBOLS_GROUP },
    { type: "create_view", viewId: PLAN_SYMBOLS_VIEW, name: "Structural plan symbols", viewType: "floor_plan", crop: { min: at(-4, -26), max: at(68, 42) }, props: { level: "Level 2", scale: PLAN_SYMBOLS_SCALE, discipline: "structure", detailLevel: "fine", groupDisplay: { [PLAN_SYMBOLS_GROUP]: "show" } } },
    // The roof deck outline (a drawn outline) with its bare-deck symbol.
    { type: "add_drawing_item", itemId: "s525-roof-outline", ownerId: PLAN_SYMBOLS_VIEW, shape: "polyline", points: rect(0, 24, 28, 14), closed: true, lineStyle: { weight: "medium", pattern: "dashed" } } as never,
    symbol(PLAN_SYMBOL_IDS.bare, DECK_BARE_SYMBOL, 8, 29, { note: bareNote, notePos: "above", leaderGap: 8, hatch: "horizontal" }),
    symbol(PLAN_SYMBOL_IDS.linked, DECK_COMPOSITE_SYMBOL, 5, 6, { note: linkedNote, notePos: "right", leaderGap: 30, hatch: "vertical", linkedSlab: PLAN_SYMBOL_SLABS.linked }),
    symbol(PLAN_SYMBOL_IDS.manual, DECK_COMPOSITE_SYMBOL, 44, 3, { note: manualNote, notePos: "above", leaderGap: 6, hatch: "horizontal" }),
    // Two girder lines and the negative-moment note that points at both.
    line("s525-girder-1", at(40, -13.5), at(40, -26)),
    line("s525-girder-2", at(48, -13.5), at(48, -26)),
    symbol(PLAN_SYMBOL_IDS.negative, NEGATIVE_MOMENT_SYMBOL, 38.5, -13.5, { note: negativeNote, noteWidth: 70, leader1X: -25, leader1Y: -16, leader2X: 25, leader2Y: -16 }),
    { type: "create_sheet", sheetId: PLAN_SYMBOLS_SHEET, number: "S-525", name: "DECK AND REINFORCEMENT PLAN SYMBOLS", discipline: "structure", group: "Structural", sortOrder: 369 },
    { type: "place_viewport", viewportId: "vp-s525-plan", sheetId: PLAN_SYMBOLS_SHEET, viewId: PLAN_SYMBOLS_VIEW, center: { x: 330, y: 300 } },
    {
      type: "create_text_note",
      itemId: "note-s525-basis",
      ownerId: PLAN_SYMBOLS_SHEET,
      at: { x: 640, y: 120 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "PLAN SYMBOLS", bold: true }] },
        { runs: [{ text: "1. DRAFTING NOTES ONLY. NO DECK, RIB, SLAB DESIGN OR REINFORCING IS MODELED, SIZED OR CHECKED. EVERY FIGURE IS THE ENGINEER'S." }] },
        { runs: [{ text: "2. THE NOTE ON SL-C STATES THAT SLAB'S OWN TOP ELEVATION WHEN PLACED (LINKED: ONLY THE TOSC LINE). THE NOTE ON SL-D IS WRITTEN BY HAND (MANUAL)." }] },
        { runs: [{ text: "3. SYNTHETIC DEMONSTRATION CONTENT, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ] as never;
}
