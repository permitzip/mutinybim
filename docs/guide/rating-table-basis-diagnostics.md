# Why an impossible rating-table basis is not a door verdict

When the Openings add-on checks door fire ratings against a model's saved `openings.rating_table`, an impossible or unsupported table basis is separated from per-door compliance verdicts:

- It does **not** manufacture a per-door `openings.door_rating_mismatch` (`error`) finding on an otherwise valid door.
- It does **not** silently pass the check (`0` findings) as if the table were valid.

## Actual diagnostic ID, severity, and scope

| Diagnostic / guard | ID | Rule scope | Severity | When it fires |
| --- | --- | --- | --- | --- |
| Write-time schema refusal | `save_catalog_entry` (`RATING_TABLE_SCHEMA`) | Command refusal | Refused before save | Unsupported column unit (not hours or minutes), missing required columns, or negative/non-numeric rating cells |
| Rating check inconclusive | `openings.rating_not_checked` | `element` (emitted on `[doorId, wallId]`) | `info` | Saved table contradicts itself (e.g. two rows for the same wall rating disagree), is missing a row, has duplicate tables in the same scope, or no table is saved |
| Door rating mismatch | `openings.door_rating_mismatch` | `element` (emitted on `[doorId, wallId, tableRecordId]`) | `error` | After a successful lookup (`s: "ok"`), the door is unrated despite a positive minimum or its rating falls below the minimum by more than 0.000001 h |

## Synthetic worked comparison

Fixture: a single valid door `D` (`45 min` = `0.75 h`) hosted in a `1 h` wall `W`, checked against the synthetic test rating table (`1 h → 0.6 h`, `2 h → 1.25 h`).

1. **Valid table control:** `openings.door_rating_mismatch` = `0`, `openings.rating_not_checked` = `0`.
2. **Contradictory table basis** (adding a conflicting unrelated `2 h` row `[2, 1.5]` alongside `[2, 1.25]`):
   - `openings.door_rating_mismatch` = `0` (no false failure on valid door `D`).
   - `openings.rating_not_checked` = `1` (`severity: "info"`, `scope: "element"`, `elementIds: ["D", "W"]`):
     `D: fire rating not checked; rating table Test-only rating table: rows for a 2 h wall disagree.`
3. **Unsupported unit basis** (setting `wall_rating_hr` unit to `"ft"`):
   - `save_catalog_entry` is refused before saving (`hours or minutes`), and linting the unchanged model emits `openings.rating_not_checked` (`no rating table is saved in this model`) with `0` `openings.door_rating_mismatch` errors.

See [`packages/bim-pack-openings/__tests__/review-rating-diagnostics.test.ts`](../../packages/bim-pack-openings/__tests__/review-rating-diagnostics.test.ts) for the runnable regression tests.
