/**
 * A made-up rating table for tests only. The numbers are invented, match no building code and are not
 * compliance guidance: a 1 h wall needs a door rated at least 0.6 h, a 2 h wall at least 1.25 h.
 */
export const TEST_RATING_TABLE = {
  type: "openings.rating_table",
  id: "test-only-rating-table",
  slot: "openings.fire_rating_matrix",
  scope: "project",
  name: "Test-only rating table",
  columns: [
    { key: "wall_rating_hr", label: "Wall rating", unit: "h" },
    { key: "min_door_rating_hr", label: "Minimum door rating", unit: "h" },
  ],
  rows: [
    [1, 0.6],
    [2, 1.25],
  ],
  citation: { source: "Test values only; not compliance guidance" },
} as const;

export function saveTable(entry: Record<string, unknown> = TEST_RATING_TABLE, replaces?: string): Record<string, unknown> {
  return { type: "save_catalog_entry", entry, ...(replaces ? { replaces } : {}) };
}
