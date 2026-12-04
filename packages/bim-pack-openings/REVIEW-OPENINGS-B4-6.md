# Openings follow-up review

**Verdict.** Hold the table-reader changes for correction. A saved table with a text threshold silently clears both exit findings on a synthetic door, and an unsupported unit can pass save validation. The twelve Batch 6 rules and the isolated demo cases behave as documented on valid fixtures. The public gate totals describe the mutations tried. They undercount what one field change can do. Two existing host defects still account for three expected failures.

## Review boundaries and execution

| Revision | Full commit |
|---|---|
| Upstream base | `43d4e9113112a7a07e3f3240b96ffe8e5db1281e` |
| Previous builder baseline | `ec7950a4c242fe9ef3003067b417b1a691372b7f` |
| Previous published review | `abd9d52eccbea1df93726f94f8e02955d9da307e` |
| Batch 4, first eleven rules | `1f47853e97c734f9f1e51d1a9df960c339af5fa7` |
| Batch 5, independent fix verification | `2f44e270ff274abb1f864a317b8127724ff3a0cd` |
| Batch 6, base of this combined review | `745ee98acc8daa0ae04c4f99ed3d3aa31b8b87d0` |

**Ran.** Cloud Linux, Node 22.23.5, npm 11.19.1. Installed with `npm ci` at both primary pins. Full lint used `runPackLint`. Per-edit controls used the command parser, executor, actual changed and removed IDs, a built `LintEngine` and `lintEdit`. Each pin's README and VERIFICATION supplied the contract. Paths below are relative to `packages/bim-pack-openings` unless they start with `packages/`. Finding locations refer to the final builder pin.

| Pinned baseline or review | Package Jest outcome |
|---|---|
| Clean Batch 5, requested command | 24 suites passed. 284 passed, 3 skipped. |
| Clean Batch 6, requested command | 25 suites passed, 1 failed. 316 passed, 2 failed, 3 skipped. Both failures were the 10 ms p95 assertion, at 16.78 ms for the gate and 12.70 ms for XS. |
| Clean Batch 6, serial, absolute budgets unchanged | 26 suites passed. 318 passed, 3 skipped. |
| Five new Batch 4/5 assertions, isolated on Batch 5 | 5 failed as intended. Controls passed before each disputed assertion. |
| Combined review | Requested command: 25 suites passed, 3 failed. 317 passed, 8 failed, 3 skipped. Seven failures were the added regressions, one was the gate timing assertion. The absolute-budget serial run had the same counts. |
| Combined review, serial with repository CI relative-budget mode | 26 suites passed, 2 failed. 318 passed, 7 failed, 3 skipped. Every failure was one of the seven named review assertions. |

Both clean pins passed `npx tsc -p packages/tsconfig.bim.json --noEmit`. The final review tree also passed the same typecheck. Each full Jest run includes three expected failures counted as passes. The three skips are the superseded padded-ID test plus the configured-path and content tests for the unavailable private list. The builder ran the latter two with its private list. Only public synthetic matcher controls ran here. The builder footprint against upstream comprised the add-on and its existing lockfile changes. The follow-up contains only this report and two test files.

## Batch 5 disposition of the original nineteen findings

**Ran / read.** Compared the imported assertions at `b019d813e999270f1e32041756d7b6b06d33baf4` with Batch 5 and the intervening fix commits. Of 15 previous red cases, eleven are ordinary passing assertions, three are still expected failures, and one is skipped after a contract change. The table distinguishes those cases from findings answered by a new control or by inspection.

