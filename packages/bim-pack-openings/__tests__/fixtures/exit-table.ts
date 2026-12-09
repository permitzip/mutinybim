/**
 * A made-up exit door table for tests only. The numbers are invented, match no building code and are not
 * compliance guidance. A row applies from its occupant count up to the next row's: from 1 occupant a door
 * needs 777 mm clear and may swing either way; from 35, 888 mm and it must swing with egress; from 140, 1666 mm.
 */
export const TEST_EXIT_TABLE = {
  type: "openings.egress_table",
  id: "test-only-exit-table",
  slot: "openings.exit_door_matrix",
  scope: "project",
  name: "Test-only exit table",
  columns: [
    { key: "min_occupants", label: "From occupants", unit: "occ" },
    { key: "min_clear_width_mm", label: "Minimum clear width", unit: "mm" },
    { key: "swing_with_egress", label: "Must swing with egress (1 = yes)" },
  ],
  rows: [
    [1, 777, 0],
    [35, 888, 1],
    [140, 1666, 1],
  ],
  citation: { source: "Test values only; not compliance guidance" },
} as const;

export function saveExitTable(entry: Record<string, unknown> = TEST_EXIT_TABLE): Record<string, unknown> {
  return { type: "save_catalog_entry", entry };
}

/** Batch 8: the test table with a made-up clear-width deduction column, one cell per row (37 mm matches no code). */
export function withDeduction(cells: readonly unknown[] = [37, 37, 37], unit = "mm"): Record<string, unknown> {
  return {
    ...TEST_EXIT_TABLE,
    columns: [...TEST_EXIT_TABLE.columns, { key: "clear_width_deduction_mm", label: "Clear width deduction", unit }],
    rows: TEST_EXIT_TABLE.rows.map((r, i) => [...r, cells[i]]),
  };
}
