# Openings slice 1 review

Reviewed `ec7950a4c242fe9ef3003067b417b1a691372b7f` on the public fork, with upstream comparison base `43d4e9113112a7a07e3f3240b96ffe8e5db1281e`. Three defects can change which rating finding a drafter sees. An unreadable project table can give way to a permissive firm table, the comparison ignores column units, and table selection ignores saved lifecycle stages. The editor also refuses a hardware-set assignment in a cell the schedule marks editable.

## Execution evidence

| Check | Pinned baseline, before review tests | Review branch |
| --- | --- | --- |
| `npx jest --ci packages/bim-pack-openings` | Exit 0. All 13 suites passed, 198 tests passed, one private-list test skipped. | Exit 1. All 13 original suites passed. The 15 named RED tests in seven review suites failed at their intended assertions. One original test skipped. |
| `npx tsc -p packages/tsconfig.bim.json --noEmit` | Exit 0. | Exit 0, including the review tests. |

**Ran.** Fresh Linux Cloud checkout, Node 22.23.5, npm 11.19.1, `npm ci`. The source branch pointed to the reviewed SHA at checkout. The private term list was unavailable. The matcher experiments used public fixture strings. To run just the intentional failures, use `npx jest --ci --runInBand --runTestsByPath packages/bim-pack-openings/__tests__/astra-*.test.ts` from the repository root.

**Ran.** A complete synthetic model slice passed through `runScript` and `checks.clashes(ctx, { ruleset: "default", scope: "all" })` with Openings in the pack set. It returned the eight expected findings on D-F1 through D-F8. I checked every message in a full lint run. In particular, D-F4 named the unassigned set field, D-F7 quoted the unreadable text, and D-F8 cited the missing table row. All six clean doors stayed clear.

Package-relative paths below start at `packages/bim-pack-openings/`. Paths starting with `packages/` are repository-relative.

## Batch 3 — Gate and verification

### Medium · ran · Four one-edit cases are reported as N/A

`__tests__/gate.test.ts:98` and `__tests__/gate.test.ts:110` turn an unsuccessful mutation into N/A. Line 115 requires just one success per rule. The verbose gate reported 38 successes and 10 N/As. On the fully repaired facility, giving D-C5 or D-C6 a `45 min` door rating raises only `rated_door_closing_latching`. Giving either door's wall unreadable rating text raises only `rating_not_checked`. Each is one field on one element. This establishes at least 42 feasible cells. A regression in a previously successful cell can also turn into a new N/A while the suite stays green. Red test [astra-gate.test.ts:9](packages/bim-pack-openings/__tests__/astra-gate.test.ts#L9).

### Medium · ran · The private-term matcher misses two spelling variants