| Prior finding | Disposition and evidence at Batch 5 |
|---|---|
| 1. Four gate cells incorrectly N/A | **Fixed for the four reported cells, ran.** The independent full-lint witnesses and gate output agree for D-C5/C6 closing and missing-row diagnostics. `__tests__/astra-gate.test.ts:9`. Another cell remains below. |
| 2. Matcher misses separator and compact variants | **Fixed for the original decoys, ran.** The spawned public scan requires hits in named fixture files for both variants. `__tests__/astra-term-check.test.ts:7`. A different false positive is documented below. |
| 3. Configured missing file passes | **Fixed, ran.** An explicitly nonexistent path failed the existence assertion. With the setting absent both private checks skipped. `__tests__/clean-room.test.ts:129`. |
| 4. Performance gate only prints budgets | **Fixed assertion, ran/read.** Absolute mode enforces median, p95 and maximum. Relative mode enforces a different p95-difference bound. The Batch 6 parallel baseline actually failed the absolute assertion. `__tests__/lint-budget.test.ts:129`. |
| 5. Manifest check too loose | **Fixed, ran/read.** Exact name and sorted peer key set are asserted. `__tests__/clean-room.test.ts:42`. |
| 6. README reads as general design guidance | **Fixed for the cited text, design/read.** Closing and hold-open now describe which saved fields raise each rule. `README.md:36`. |
| 7. Malformed project winner silently falls back | **Fixed for malformed row shape, ran.** A stored short-row project record stops both lookup families. An unrecognized raw scope plus non-array stages on a damaged record also stopped selection. Explicit raw firm scope remained firm. A well-formed nonmatching stage list excluded the record. `src/table-pick.ts:97`, `__tests__/astra-rating-tables.test.ts:49`. See the boundary cases below. |
| 8. Minute columns treated as hours | **Fixed for documented conversions, ran.** 60/36 minute cells exercise both comparisons, and metre widths exercise the exit rule. The factor probe matched all ten time spellings including the empty default, plus default, mm, cm, m, in and ft. Ordinary unsupported units were refused. `__tests__/table-units.test.ts:35`, `src/units.ts:5`. See the unsupported unit exception below. |
| 9. Disjoint stage tables compete | **Fixed for full checks and updates to an existing plan, ran.** Stage-specific full results switched between the intended tables. Changing an existing plan raised three findings and resolved both prior info IDs. Creating the first plan has a separate delta gap below. `__tests__/table-stages.test.ts:49`, `src/table-pick.ts:101`. |
| 10. Catalog creation gives incorrect deltas | **Still red in host, ran.** With expected-failure wrappers removed in scratch, full before/after controls passed. First table save yielded an empty resolved list. Adding an unused set reported an unchanged mismatch as new. `__tests__/astra-catalog-edits.test.ts:42` and `:55`. The before-pass cannot infer the newly created record's kind, then differences the asymmetric result sets. `packages/bim-lint/src/engine.ts:244`, `packages/bim-lint/src/block.ts:126`. |
| 11. Availability scans unrelated elements | **Accepted cost on each fresh elements object, ran/read.** On an unrelated level rename, the catalog index visited all five fixture records with the pack and zero without it. The cache is shared for that object. This does not bound the next revision or a larger model. `src/rules/hardware.ts:24`, `packages/bim-kernel/src/catalog/model.ts:65`. |
| 12. Long table name hides skip reason | **Fixed for the reported case, ran.** Long rating and exit table titles leave the missing-row reason visible. `__tests__/astra-rating-diagnostics.test.ts:29`, `src/text.ts:16`. |
| 13. Three exported pair operations escape classification | **Fixed, ran/read.** The three imported operation cases now produce the pair warning. Opposite-swing pairs separately give the specific exit info. `__tests__/astra-pair-operations.test.ts:17`, `src/door-facts.ts:49`, `src/exit.ts:170`. |
| 14. Editor refuses editable schedule cell | **Still red in host, ran.** Subscription supplies an editable cell. The actual editor planner refused six fields, including the requested cell, at `__tests__/astra-door-schedules.test.ts:41`. Its `openSchedule` omits the provider registry at `packages/bim-editor/src/editor/schedules/schedule-planner.ts:78`. The explicitly pack-aware planner successfully saves the same edit at `__tests__/hardware-sets.test.ts:82`. |
| 15. Negative wall rating silently clears check | **Fixed, ran.** Changing the numeric wall hours to −1 gives inconclusive rating feedback. `__tests__/astra-rating-diagnostics.test.ts:19`. |
| 16. Implausible rating quotes wrong source | **Fixed, ran.** The original mixed instance case passed. Inherited text 90 with unrelated instance text quoted `arch.fire_rating`. Inherited numeric 91 with instance text 90 quoted `arch.fire_resistance` and 91. `src/ratings.ts:44`, `__tests__/astra-rating-diagnostics.test.ts:9`. |
| 17. Padded ID differs across schedules | **Changed contract, ran/read.** Raw schedule text survives. Lookup now reports padding as an unresolved assignment. The old expectation that padded text should resolve is skipped. `src/door-facts.ts:36`, `__tests__/astra-door-schedules.test.ts:53`. Case normalization and rename remain inconsistent below. |
| 18. Non-string stored field displayed blank | **Fixed for original numeric field, ran.** The form now prints an unreadable marker for numeric closing data. The optional pair introduced in Batch 6 has a separate display gap. `__tests__/hardware-sets.test.ts:110`, `src/schedules.ts:69`. |
| 19. Throwing handing reader reported as missing data | **Fixed, ran/read.** The injected throw is distinguished from an empty result. The rule emits a reader-failure message. `__tests__/door-facts.test.ts:91`, `src/rules/hardware.ts:59`. The stock reader did not throw in these fixtures. |

