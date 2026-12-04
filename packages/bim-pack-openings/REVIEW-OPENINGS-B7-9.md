# Astra review of Openings batches 9, 8 and 7

**Verdict.** Correct the form and row selection before relying on the new diagnostics. The form can display an unrecognized saved value as a valid choice. Reordering the same accepted exit-table rows can change whether a door gets any exit feedback. The ordinary pair, width and operation cases worked in the synthetic models.

Reviewed builder `2db59ed466d4b6515155159ae65eb66c8535014f`. Batch 9 starts at `9e1a6b87f17a9371b80ec4752b4a86f3830e5ab9`, Batch 8 at `e0eba12e84cc50392eb5a60f8df7c933fb5cb509`, Batch 7 at `745ee98acc8daa0ae04c4f99ed3d3aa31b8b87d0`. Upstream reference `43d4e9113112a7a07e3f3240b96ffe8e5db1281e`. Paths are under `packages/bim-pack-openings` unless they start with `packages/`. All red assertions are in `__tests__/astra-batches-7-9.test.ts`.

## Execution evidence · ran

Node 22.23.5, npm 11.19.1, fresh `npm ci`. The documented demo CLI caught 13/13 mistakes. The verbose gate recorded 81/117 candidate cells and 36 N/A. Findings below use the command executor, full pack lint, evaluated form and per-edit engine. Mutation experiments used disposable copies.

| Package Jest run | Passed | Failed | Skipped |
|---|---:|---:|---:|
| Clean pin, requested parallel command | 365 | 2 timing assertions | 3 |
| Clean pin, serial | 367 | 0 | 3 |
| Review, requested parallel command | 365 | 5 intended reds and 2 timing assertions | 3 |
| Review, serial with repository CI relative budgets | 367 | 5 intended reds | 3 |

The clean parallel p95s were 10.78 ms on the gate and 13.92 ms on XS, against 10 ms. All 29 baseline suites passed serially. The targeted review suite failed at all five intended assertions. The full runs include three inherited expected failures counted as passes. Two skips concern the unavailable private list and one is the inherited padded-ID case. The repository TypeScript check passed on the baseline and review trees.

## Batch 9

### Medium · ran · An invalid stored leaf setting prints as verified

`src/schedules.ts:73` returns raw text. The form renderer trims it at `packages/bim-kernel/src/schedules/forms/support.ts:45`. A stored value of `each_leaf` followed by a space produced exactly the same CLOSING LEAVES cell as a validated `each_leaf`. Full lint reported the first set unreadable. An explicit null also looked identical to a legacy omission in this column. The form needs to distinguish unreadable input from both a positive statement and an unspecified setting. Red assertion at line 25, closingLeaves case.

### Low · ran · Permitted identifiers crowd the observed condition out of the finding

`src/rules/closing.ts:67` puts the complete set ID before the observation. With a legal 40-character door mark and 40-character set ID on a pair in a rated wall, the message ended at “closes only …”. The general requirement survived but the specific leaf named by the record disappeared. Red assertion at line 37.

### Low · ran · The gate can substitute a different closing defect

`__tests__/gate.test.ts:65` tries active-leaf coverage first. Line 176 accepts the first candidate raising the same rule ID. Disabling the active-leaf branch in scratch left all 52 gate tests green. Three of ten dedicated closing-leaves tests failed, so those tests supply the semantic evidence. Objection only.

**Controls, ran.** All seven exported DOUBLE_DOOR pair operations triggered the active-leaf finding. A double-acting single did not. Legacy omission and explicit each-leaf passed as designed. Simultaneously missing closer and latching took precedence and generated one closing finding. Changing the saved set from each-leaf to active-only raised the ID and correcting it cleared it. Changing the reason on an already-open ID updated the full message but yielded empty new/resolved lists. The edit API compares IDs at `packages/bim-lint/src/block.ts:126`. Consumers displaying a persistent explanation need a full refresh for that transition.

## Batch 8

### Medium · ran · A row permutation changes the result

`src/exit.ts:134` groups thresholds by tolerance against the current winner and clears conflict when it finds a sufficiently larger threshold. Three saved thresholds, 35, 35.0000008 and 35.0000016, had identical minimum width and swing, and deductions of 0, 50 and 0. At load 60 the forward order passed. The reverse order reported disagreeing rows. The middle row on its own raised the width error. The selector needs an order-independent decision for accepted quantities. Red assertion at line 50.

