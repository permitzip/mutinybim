# Openings review of batches 9, 8 and 7

**Ran.** Five synthetic cases reproduce defects at the pinned builder revision. Batch 9 passed the additional controls. Batch 8 accepts two unusable deductions and emits a width error from each. Its width message can also show equal values as unequal or hide the zero floor. Batch 7 can clip the entire egress operation explanation.

## Revisions and environment

| Evidence | Revision |
| --- | --- |
| **Ran** · Read-only upstream MutinyBIM main pin, fetched by SHA | `b71f23e1eaba7897a0689a07fee9c3b2c3cb6c71` |
| **Ran** · Merge base of that upstream pin and the builder pin | `43d4e9113112a7a07e3f3240b96ffe8e5db1281e` |
| **Ran** · Pre-Batch-7 comparison base in a detached checkout | `745ee98acc8daa0ae04c4f99ed3d3aa31b8b87d0` |
| **Ran** · Builder pin and parent of the review commit | `2db59ed466d4b6515155159ae65eb66c8535014f` |
| **Read** · Batch 9 implementation | `40bbc12f67abb57eeb9cce814fde2d006d93d164` |
| **Read** · Batch 8 implementation and verification | `42f3f7d94392e238fe2748551b33856b0b628e9b`, `9e1a6b87f17a9371b80ec4752b4a86f3830e5ab9` |
| **Read** · Batch 7 record, rule and verification | `49608e0b76165b8fcd59b7b18073b3da31e6eb38`, `07cd2fc0348e059a57881db39b3685d17cdf1d3e`, `e0eba12e84cc50392eb5a60f8df7c933fb5cb509` |

**Ran.** Codex Cloud on 2026-12-03 UTC, Debian 13 x86-64, Linux `6.18.64`, AMD EPYC 9V74, Node `22.23.5`, npm `10.9.9`, Git `2.56.1`. The default npm cache could not be created. `npm ci --cache /workspace/scratch/openings-npm-cache --no-audit --no-fund` succeeded in both checkouts. The worktree uses the exact builder pin as requested. Package and lock files have zero review diff.

**Read.** The committed [README](packages/bim-pack-openings/README.md) and [VERIFICATION](packages/bim-pack-openings/VERIFICATION.md) are the specification for this review. The SHA range changes only the Openings package. The tables and doors are from synthetic fixtures.

## Batch 9 · Closing each leaf

**Ran.** A rated pair with `active_leaf_only` raised exactly one `openings.rated_door_closing_latching` for each of the seven stored `DOUBLE_DOOR_*` operations, including both opposite-swing operations and vertical lifting. The gate's repaired `D-C4` acquired that one finding after a single hardware-set edit. No other gate door acquired a finding. The wall-rated, unrated, `each_leaf`, absent-field and form controls passed. [src/rules/closing.ts:56](packages/bim-pack-openings/src/rules/closing.ts#L56) · [__tests__/closing-leaves.test.ts:51](packages/bim-pack-openings/__tests__/closing-leaves.test.ts#L51)

