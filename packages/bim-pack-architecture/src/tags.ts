import type { TagStylePresetRow } from "@permitzip/bim-kernel";

/**
 * Starter tag looks for rooms and spaces (product decision, Nov 6 review: "we don't have
 * tags for spaces"). The words are the shared field templates the kernel reads
 * for any room or space ({name}, {number}, {area}); a person turns one into a
 * project tag style from Tag styles › Start from.
 */
export const ARCHITECTURE_TAG_PRESETS: readonly TagStylePresetRow[] = [
  {
    id: "general.room",
    rank: 5,
    preset: { id: "general.room", trade: "general", name: "Room name and number", description: "The room's name over its number in a box.", lines: ["{name}", "{number}"], box: "box", appliesTo: ["room"] },
  },
  {
    id: "general.room_area",
    rank: 5,
    preset: { id: "general.room_area", trade: "general", name: "Room name, number and area", description: "The room's name and number, with its floor area under them.", lines: ["{name}", "{number}", "{area}"], box: "box", appliesTo: ["room"] },
  },
  {
    id: "general.space",
    rank: 5,
    preset: { id: "general.space", trade: "general", name: "Space name, number and area", description: "The space's name and number, with its floor area under them.", lines: ["{name}", "{number}", "{area}"], box: "rounded", appliesTo: ["space"] },
  },
  {
    id: "general.space_name",
    rank: 5,
    preset: { id: "general.space_name", trade: "general", name: "Space name and number", description: "The space's name over its number in a rounded box.", lines: ["{name}", "{number}"], box: "rounded", appliesTo: ["space"] },
  },
  {
    id: "general.space_occupancy",
    rank: 5,
    preset: { id: "general.space_occupancy", trade: "general", name: "Space name, number and occupancy", description: "The space's name and number, with its occupant count under them.", lines: ["{name}", "{number}", "{occupants}"], box: "rounded", appliesTo: ["space"] },
  },
];