The two catalog assertions and editor assertion were run as ordinary tests on the Batch 5 pin. All three failed at the intended final comparisons. Batch 6 changed neither these assertions nor the implicated host files.

## New findings

### High · ran · A text threshold silently selects a lower exit row

`src/exit.ts:119` ignores a threshold whose cell is text. Saving the middle fictional boundary as the string "35" succeeded. With the numeric boundary, the 800 mm fixture door serving 35 raised both exit findings. With the text boundary, full lint raised none. An unreadable-row diagnostic or a refusal at save would preserve feedback. Red test `__tests__/astra-followup.test.ts:16`.

### Medium · ran · An unsupported time unit passes catalog validation

`src/units.ts:8` looks up unit names in an ordinary object and checks only for a null result. The benign string "constructor" resolves to an inherited member. The command saved the rating table, contrary to the documented unknown-unit refusal. Multiplication in `src/rating-table.ts` then uses a non-numeric factor. Red test `__tests__/astra-followup.test.ts:41`.

### Medium · ran · Saved tables outside the current stage are described as absent

`src/table-pick.ts:107` collapses an empty catalog and an empty active-stage selection. Both messages say no table is saved, at `src/rules/rating.ts:55` and `src/rules/exit.ts:93`. The same two saved records produced three substantive findings when switched to occupancy. A user following the inactive-stage message could add redundant records. Red test `__tests__/astra-followup.test.ts:27`.

### Medium · ran · First stage-plan creation omits resolved findings

`packages/bim-lint/src/engine.ts:244`, `__tests__/table-stages.test.ts:49`. With no explicit plan and two tables limited to occupancy, full lint reported two info findings. Creating the occupancy plan raised all three new findings in the edit block but resolved neither old ID. Replacing an existing plan with the same final stage resolved both correctly. This is another consequence of prior finding 10. Objection only, covered structurally by its two host reds.

### Low · ran/read · Case variants still resolve under the claimed exact-ID contract

`src/door-facts.ts:38` calls catalog lookup, whose key folds case and repeated internal whitespace at `packages/bim-kernel/src/catalog/kernel-rows.ts:17`. A door naming "hw-1" passes against "HW-1". The existing test explicitly expects this behavior at `__tests__/door-facts.test.ts:45`, while `VERIFICATION.md:175` claims exact matching. Correct the contract or the lookup. Red test of the documented contract at `__tests__/astra-followup.test.ts:47`.

### Medium · ran · Catalog rename attaches a previously unresolved door

`src/hardware-sets.ts:64` uses a normalized reference key. Lint first declared the padded ID unresolved. Renaming the saved set then rewrote the door field and cleared its warning. The single catalog edit changed an assignment that the package had reported as unmatched. Red test `__tests__/astra-followup.test.ts:54`.

### Low · ran · A numeric matcher decoy matches inside another number