### Medium · ran · The message says 888 mm is under 888 mm

`src/rules/exit.ts:75` formats the operands after comparison. For nominal 924.9 mm, a 37 mm deduction and an 888 mm minimum, the error said “888 mm clear (925 mm wide, less 37 mm), under the 888 mm”. The 925 mm control passed. Showing additional precision or the shortfall would explain the decision. Red assertion at line 58.

### Medium · ran · Two incorrect deduction implementations survive all dedicated tests

`__tests__/exit-deduction.test.ts:31` checks the selected value with equal deductions on all three valid rows. Line 69 checks the rule ID when the deduction exceeds the width. A scratch copy that always returned the first row's deduction and removed the zero clamp passed all 14 tests together. An independent table with deductions 0/37/40 exposed the wrong-row implementation. A 950 mm deduction on a 900 mm door printed negative clear width in the mutant, zero in the pinned build. Objection only. Assert the selected value across unequal rows and the displayed zero.

### Low · ran · Conversion can produce an unprintable deduction

`src/exit.ts:148` checks finiteness before multiplication at line 151. A finite synthetic stress value of 1e308 metres passed save validation. Conversion overflowed and the finding displayed “In,fin,ityundefined”. This is a numeric-range defect, outside ordinary fixture dimensions. Objection only.

### Low · design/ran · Duplicate deduction precision can suppress an independent swing result

`src/exit.ts:137` compares deductions by exact numeric identity. Two rows at 35 with deductions of 0.3 cm and the serialized result of 0.1 + 0.2 cm yielded only an inconclusive-table finding. Both rows agreed on swing. An invalid stored deduction in a different load band also stopped both checks. Whole-table rejection of damaged data is documented. The open design question is what precision establishes agreement for otherwise valid rows. Objection only.

### Low · ran/design · A version-only model pin cannot identify deduction semantics

`src/ids.ts:7` keeps Openings at 0.1.0 across these revisions. I resolved the same id/version separately against archived Batch 7 and Batch 8 builds, then ran the identical saved model. Neither resolution reported a missing pack. Batch 7 silently used nominal width and passed, while Batch 8 and Batch 9 raised the deduction finding. Legacy tables read correctly in the new build. This matters when sharing version-only pins between builds. Digest-pinned installations were outside this test. Objection only.

**Controls, ran.** Explicit zero produced the same message as omitting the column. Centimetre conversion, exact minimum, clamp, conflicting duplicate rows, ordinary bad units and negative or nonnumeric cells were exercised. With a valid deduction, a synthetic width discrepancy and a swing discrepancy generated separate findings. The ordinary saved-table replacement test raised the width finding through lintEdit.

## Batch 7

### Medium · ran · An unreadable operation setting prints as an affirmative choice

`src/hardware-sets.ts:43` validates the mechanicalLock enum. The raw form path at `src/schedules.ts:80` emitted the same MECHANICAL LOCK text for `one_operation` and a stored copy with trailing whitespace. The latter raised hardware_set_missing in full lint. This can mislead a reader of the form alone. Red assertion at line 25, mechanicalLock case.

### Low · read · Legacy-record assertion also passes for an absent record

`__tests__/mechanical-lock.test.ts:24` checks `stored(...)?.mechanicalLock` for undefined. A failed lookup has the same result. Assert the record's identity before checking field absence. The rule-outcome tests at line 68 use strict equality and check the actual rule and door. Objection only.

**Controls, ran/read.** A missing load suppressed the operation rule. A supplied zero or stored invalid load gave distinct load-info and operation findings. A valid mechanical setting and an independently flagged electrical setting produced two IDs. Replacing the shared record removed one reason while retaining the other. On D-C1 through D-C6 independently, changing only the load or only the set operation left each clean. This supports the six new mechanical N/A cells under a single-field interpretation. D-C9's named change exercised the new ID. Overall counts describe the candidates tried.

## What I did not check

No physical installation, real project, device behavior or code-compliance outcome. No private term list, large-model benchmark, host UI session or digest-based installation. I did not examine the other review lane, later builder work, or repeat the Batches 1–6 review. The product, host packages and lockfile were unchanged by this review.