**Ran.** A change on an assigned type moved its door from a single swing to a folding pair and produced the finding in `lintEdit`. Adding a latching failure while the closer finding was active kept a single finding with the same ID. Replacing the set with `each_leaf` and positive latching resolved that ID. [src/rules/closing.ts:45](packages/bim-pack-openings/src/rules/closing.ts#L45)

**Read / ran · Objection.** Absent operation defaults to a single leaf. A known single-leaf operation stays single. An unsupported operation such as `USERDEFINED` or an unrecognised non-family value yields `not_checked` and makes no per-leaf claim. An unknown stored `closingLeaves` value yielded the unreadable-set warning. An absent field is a readable legacy/default record, leaves the form cell blank and makes no per-leaf claim. The README leaves stricter handling of an absent field open. These outcomes establish different levels of information about the leaves. [src/door-facts.ts:58](packages/bim-pack-openings/src/door-facts.ts#L58) · [src/hardware-sets.ts:44](packages/bim-pack-openings/src/hardware-sets.ts#L44) · [src/rules/hardware.ts:35](packages/bim-pack-openings/src/rules/hardware.ts#L35) · [README.md:93](packages/bim-pack-openings/README.md#L93)

## Batch 8 · Clear-width deductions

### Medium · ran · An unsupported deduction unit is accepted and used

**Ran.** Saving a deduction column labelled `constructor` succeeded. Loading the same table from a stored record emitted `openings.exit_clear_width` instead of `openings.exit_not_checked` on the synthetic door.

**Read.** The shared unit helper indexes an ordinary object. An inherited member passes the `null` check and multiplication gives `NaN`. The new deduction path then lets `NaN` reach the width comparison. The defect is on the newly added deduction column. [src/units.ts:6](packages/bim-pack-openings/src/units.ts#L6) · [src/exit.ts:65](packages/bim-pack-openings/src/exit.ts#L65) · [src/exit.ts:149](packages/bim-pack-openings/src/exit.ts#L149) · [red case](packages/bim-pack-openings/__tests__/review-b7-9-red.test.ts#L38)

### Medium · ran · A finite deduction can overflow after conversion

**Ran.** The command accepted a finite cell of `Number.MAX_VALUE` with a metres column. The same table, loaded as a saved record, produced `openings.exit_clear_width` in place of `openings.exit_not_checked`.

**Read.** Validation checks the raw cell, and scaling it to millimetres yields `Infinity`. The subtraction then floors the result to zero and emits a finding from the unusable conversion. Both the write validator and the saved-table read need to check the converted value. [src/exit.ts:70](packages/bim-pack-openings/src/exit.ts#L70) · [src/exit.ts:147](packages/bim-pack-openings/src/exit.ts#L147) · [src/rules/exit.ts:69](packages/bim-pack-openings/src/rules/exit.ts#L69) · [red case](packages/bim-pack-openings/__tests__/review-b7-9-red.test.ts#L39)

### Low · ran · Width messages can contradict the comparison

**Ran.** The synthetic 900 mm door with a 12.4 mm deduction has 887.6 mm of clear width. The rule correctly reports a shortfall against its 888 mm fixture minimum, but the metric message says `888 mm clear (900 mm wide, less 12 mm), under the 888 mm`. A 950 mm deduction correctly floors clear width to zero, but the message says `0 mm clear (900 mm wide, less 950 mm)` without describing the floor.

**Read.** The rule compares before display rounding and renders every length with nearest rounding. Its parenthesis describes raw subtraction even when the calculation reached the floor. [src/rules/exit.ts:69](packages/bim-pack-openings/src/rules/exit.ts#L69) · [display-units.ts:73](packages/bim-kernel/src/display-units.ts#L73) · [rounding red case](packages/bim-pack-openings/__tests__/review-b7-9-red.test.ts#L50) · [floor red case](packages/bim-pack-openings/__tests__/review-b7-9-red.test.ts#L56)

**Ran.** Row-specific conversion matched `mm`, `cm`, `m`, `in` and `ft`. Zero applied no deduction. A negative value, non-finite values, numeric text, `null` and a missing cell were refused and produced `exit_not_checked` when present in the stored fixture. An exact duplicate threshold with identical cells preserved both swing and width findings when both applied. A differing deduction produced the table-conflict diagnostic. With a valid table, an unavailable swing direction produced both `exit_not_checked` and the width finding. Editing a saved table to zero deduction resolved width while leaving the independent swing finding active. [src/exit.ts:121](packages/bim-pack-openings/src/exit.ts#L121) · [src/rules/exit.ts:40](packages/bim-pack-openings/src/rules/exit.ts#L40)

**Read / ran · Objection.** The width and swing claims run separately for an accepted row. A malformed deduction or conflicting duplicate makes the winning table unreadable to both rules. That is the committed whole-table behavior, including when the door's swing could otherwise be compared. [README.md:22](packages/bim-pack-openings/README.md#L22) · [VERIFICATION.md:138](packages/bim-pack-openings/VERIFICATION.md#L138) · [src/rules/exit.ts:27](packages/bim-pack-openings/src/rules/exit.ts#L27)

## Batch 7 · Mechanical egress operation

### Low · ran · A long stored mark can consume the entire diagnostic

**Ran.** The kernel accepted a serialized synthetic door with a long mark through its stored-record reader. Full lint emitted `openings.egress_lock_operation` on the right door at error severity. Its 160-character message contained the mark and an ellipsis, with no explanation of the increased operation count.

**Read.** The 40-character write limit on hosted creation does not apply to the stored opening reader. The new rule prepends the full mark before clipping. Its builder test uses a 12-character mark. [src/rules/egress.ts:67](packages/bim-pack-openings/src/rules/egress.ts#L67) · [elements/read.ts:67](packages/bim-kernel/src/elements/read.ts#L67) · [__tests__/mechanical-lock.test.ts:100](packages/bim-pack-openings/__tests__/mechanical-lock.test.ts#L100) · [red case](packages/bim-pack-openings/__tests__/review-b7-9-red.test.ts#L65)

**Ran.** The package tests verified all write choices, rejection of fail states in the mechanical field, the form, old sets without the field and the isolated new gate mutations. A numerically malformed stored field displayed `unreadable (3)` in the form. An unknown string was shown as stored. Both triggered `hardware_set_missing`. The absent field showed `none` per the documented legacy default. A door with a supplied unreadable load still raised the operation finding alongside the load diagnostic. With valid records for both lock claims, lint produced two stable IDs on the same door. An edit resolving the mechanical finding retained `openings.egress_blocked`. [src/schedules.ts:42](packages/bim-pack-openings/src/schedules.ts#L42) · [src/rules/egress.ts:55](packages/bim-pack-openings/src/rules/egress.ts#L55) · [__tests__/gate.test.ts:145](packages/bim-pack-openings/__tests__/gate.test.ts#L145)

**Read / ran · Objection.** Older rule IDs are preserved and `openings.egress_lock_operation` is appended. A missing optional field has the default meaning in the committed design. An unreadable record takes the unreadable hardware-set path. The strict lint assertions distinguish `[]` from `[undefined]`. A Jest control confirmed that `toEqual` accepts that comparison and `toStrictEqual` rejects it. The gate still uses `toEqual` in some ID arrays, and its per-rule coverage and exact gate outcomes passed. No additional red case was filed for that assertion style. [src/ids.ts:44](packages/bim-pack-openings/src/ids.ts#L44) · [VERIFICATION.md:271](packages/bim-pack-openings/VERIFICATION.md#L271) · [__tests__/mechanical-lock.test.ts:67](packages/bim-pack-openings/__tests__/mechanical-lock.test.ts#L67) · [__tests__/gate.test.ts:149](packages/bim-pack-openings/__tests__/gate.test.ts#L149)

## Execution evidence

| **Ran** | Pre-Batch-7 comparison base | Builder pin before review edits | Review state with red tests |
| --- | --- | --- | --- |
| Package CI-mode Jest with `MUTINYBIM_PERF_BUDGETS=relative` | Exit 0 · 26 suites passed · 318 passed, 3 skipped | Exit 0 · 29 suites passed · 367 passed, 3 skipped | Exit 1 expected · 29 original suites passed · 367 passed, 3 skipped, 5 intentionally failed in the added suite |
| `npm run -s typecheck` | Outside the comparison run | Exit 0 | Exit 0 |
| Documented package demo | Exit 0 · 12/12 had exactly one finding | Exit 0 · 13/13 had exactly one finding | Exit 0 · 13/13 had exactly one finding |
| Package gate, `--verbose` | Outside the comparison run | Exit 0 · 52 tests · 81/117 mutation cells passed, 36 pinned N/A | Same source and fixture. The gate passed in the package run. |

**Ran.** Twenty-nine supplemental control cases passed locally. The committed test file contains only reproducible new failures. Jest warned about forced exit after its suites completed. The same three skips were present at all three revisions: the two checks that require `OPENINGS_CLEAN_ROOM_TERMS` and the existing padded hardware-set ID disagreement test. The three existing `it.failing` assertions ran with their expected-failure semantics. [clean-room.test.ts:123](packages/bim-pack-openings/__tests__/clean-room.test.ts#L123) · [astra-door-schedules.test.ts:53](packages/bim-pack-openings/__tests__/astra-door-schedules.test.ts#L53) · [VERIFICATION.md:26](packages/bim-pack-openings/VERIFICATION.md#L26)

**Ran.** Commands from the repository root, using Node 22 and an unset `OPENINGS_CLEAN_ROOM_TERMS`.

```sh
MUTINYBIM_PERF_BUDGETS=relative node node_modules/jest/bin/jest.js --ci --runInBand packages/bim-pack-openings
npm run -s typecheck
node node_modules/tsx/dist/cli.mjs packages/bim-pack-openings/examples/run-demo.ts
node node_modules/jest/bin/jest.js --ci --runInBand --verbose --runTestsByPath packages/bim-pack-openings/__tests__/gate.test.ts
node node_modules/jest/bin/jest.js --ci --runInBand --runTestsByPath packages/bim-pack-openings/__tests__/review-b7-9-red.test.ts
```

## What this review did not check

**Design.** Scope was the three new Openings batches and synthetic saved-model behavior. Unchecked items include the private term list, Batch 4–6 findings, real sites, device mappings, methods of entry, licensed compliance, live editor or MCP integration, and the full repository Jest suite. The CI budget mode ran in this container. Absolute performance and prior-machine timings were outside the review.