`__tests__/clean-room.test.ts:95` and `__tests__/clean-room.test.ts:102`. The real Jest check located public controls `D-F8` and `test-only-second` at their original fixture lines. Its compact three-character decoy missed the first identifier. Its slash-separated decoy missed the second. Short joined forms are disabled, and a slash in a list entry selects literal matching before tokenization. A zero-hit run therefore depends on how the list spells its entries. Red test [astra-term-check.test.ts:7](packages/bim-pack-openings/__tests__/astra-term-check.test.ts#L7).

### Low · ran · A configured but missing term file gives a successful run

`__tests__/clean-room.test.ts:107`. I supplied an explicit path to a nonexistent temporary file. Jest exited 0 with seven passes and one skip. A mistyped CI path produces the same exit status as a completed clean scan, with a warning in the log. Evidence is objection only.

### Medium · ran · The performance gate can pass after the stated latency targets are exceeded

`__tests__/lint-budget.test.ts:78`, `__tests__/lint-budget.test.ts:101` and `__tests__/lint-budget.test.ts:126`. The loop grants 10,000 ms, checks the pack's status, and asserts only median < 50 ms outside relative mode. Under the documented CI setting it asserts neither a latency target nor a relative change. A passing status cannot establish the normal 50 ms deadline or the 5/10 ms median/p95 targets.

The comparison does time real work. The same committed before/after snapshots and changed IDs reach `lintEdit` on a warm engine with installed first-party rules. Its scope is lint time for those snapshots. On Cloud the gate model measured 2.49/6.77 ms median/p95 with Openings and 0.12 ms median without. XS measured 3.25/4.94 ms with Openings and 0.17 ms median without. Both produced 14 changed openings blocks in 21 timed edits. The log's hard-coded “integrator Mac” at line 108 also appeared on Linux. Evidence is objection only.

### Low · read · The manifest check accepts packages outside its stated contract

`__tests__/clean-room.test.ts:41` tests a single excluded scope, so a different scoped name would pass its “unscoped” assertion. Line 46 accepts any peer with the shared package prefix and accepts an empty peer list. The pinned manifest has the agreed name and peers. The objection concerns what the test would catch after a change. Evidence is objection only.

### Low · design · Two README descriptions sound like general design requirements

`README.md:28` and `README.md:30` say what a door “should” do. `__tests__/readme.test.ts:12` checks that the IDs appear. The licensed-review sentence is tested separately. A description tied to the saved model would be more precise, for example “For a rated door or rated host wall, the hold-open check flags a set whose `holdOpen` is `mechanical`.” Evidence is objection only.

## Batch 2 — Rating and hardware rules

### High · ran · An unreadable project table can silently give way to the firm table

`src/rating-table.ts:68` removes failed parses before scope selection at line 81. The test at `__tests__/rating-rule.test.ts:127` passes because a lone malformed record yields the same rule ID as an empty catalog. I started with a valid project row that flagged the test door, then used the same short-row stored-record shape as the builder's test. With a permissive firm table also saved, full lint returned zero openings findings. The user loses both the mismatch and the explanation that the project table cannot be read. Red test [astra-rating-tables.test.ts:49](packages/bim-pack-openings/__tests__/astra-rating-tables.test.ts#L49).

### High · ran · A column labelled in minutes is compared as hours

`src/rating-table.ts:88` looks up column keys and line 101 returns the numeric cell as `minHours`. The catalog accepts an explicit `min` unit. A row holding 36 minutes made the rule describe a 45-minute door as below a 36-hour minimum. The regression accepts conversion, an explicit table diagnostic, or a unit-specific refusal at save. Red test [astra-rating-tables.test.ts:23](packages/bim-pack-openings/__tests__/astra-rating-tables.test.ts#L23).

### High · ran · Tables for different project stages disable the comparison

`src/rating-table.ts:82` selects by scope and counts the entire pool. Its inherited schema defines `stages` as an applicability restriction at `packages/bim-kernel/src/policy/lookup-tables.ts:25`. I saved two project tables with disjoint stages and used `set_stage_plan` to switch between them. Both stages reported two applicable tables. A separate run with only the construction-documents table still emitted its mismatch at occupancy. Red test [astra-rating-tables.test.ts:40](packages/bim-pack-openings/__tests__/astra-rating-tables.test.ts#L40).

### Medium · ran · Creating a catalog record produces an incorrect per-edit finding delta

`src/rules/rating.ts:34` subscribes to `service_catalog` edits. On creation the changed ID is absent from the before-model. `packages/bim-lint/src/engine.ts:241` consequently skips those dependent doors before the save and visits them afterward. Saving the first valid table cleared a previous `rating_not_checked` on a full check, but `lintEdit.resolved` was empty. Adding an unused second hardware set reannounced an existing mismatch as new. Both edit blocks were `ok` and untruncated. Red tests [astra-catalog-edits.test.ts:28](packages/bim-pack-openings/__tests__/astra-catalog-edits.test.ts#L28) and [astra-catalog-edits.test.ts:39](packages/bim-pack-openings/__tests__/astra-catalog-edits.test.ts#L39).

### Medium · ran · Hardware-set availability scans unrelated elements on a fresh revision

`src/rules/hardware.ts:24` calls `catalogRecords` during rule availability. The cache at `packages/bim-kernel/src/catalog/model.ts:65` is keyed by the elements object. A miss loops over every element at line 68. I renamed an unused level, then instrumented `kind` reads on the new snapshot through `lintEdit`. The catalog pass visited all five fixture records with Openings and zero without. Both blocks returned `ok`. This is an extra full-model walk on an unrelated edit, independently of the small-model timings above. Evidence is objection only.

### Low · ran · A long table name removes the reason the rating check skipped

`src/rules/rating.ts:55` places the reason after the table name. `src/text.ts:7` clips the entire message. With a valid long table name and a 3 h wall outside the fixture table, the finding ended midway through the name. The reader cannot tell that a row is missing, although `README.md:23` promises a reason. Red test [astra-rating-diagnostics.test.ts:29](packages/bim-pack-openings/__tests__/astra-rating-diagnostics.test.ts#L29).

## Batch 1 — Door readers, catalog and schedules

### High · ran · Three exported pair operations receive no pair-hardware finding

`src/door-facts.ts:38` lists four pair operations. `src/rules/hardware.ts:83` skips a door whose operation falls outside the classifier. Starting from a flagged pair with `pairHardware: "none"`, I changed only its operation to each of `DOUBLE_DOOR_SINGLE_SWING_OPPOSITE_LEFT`, `DOUBLE_DOOR_SINGLE_SWING_OPPOSITE_RIGHT` and `DOUBLE_DOOR_LIFTING_VERTICAL`. The repository's exporter wrote each exact enum on the IFC door occurrence. Full lint returned no openings finding in all three cases. The enum list and the Architecture drawing branch also recognize these forms in `packages/bim-ifc/src/schema-ifc4x3.ts:311` and `packages/bim-pack-architecture/src/graphics.ts:316`. Red tests [astra-pair-operations.test.ts:17](packages/bim-pack-openings/__tests__/astra-pair-operations.test.ts#L17).

### High · ran · The editor cannot save an editable hardware-set cell

`src/schedules.ts:17` contributes the cell. `__tests__/hardware-sets.test.ts:69` reads it with an explicitly supplied registry. With the pack bound to a synthetic model, the actual schedule subscription returned the door and declared the cell instance-editable. The editor's `KernelCellPlanner` reopened the view at `packages/bim-editor/src/editor/schedules/schedule-planner.ts:78` with the default registry. It refused the assignment, named six unknown fields and produced no command. As a control, the pack-aware schedule engine produced `set_element_values` for the same edit and the missing-set warning cleared. Red test [astra-door-schedules.test.ts:25](packages/bim-pack-openings/__tests__/astra-door-schedules.test.ts#L25).

### Medium · ran · An invalid numeric wall rating can clear all rating feedback

`src/ratings.ts:25` treats every finite nonpositive number as unrated. I changed a checked synthetic wall's rating from 1 to −1 using `set_element_values`. The existing mismatch disappeared and the door got no explanation. `__tests__/ratings.test.ts:90` explicitly blesses −1 as an unrated sentinel. The README identifies an unreadable wall rating as a reason to emit info and gives no negative sentinel. Red test [astra-rating-diagnostics.test.ts:19](packages/bim-pack-openings/__tests__/astra-rating-diagnostics.test.ts#L19).

### Medium · ran · An implausible rating can quote the wrong field and value

`src/ratings.ts:45` chooses the first key containing a nonempty candidate after the Architecture reader has supplied the hour count. The normal command accepted `arch.fire_resistance = "legacy"` and `arch.fire_rating = "90"`. The finding said `"legacy" (arch.fire_resistance) reads as 90 hours`. The second field supplied the number. A valid numeric first field and junk second field did resolve correctly. Red test [astra-rating-diagnostics.test.ts:9](packages/bim-pack-openings/__tests__/astra-rating-diagnostics.test.ts#L9).

### Low · ran · Two schedules disagree on the ID of the same resolved set

`src/door-facts.ts:30` trims the assignment for lookup. `src/schedules.ts:17` uses the raw parameter reader at `packages/bim-kernel/src/fields/pack-parameters.ts:67`. A door assigned `"  HW-1  "` passed lint. Its schedule cell retained the spaces and the hardware-set form emitted `"HW-1"`. An exact join of those two exported cell values misses the set. Red test [astra-door-schedules.test.ts:42](packages/bim-pack-openings/__tests__/astra-door-schedules.test.ts#L42).

### Low · ran · A malformed stored hardware field becomes a blank form cell

`src/schedules.ts:65` maps a non-string value to the empty string. With a synthetic stored numeric `closingDevice`, `evaluateFormSchedule` returned `problem: null` and a blank CLOSING cell alongside the other populated fields. An assigned door can surface the unreadable record in lint, but someone reading the form alone cannot distinguish bad data from an empty value. Evidence is objection only.

### Low · read · A handing-provider error is reported as missing door data

`src/door-facts.ts:62` converts every thrown field-reader error to `null`, and `src/rules/hardware.ts:58` then tells the drafter the door has no handing. `__tests__/door-facts.test.ts:86` asserts only that reading a pair does not throw. This loses the distinction between an empty attribute and a provider failure. I did not observe a stock Architecture reader throw. Evidence is objection only.

## Additional controls

- **Ran.** A first hardware-set save immediately enabled `hardware_set_missing` and reported the previously unassigned door. Editing only an `element_type` record raised the inherited-rating and operation mismatches on its door, then resolved both when the original values were restored. The command's changed IDs contained the type alone. See `src/rules/hardware.ts:73` and `src/rules/rating.ts:68`.
- **Ran.** `36 min` satisfied the fixture's 0.6 h minimum, and an unrated door satisfied a minimum of zero. A project table missing the applicable row produced `rating_not_checked` even when a firm row existed. This agrees with whole-table scope precedence, also visible at `packages/bim-kernel/src/policy/lookup-tables.ts:51`. A full check with a severity override supplied one shared `model.elements` object across rating-rule callbacks at `src/rating-table.ts:59`.
- **Ran.** Unreadable and implausible door ratings each kept their own warning while closing/latching still applied through the rated host. An unrecognized explicit handing was preserved in the comparison and produced a mismatch. The original tests for panic hardware, spring hinges and operators passed. See `src/rules/closing.ts:31` and `src/rules/hardware.ts:56`.
- **Read.** Missing operation resolves to a single swing via the Architecture fallback at `packages/bim-pack-architecture/src/graphics.ts:24`. The `45-minute` schedule text is produced by the Architecture rating formatter, called by its field reader at `packages/bim-pack-architecture/src/fields.ts:88`. The pack's `findUses` at `src/hardware-sets.ts:48` is registered for reference maintenance. Its callers are catalog rename and delete at `packages/bim-kernel/src/catalog/commands.ts:118` and `:141`. No openings rule calls it.
- **Ran.** On a bare kernel with zero installed add-ons, `new LintEngine(RATING_RULES)` produced the same single missing-kind info as the hand-built context at `__tests__/rating-rule.bare.test.ts:40`. This validates the fallback with a complete engine context. The separate pack-construction test at `__tests__/isolation.test.ts:35` correctly refuses Openings alone.

## What I did not check

The private term file, the integrator Mac and later builder commits were outside this run. The grid check exercised the production subscription evaluator and cell planner headlessly, with the pack explicitly bound in-process. User installation in a deployed host, browser rendering, a live multi-user session, external IFC import, and production-scale latency remain unverified. I did not repeat the full monorepo Jest, ESLint, license or documentation suites. All model evidence used synthetic records. Physical performance and code compliance were outside the review.
