// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";
import { BEAM_SCHEDULE } from "@permitzip/bim-pack-structural";

/**
 * S-552: what a slab prints before and after somebody says what it is, and what the load path says about its weight.
 *
 * Three bays drawn as ordinary slabs. Bay A is left as one and prints its slab note; it states a weight but no span, so
 * the load path says the weight goes nowhere. Bay B is stated to be on metal deck: it stays a slab, and one note names
 * the slab, its bars, the deck and the way it spans. Its weight covers the deck, the concrete and 15 psf more. Bay C is
 * stated to be bare roof deck, which changes its class and prints the deck note. Bay D is B's floor entered as a metal
 * deck of its own with the bare sheet's weight, so the load path says any concrete is left out. Synthetic, far outside the campus, in its own group
 * shown only on S-552.
 */

const FT = 304.8;
const IN = 25.4;
const X0 = 1_100_000;
const Y0 = 1_060_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const SLAB_ON_DECK_GROUP = "group-s552-slab-on-deck";
export const SLAB_ON_DECK_SHEET = "sheet-s552";
const BARS = { "struct.slab_rebar_size": "#4", "struct.slab_rebar_spacing": 12 * IN, "struct.slab_rebar_direction": "EW", "struct.slab_rebar_layer": "top" };
const CONCRETE = { "material.id": "architecture.concrete_slab" };
const DECK = { "struct.deck_profile": "1.5VL", "struct.deck_gauge": "20", "struct.deck_reference": "S0.02" };

const WEIGHT = "struct.deck_self_weight";
const BAY_D = [at(120, 0), at(150, 0), at(150, 24), at(120, 24)];

export function showcaseSlabOnDeck(): readonly Command[] {
  const slab = (bay: string, x: number, thickIn: number, spanDirectionDeg: number | undefined, values: Record<string, string | number>): Command => ({
    type: "create_element", elementId: `s552-slab-${bay}`, levelId: "L2", kind: "slab", size: { thicknessMm: thickIn * IN }, values,
    placement: { kind: "area", outline: [at(x, 0), at(x + 30, 0), at(x + 30, 24), at(x, 24)], ...(spanDirectionDeg === undefined ? {} : { spanDirectionDeg }) },
  } as Command);
  return [
    slab("A", 0, 5, undefined, { mark: "S552 A", ...CONCRETE, ...BARS, [WEIGHT]: 60 }),
    slab("B", 40, 5, 90, { mark: "S552 B", ...CONCRETE, ...BARS, ...DECK, "struct.slab_on_deck": "yes", "struct.occupancy": "office_space", [WEIGHT]: 68 }),
    slab("C", 80, 1.5, 0, { mark: "S552 C", ...DECK, "struct.deck_profile": "1.5B", "struct.deck_gauge": "22" }),
    {
      type: "create_element", elementId: "s552-deck-D", levelId: "L2", kind: "slab", classId: "struct.metal_deck", size: { thicknessMm: 1.5 * IN },
      placement: { kind: "area", outline: BAY_D, spanDirectionDeg: 90 },
      values: { mark: "S552 D", ...DECK, "struct.occupancy": "office_space", [WEIGHT]: 1.9, "struct.deck_superimposed_dead": 15 },
    },
    { type: "set_element_class", elementIds: ["s552-slab-C"], classId: "struct.roof_deck" },
    { type: "create_group", groupId: SLAB_ON_DECK_GROUP, name: "S-552 Slabs and decks", description: "Slabs as drawn, on metal deck, and as bare deck, shown only on S-552.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids: ["s552-slab-A", "s552-slab-B", "s552-slab-C", "s552-deck-D"], groupId: SLAB_ON_DECK_GROUP },
    {
      type: "create_view", viewId: "view-s552-plan", name: "Slabs and decks", viewType: "floor_plan", crop: { min: at(-4, -4), max: at(154, 28) },
      props: { level: "Level 2", scale: 64, discipline: "structure", groupDisplay: { [SLAB_ON_DECK_GROUP]: "show" } },
    } as Command,
    // The loads each bay states, read from the model.
    {
      type: "create_view", viewId: "view-s552-loads", name: "Stated dead loads", viewType: "schedule",
      props: { discipline: "structure", scheduleV2: {
        ...BEAM_SCHEDULE, name: "S-552 STATED DEAD LOADS", source: { kind: "classes", classes: ["arch.slab", "struct.metal_deck"], includeSubclasses: true },
        columns: [
          { id: "mark", kind: "field", path: "mark", heading: "MARK", widthMm: 24 },
          { id: "on_deck", kind: "field", path: "struct.slab_on_deck", heading: "ON METAL DECK", widthMm: 32 },
          { id: "self_weight", kind: "field", path: WEIGHT, heading: "SELF-WEIGHT", unit: "psf", precision: { kind: "decimals", digits: 1 }, widthMm: 30 },
          { id: "superimposed", kind: "field", path: "struct.deck_superimposed_dead", heading: "SUPERIMPOSED DEAD", unit: "psf", precision: { kind: "decimals", digits: 1 }, widthMm: 40 },
        ],
        filters: [{ path: "group_id", op: "equals", value: SLAB_ON_DECK_GROUP }],
      } },
    },
    { type: "create_sheet", sheetId: SLAB_ON_DECK_SHEET, number: "S-552", name: "SLAB OR DECK", discipline: "structure", group: "Structural", sortOrder: 552 },
    { type: "place_viewport", viewportId: "vp-s552-plan", sheetId: SLAB_ON_DECK_SHEET, viewId: "view-s552-plan", center: { x: 400, y: 190 } },
    { type: "place_viewport", viewportId: "vp-s552-loads", sheetId: SLAB_ON_DECK_SHEET, viewId: "view-s552-loads", center: { x: 580, y: 370 } },
    {
      type: "create_text_note", itemId: "note-s552-basis", ownerId: SLAB_ON_DECK_SHEET, at: { x: 45, y: 350 }, width: 330, textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "THREE BAYS DRAWN AS SLABS, AND ONE AS A DECK", bold: true }] },
        { runs: [{ text: "1. BAY A: LEFT AS A SLAB. IT PRINTS ITS SLAB NOTE, AND A DECK NOTE IS REFUSED. IT STATES A WEIGHT BUT NO SPAN DIRECTION, SO THE LOAD PATH SAYS NO BEAM GETS IT." }] },
        { runs: [{ text: "2. BAY B: STATED TO BE ON METAL DECK. IT IS STILL A SLAB. ONE NOTE NAMES BOTH, AND THE LINES SHOW THE SPAN. ITS STATED WEIGHT INCLUDES THE DECK, THE CONCRETE AND OTHER DEAD LOAD, SO THE LOAD PATH HAS NO MESSAGE ABOUT IT." }] },
        { runs: [{ text: "3. BAY C: STATED TO BE BARE ROOF DECK. ITS CLASS CHANGES. A SLAB THAT HOLDS CONCRETE IS REFUSED THIS." }] },
        { runs: [{ text: "4. BAY D: BAY B'S FLOOR ENTERED AS A METAL DECK WITH THE BARE SHEET'S WEIGHT. THE LOAD PATH SAYS THE WEIGHT IS TOO LITTLE TO INCLUDE CONCRETE. IT ADDS NONE." }] },
        { runs: [{ text: "NO BEAMS ARE DRAWN HERE, SO NO BEAM GETS THESE LOADS. A SCRIPT READS THE MESSAGES WITH THE struct.load_path READ. NO COMPOSITE STRENGTH IS CLAIMED. VALUES ARE SYNTHETIC." }] },
      ],
    },
  ];
}