`__tests__/clean-room.test.ts:104` checks literal substrings before its numeric-token guard. The public synthetic decoy 666 matched the fictional value 1666 at `__tests__/fixtures/exit-table.ts:20`. The scan exited 1, contradicting its whole-number comment. Objection only. No private term material was used.

### Low · ran · The next exit row applies before its stated lower bound

`src/exit.ts:119` compares load plus 0.000001 with the threshold. A positive load of 0.9999995 selected the row from 1. At 34.9999995 the swing requirement from 35 fired. Integer controls at 1, 34, 35, 139 and 140 selected their expected rows. The command accepts fractional quantities and the documented rule selects the greatest minimum at or below the load. Objection only.

### Low · ran/read · A blank stage identifier can hide a malformed project record

`src/table-pick.ts:98` considers every array of strings readable. A malformed stored project candidate with a short row and stages containing only an empty string was excluded, so the firm row governed. A non-array stages value on the same damaged record stopped the check as intended. The underlying stage schema allows an empty string. The conservative raw fallback therefore misses an unusable identifier. Separately, `src/table-pick.ts:73` treats an unreadable current stage as matching every table. That case was inspected only. Objection only.

### Low · ran/read · Unknown door operation gets a definite non-swing explanation

`src/exit.ts:171` sends every uncategorized operation to the same branch. USERDEFINED on a synthetic exit produced "isn't a swinging door" at `src/rules/exit.ts:102`. The operation gives insufficient information for that conclusion. Known sliding and opposite-leaf operations received their appropriate reasons. Objection only.

### Low · design/read · Swing depends on English display text

`src/exit.ts:173` parses the beginning of the provider's display value. The provider converts a structured ±1 side into English at `packages/bim-pack-architecture/src/fields.ts:98`. A presentation-only change could turn a known direction into an unreadable result. Current strings and a type-only operation change worked. A stable provider value would remove that dependency. Objection only.

### Medium · ran/design · Pair width compares the entire nominal opening

`src/rules/exit.ts:70` uses the opening width. The existing test at `__tests__/exit-rules.test.ts:107` accepts an 1800 mm pair against the fictional 1666 mm row. Sketching that model as two equal 900 mm leaves illustrates the information lost when a question concerns one usable leaf. The README already identifies nominal width as a limitation at `README.md:80`. Neither the two-leaf split nor usable clearance is established by a passing finding. Objection only.

### Medium · ran · A gate cell marked N/A takes one field edit

`__tests__/gate.test.ts:78` tries one positive load on a door without an exit designation. From the fully corrected gate, setting D-C6's load alone to zero raised only its exit_not_checked. On Batch 6 a positive 0.5 also isolated the same finding because no row covered it. The verbose gate classified the cell as requiring two changes on both pins. Counts are 57/77 and 68/96 among listed candidates, with at least 58/77 and 69/96 witnessed respectively. Objection only. The original four gate reds are separately satisfied.

### Medium · ran · Dropping D-F10 can satisfy the repair assertion

`__tests__/gate.test.ts:12` initializes a findings bucket for every expected ID, including missing elements. The actual fix deletes then recreates D-F10 with the same ID and 1000 mm width at `__tests__/fixtures/made-up-openings.ts:69`. In a control I omitted only the recreation. The fully corrected gate still had zero findings with D-F10 absent. Comparing buckets at `__tests__/gate.test.ts:41` cannot establish that the repaired door exists or that its other fields survived. Objection only.

### Medium · ran · The Batch 6 form can present an invalid pair as ordinary values

`src/schedules.ts:78` applies the legacy "none" default per cell without validating the pair. An orphan side on a stored record displayed as "none" and "free". Full lint correctly reported the assigned set unreadable. An explicit null lock was displayed as blank, while a numeric value was marked unreadable. A true legacy set with both fields absent correctly showed "none" and blank. Red test `__tests__/astra-followup-display.test.ts:13`.

### Medium · ran · A readable stored mark can erase the complete modeled outcome

`src/rules/egress.ts:37` puts the door mark ahead of the outcome and clips the whole message to 160 characters. A 40-character command-created mark and a 40-character set ID preserved the outcome. A stored 160-character mark accepted by the kernel reader at `packages/bim-kernel/src/elements/read.ts:67` yielded only 159 mark characters and an ellipsis. The finding still selected the right element. Red test `__tests__/astra-followup-display.test.ts:26`.

### Low · design · Batch 6 diagnostic wording exceeds the modeled claim

`src/rules/egress.ts:37` says the door cannot be exited in one motion. The software establishes which abstract states of the assigned set hold the modeled side. A standalone finding omits the README's qualification that release paths are absent from this model. Someone reading the finding outside the README could mistake a model diagnostic for an observed condition. Objection only.

## Independent controls and limits

- **Ran, Batch 4 and 5.** The Batch 4 demo CLI and Batch 5 CLI each reported 11/11. Each original mistake was also run in isolation from a freshly built D-101 in the final demo. The Batch 6 CLI reported 12/12, and all twelve fresh-baseline trials had zero initial findings and exactly the named rule afterwards. `examples/miswire-a-door.ts` builds the good door through real commands. The verbose gates produced 7 clean/11 single-finding doors on Batch 5 and 8/12 on Batch 6.
- **Ran/read, Batch 4.** A type-only load did not designate an exit. An instance zero produced an invalid-load info. An edit changing only the type's operation raised the swing finding while the preexisting width finding stayed off the new list. Direct load and direction edits produced the corresponding deltas. The demo's wall ID distinguishes hosts. It is a stable reference even when it is a poor human label. No need to restore the old ambiguous wall wording.
- **Ran/read, Batch 6.** Compared an independent expected-state enumeration with the implementation. Legacy and explicit none sets had zero flagged states. Both valid free settings had zero. The two valid held settings had respectively one and three of the four abstract states flagged. Paired validation rejected orphan and invalid values on save. On malformed stored records, the assigned door reported an unreadable set and omitted the outcome rule. A missing assignment with a saved set produced the missing-set finding. A missing load suppressed the outcome, a positive load enabled it, and zero or invalid supplied load produced both the exit-info and the independent outcome finding. These are claims about the saved synthetic fields.
- **Ran, Batch 6 per edit.** Two designated doors shared a saved set. A third used a different set and a fourth shared the set without a load. Replacing the shared record raised exactly two outcome IDs and reversing the edit resolved both, agreeing with full lint in each direction. One repeat under contention deferred on the default budget. A functional rerun with a 10-second allowance confirmed the same IDs. Neither run estimates a timing percentile.
- **Read, Batch 6 matrix.** Six new N/A cells for the egress rule start with both the designation and the set configuration absent. A single change to either field alone cannot satisfy both prerequisites. D-C8's two new rated-door N/A cells likewise start with an unrated door and host and a sound set. The D-C7 success at `__tests__/gate.test.ts:80` uses one catalog command writing both previously absent optional fields. D-C8 is the cleaner single-field control. The 28 N/A cells are a pinned candidate list, not an exhaustive enumeration.
- **Ran/read, timing.** The active benchmark times only rating, set-closing and wall-rating edits at `__tests__/lint-budget.test.ts:40`. Whole-set replacements there also supply fixture defaults for other fields. There is a functional exit-table replacement test at `__tests__/exit-rules.test.ts`. Load, direction, exit-table and Batch 6 shared-side edits have no targeted latency distribution. The builder's XS timings describe its 2,121-element fixture. Catalog scanning across revisions and fan-out on larger models remain unmeasured.

## What I did not check

No real project, physical installation, code-compliance assessment, release-path design or hardware validation. No state-explorer or parity study. No private term list, large-model performance run, new interactive host integration, repository-wide docs/licence sweep or separate full Jest baseline at the Batch 4 pin. Existing host behavior was exercised through the planner and lint APIs. The standalone CLIs and package and repo checks above are the execution evidence. The fork’s published review remains at the previous review SHA above. The assigned builder branch advanced to `e0eba12e84cc50392eb5a60f8df7c933fb5cb509` during verification. This report ends at the requested Batch 6 pin.
