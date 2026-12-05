# Verification: bim-pack-openings (slice 1, the OP-7 exit-door rules, the review fixes, OP-6 and batches 7 to 15)

Every claim is labelled **ran** (a command ran and its output is quoted), **read** (code read at upstream main
`43d4e911`) or **design** (a choice the builder made, and it can be reversed). Timings are from the integrator Mac,
a fanless laptop, with one heavy job at a time.

## What ran

- **ran**: jest on this package (43 suites, 640 tests pass and 1 is skipped), with the private clean-room term list
  enabled (batch 14; batch 13 with the twin addition was 41 suites and 596). The full suite ran with
  `MUTINYBIM_PERF_BUDGETS=relative`, as CI sets it; the timing file also ran alone in the default mode (see "Lint cost
  per edit"). The skipped test, and the four held as expected failures, are listed under "The review" and "Batch 10"
  below.
  `node node_modules/jest/bin/jest.js --ci --runInBand packages/bim-pack-openings`
- **ran**: a narrow typecheck of this package's src and tests (exit 0), and the repo's `npm run -s typecheck`
  (exit 0, 44 s at batch 14).
- **ran**: ESLint on the package (exit 0). See the gaps below: the repo's rules barely touch this package.
- **ran**: the licence check, `node eslint/plugins/mutinybim-oss-boundary-licenses.mjs`:
  "38 packages, all Apache-2.0; 0 chat packages, no refused dependencies".
- **ran**: the neighbouring upstream checks pass (7 suites, 30 tests): import layers, the lengths-in-display-units
  ratchet, image packages, pack isolation, the civil pack, the core tool budget, and no add-on cycle in lint.
- **ran**: `npm run -s docs:check` (exit 0).
- **ran**: footprint. Against `43d4e911`, the branch changes only `packages/bim-pack-openings/**` and the two
  workspace entries in `package-lock.json` (batches 11 to 14 change only the package entry's version, now 0.5.0). No file
  under bim-kernel, bim-lint or bim-first-party changes.
- **ran**: the miswire demo, `node node_modules/tsx/dist/cli.mjs packages/bim-pack-openings/examples/run-demo.ts`.
  It ends "20 of 20 mistakes were each caught by exactly one check." (batch 14) `__tests__/demo.test.ts` runs the same
  mistakes in jest.

### The review (ran)

A hostile review of slice 1 (`REVIEW-OPENINGS.md` beside this file, reviewing `ec7950a4`) raised 19 findings and
15 red tests (`__tests__/astra-*.test.ts`, kept here as regression tests). All 15 were still red on `1f47853e`.

- 11 of them are now plain passing tests, each turned green by its fix.
- Three stay red on purpose, as jest `it.failing` tests: they pass while the bug is there and fail once it is fixed.
  Each is a gap outside this package:
  - the editor's schedule cell planner opens a schedule without the add-on's fields;
  - the lint engine's pre-edit pass doesn't re-run rules for a record the edit creates (two tests).
  The add-on's side of the schedule edit is shown working by a control test in `__tests__/hardware-sets.test.ts`.
- One is skipped with an objection to what it asks for: lint passing a set id with spaces at its ends. Lint now
  agrees with the door schedule instead, which shows the stored value as is.

The findings without a red test were each either fixed with a new test or answered with an objection. The fix
commits and objections are in the review notes kept beside this work.

### The gate (`__tests__/gate.test.ts`, ran)

- Eleven clean doors raise no openings finding. Twenty miswired doors raise exactly one each, and together they
  cover all twenty rule ids (batch 14; the list below is from earlier batches and still applies). Batch 10: a door missing from the model counts as a failure, never as a clean door,
  and with every fix applied every door is still there (D-F10, replaced to widen it, is 1000 mm with its set).
- Each miswired door's fix clears it without touching any other door. With every fix applied, the facility has no
  openings findings.
- Mutation proof: one named single change per rule on a clean door raises exactly that rule on that door, and
  nothing on any other door (all twenty rules).
- Wider matrix, each clean door against each rule (220 combinations at batch 14), trying every listed single change
  per cell: 140 pass with one change, and 80 are logged N/A. The N/A cells are pinned, so a cell that passed can't quietly turn
  into an N/A. Each needs two changes:
  - the door is unrated and stands in an unrated wall, so the rated-door rules need two changes;
  - the door's set already lacks a closer or latching;
  - rating the wall also trips the closing rule;
  - the swing rule on a door with no occupant load and no egress direction;
  - the width mutation gives the door a load of 150. On a door with no egress direction, that load's row needs a
    swing direction, so "not checked" fires too, or alone where the door is already wide enough;
  - any egress rule on a door with no occupant load needs a load and a lock.
  Batch 10: D-C6's "not checked" cell now passes with a load of 0, which doesn't read (the review showed one change
  was enough).
  Every rule has at least one passing combination.

### The exit-door rules (`__tests__/exit-rules.test.ts`, ran)

These 24 tests cover the following:

- the exit table record and its row picker;
- doors with no load;
- swing with and against egress, below the swing threshold, and the door's swing side flipped (−1);
- double-acting doors, which swing both ways and pass;
- pairs;
- width under the minimum, exactly at it, and with a large load;
- width still checked when the swing can't be;
- every "not checked" reason.

One per-edit `lintEdit` test shows that editing the exit table raises the width finding.

### OP-6: egress on an electrified opening (ran)

`__tests__/electrified-lock.test.ts` (11 tests) covers the two hardware-set fields:
- the choices;
- a set saved without them still reads, as not electrified;
- all four lock and egress-side pairs save;
- an electrified lock with no egress side is refused, and so is an egress side with no electrified lock, each
  naming the field;
- the hardware-set form shows both fields.

`__tests__/egress-rule.test.ts` (18 tests) covers:
- the lock's four states, and which of them block egress for each pair of fields;
- the exact message for a fail-secure lock and a fail-safe lock that hold the egress side;
- the passing cases;
- a long door mark and set id, which still leave the blocking states in the message;
- a door with no occupant load (not checked);
- a load that doesn't read (still checked for its lock);
- a door with no readable set (left to `hardware_set_missing`);
- per edit, through `lintEdit`: holding the egress side raises the finding, and freeing it resolves it.

The gate has two more doors: D-C8, a clean exit door whose fail-safe lock leaves egress free, and D-F12, whose
fail-secure lock holds it. The demo has a twelfth mistake.

### Batch 7: egress-side locks that aren't electrified (`__tests__/mechanical-lock.test.ts`, ran)

These 20 tests cover the following:
- the `mechanicalLock` choices, each one saving, and a set saved without the field;
- the field sitting beside an electrified lock without changing it;
- no fail state: `fail_safe` and `fail_secure` are refused here;
- the form column;
- `egress_lock_operation`:
  - the exact message for a lock that needs a key, a tool or special knowledge, and for one that takes more than one
    operation;
  - the passing cases;
  - a door with no load, and one with no readable set;
  - both egress rules on one door, one claim each;
  - the electrified four-state check left as it was;
  - a long mark and set id;
  - per edit, a key-needed lock raising the finding.
- The rule tests use `toStrictEqual`, because `toEqual` ignores an undefined array item. That would let a test naming
  an id that doesn't exist yet pass while red.

The gate has two more doors: D-C9, whose lock opens in one operation, and D-F13, whose lock needs a key, a tool or
special knowledge. The demo has a thirteenth mistake.

### Batch 8: clear-width deductions (`__tests__/exit-deduction.test.ts`, ran)

These 14 tests cover the following:
- the optional `clear_width_deduction_mm` column, read per row in millimetres or converted from cm, with no
  deduction when the column is absent;
- a door exactly at the minimum after the deduction passes, and 1 mm narrower fails;
- nominal width when the column is absent;
- the message naming the clear width, the nominal width and the deduction, outcome first, and unchanged when there's
  no deduction;
- a deduction at least as wide as the door, which leaves no clear width;
- rows that differ only in their deduction, which disagree;
- the long-name cap;
- refusals at save for a unit that isn't a length, a cell that isn't a number and a negative cell, each naming the
  column;
- a stored table with a negative deduction, which stops the check;
- per edit, adding the column raising the width finding.

The fixture's 37 mm is made up. No new rule id, so the gate, the matrix and the demo are unchanged: 81 of 117 cells
pass, and the demo catches 13 of 13 mistakes.

### Batch 9: closers per leaf on pairs (`__tests__/closing-leaves.test.ts`, ran)

These 10 tests cover the following:
- the optional `closingLeaves` field (`each_leaf` or `active_leaf_only`), an unknown value refused, and the form
  column after CLOSING;
- `rated_door_closing_latching` flagging a rated pair, or a pair in a rated wall, whose set closes only its active
  leaf, with the exact messages;
- `each_leaf` and an absent value passing;
- the field ignored on a single leaf and on an unrated pair in an unrated wall;
- per edit, the change raising the finding.

No new rule id. The gate matrix tries closing only the active leaf first on pair doors with a closer. The cells are
unchanged: 81 of 117 pass, and the demo catches 13 of 13 mistakes.

### Batch 10: the batch 4 to 6 verify pass (`__tests__/review-b4-6-fixes.test.ts`, `__tests__/egress-fail-safe.test.ts`, ran)

A second hostile review (`REVIEW-OPENINGS-B4-6.md` beside this file, reviewing `745ee98a`) raised one high, nine
mediums and seven lows, with 7 red tests (`__tests__/astra-followup*.test.ts`). The reviewer's patch put the report at
the repository root; it was applied with its authorship kept, with the report moved beside this file so the branch
still touches only this package. It applied without conflicts. One test needed adapting to batch 7: the hardware-set
form gained a MECHANICAL LOCK column at the end, so the review's lock-pair test reads the two cells before it
(`slice(-3, -1)` for `slice(-2)`), marked in the test. All 7 are now plain passing tests.

| Finding | Answer | Evidence |
| --- | --- | --- |
| High: a text occupant count silently picks a lower exit row | **Fixed.** A lookup column (`min_occupants`, `wall_rating_hr`) must hold numbers of 0 or more, refused at save. The table pick re-reads stored records with the same schema, so a table written by hand stops the check. | review test; 6 builder tests |
| Medium: the unit "constructor" passes save | **Fixed.** A unit is looked up as the add-on's own entry only. Only all-lowercase names could slip through, since units are lowercased: "constructor" and "\_\_proto\_\_". | review test; 16 builder tests |
| Medium: tables saved only for other stages reported as absent | **Fixed.** "No rating table applies at stage X (N saved for other stages)." No saved table at all still says none is saved. | review test; 2 builder tests |
| Medium: a rename attaches a door lint called unresolved | **Fixed** with the low below: only doors naming the set's exact id follow a rename or block a delete. | review test; 4 builder tests |
| Low: case variants resolve against the exact-id claim | **Fixed the lookup, not the contract.** The door's text must equal the saved id, letter case and spaces included, as the door schedule shows it; the finding gives the saved spelling. Consequence, tested: a rename that only changes letter case doesn't reach the doors (the kernel calls it the same name), so they are flagged. | review test; 2 builder tests |
| Medium: the form shows an invalid lock pair as ordinary values | **Fixed.** The form checks each record with the hardware-set schema: a faulted field reads "invalid (…)", a needed missing one "missing", a null "unreadable (null)". | review test; 5 builder tests |
| Medium: a long stored mark clips the egress outcome | **Fixed for every rule.** A door's mark is cut to the 40 characters a command allows. | review test; 2 builder tests |
| Low: wording beyond the modelled claim | **Fixed.** Both electrified-lock messages say "in the modelled states"; the fail-safe one adds "(no release paths)". | exact-message tests |
| Medium: first stage-plan creation omits resolved findings | **Accepted as a host gap**, held red by a new `it.failing` test. It is the catalog-create gap again: the pre-edit pass can't see the record the edit creates. | `table-stages.test.ts` |
| Low: a numeric decoy matches inside another number | **Fixed.** A one-number term is tested before the literal test. The matcher moved to `__tests__/helpers/term-match.ts` so public decoys can test it. | 2 builder tests |
| Low: the next row applies a hair before its count | **Fixed.** Rows are compared exactly: counts are typed numbers, not arithmetic. | 2 builder tests |
| Low: a blank stage id hides a damaged project record | **Fixed:** a blank stage id reads as unknown, so the damaged record applies everywhere and stops the check. **Accepted:** a current stage that can't be read makes every table apply. Only a stage plan written by hand can get there, and two applying tables still stop the check; one table naming another stage would then be used. To fix when stage plans get a fault state. | 2 builder tests |
| Low: an unknown operation is called "not a swinging door" | **Fixed.** Sliding, folding, lifting, revolving and rolling operations keep that reason; USERDEFINED, NOTDEFINED and unknown values get "doesn't say how the door moves". | 8 builder tests |
| Low: swing depends on English display text | **Accepted, fails safe.** Reading the provider's structured side would copy the Architecture add-on's logic into this one. If its words change, the side reads as unknown and the door gets "not checked", never a pass. A stable provider value is a host ask, not made here. | read |
| Medium: pair width compares the whole nominal opening | **Disagree with changing it here.** Which leaf counts (the active leaf, or both when both open in one motion) is a trade call. It goes on the questions for the trade; the deduction column (batch 8) covers a fixed allowance meanwhile. | read |
| Medium: an N/A gate cell takes one field edit | **Fixed.** The matrix tries a load of 0 for `exit_not_checked`; D-C6's cell passes. | gate matrix |
| Medium: dropping D-F10 can satisfy the repair check | **Fixed.** A door missing from the model counts as a failure, and D-F10's replacement is checked for its width and set. | 2 gate tests |
| (Run notes) the 10 ms p95 failing under parallel jest | **Accepted.** That's the environment; `MUTINYBIM_PERF_BUDGETS=relative` is the CI mode. One full serial run here hit a max outlier under load (load average 2.6); the file alone passed with a max of 3.1 ms. | `lint-budget.test.ts` |

**The trade's ruling on the fail-safe case (ran).** A fail-safe electrified lock that holds the egress side is now
`openings.egress_held_fail_safe` (warning, rule version 1): "D-101: can't be exited in one motion while powered and
secured, in the modelled states (no release paths); set HW-101's fail-safe lock holds the egress side."
`openings.egress_blocked` stays an error for fail-secure, at rule version 2 since its claim narrowed, so a decision
taken against version 1 re-opens. A separate rule rather than one rule with two severities, because a finding's id
is its rule and its doors: an accepted warning must never hide the error when the set changes to fail-secure.
Tests cover the following:
- the two rules exclusive on every lock and side pair;
- per edit, fail-safe to fail-secure resolving the warning id and raising the error id, under a different finding
  id, and back again;
- both messages whole at demo-length marks and ids.

The gate gains D-C10 (fail-secure, egress free; clean) and D-F14 (fail-safe, held; the warning's miswired door). The
named mutations are now single fields: holding D-C10's egress side raises the error, and holding D-C8's raises the
warning. The demo has a fourteenth mistake.

### Batch 11: two verify passes on batches 7 to 9 (`__tests__/review-b7-9-fixes.test.ts`, ran)

Two independent hostile reviews of `2db59ed4` arrived, each with 5 red tests:

- **Astra** (`REVIEW-OPENINGS-B7-9.md`, `__tests__/astra-batches-7-9.test.ts`): five mediums and six lows. It came as
  a patch and was applied with authorship kept, with the report moved beside this file.
- **Sol** (`REVIEW-OPENINGS-B7-9-SOL.md`, `__tests__/review-b7-9-red.test.ts`): two mediums, two lows and three
  objections. It came as loose files and was copied in, with Sol credited in the commit message. One edit to the
  report: line 9 no longer names the upstream owner, for this package's clean-room rule. The test is unchanged.

The reviews overlap. Each defect is fixed once, and the table maps every red to its fix. Before batch 11, three of
Astra's reds were already green at the batch 10 tip `27b3b136`, and four of Sol's were green at the first batch 11
push `fcd28302`. All 10 are now plain passing tests.

| Finding (review) | Answer | Evidence |
| --- | --- | --- |
| Medium: an invalid stored leaf setting prints as verified (Astra, batch 9) | **Fixed in batch 10, sharpened here.** The form checks each record with the hardware-set schema; that's the batch 5 review's form finding, so the same helper and not a second fix. Batch 11 quotes the stored value, so a stray space shows: `invalid ("each_leaf ")`. A null reads "unreadable (null)", and an absent field reads as unspecified ("" for CLOSING LEAVES, "none" for MECHANICAL LOCK). One helper serves every choice column; LATCHING is tested too. | Astra red; 3 builder tests |
| Medium: an unreadable operation setting prints as a choice (Astra, batch 7) | **Fixed in batch 10** by the same helper; pinned with the leaf case. | Astra red; builder test |
| Medium: a row permutation changes the result (Astra, batch 8) | **Fixed in batch 10.** Counts compare exactly, and exact equality is transitive, so grouping doesn't depend on order; near-duplicate counts need no save refusal. All six orders of the review's rows pick the 35.0000016 row (deduction 0) and give the same findings. | Astra red; 2 builder tests |
| Medium: the unit "constructor" reaches the deduction column as NaN (Sol, batch 8) | **Fixed in batch 10**, at the root cause the batch 4 to 6 review found: `src/units.ts` looks a unit up as the add-on's own entry (`Object.hasOwn`), never an inherited member. One fix covers every unit column. The table is refused at save, and a stored copy stops the check. | Sol red; batch 10's 16 unit tests |
| "888 mm clear, under the 888 mm" (Astra medium, Sol low, batch 8) | **Fixed.** The widths the door has round down; the width it needs and the deduction round up. So the shown subtraction is never more than the shown clear width, which is under the shown minimum: nothing displayed reads as a pass. The finding states the shortfall, for example "887 mm clear (900 mm wide, less 13 mm), 0.4 mm short of the 888 mm". Under the display step, it's given to 0.1 mm (0.001"), or "just short of". A sweep over 300+ fractional widths and deductions checks the inequality on every message. What the rule decides is unchanged (rule version 1). | Astra red; Sol red; 10 builder tests |
| The zero floor isn't stated (Sol, batch 8) | **Fixed.** "0 mm clear (the 950 mm deduction exceeds the 900 mm width), 888 mm short of the 888 mm …"; "equals" when it's exactly the width. | Sol red; 3 builder tests |
| Overflow after conversion (Sol medium, Astra low, batch 8) | **Fixed on save and on read.** A finite width or deduction cell that overflows in millimetres is refused at save ("column k, row n: too large to convert to millimetres"). On read, the table pick re-parses every stored record with that schema, and `exitRow` checks the converted values again. Both ran: without the save check, the 3 save tests fail; with only the read guard, the stored-table test still stops the check with that reason. 1e300 m still saves. Rating columns convert by factors of 1 or less, so they can't overflow. | Sol red; 5 builder tests |
| A long mark clips the message (Astra low on closing, batch 9; Sol low on `egress_lock_operation`, batch 7) | **Fixed in two places.** Batch 10 cuts every door mark to 40 characters, which is what turned Sol's red green. Batch 11 then read every rule's message for order. All three closing messages and both `operation_mismatch` messages now give the observation first, then the set id, then the rest. For example "no pair hardware (hardware set HW-1) on a pair door (…)", where the observation used to come after a 39-character operation name. With a 40-character mark and set id, only the tail can be cut. The handing message was trimmed to fit. The other rules (rating, exit, egress, hardware set missing) already lead with the outcome. | Astra red; Sol red; 5 builder tests |
| Objection: two wrong deduction builds survive (Astra, batch 8) | **Fixed.** Unequal deductions (0, 37, 40 mm) are read per count at seven loads; at 60 occupants, 925 passes and 924 fails. The floor is pinned as displayed. On scratch edits, ran: first-row deduction fails 2 tests, and no clamp fails 1. | 3 builder tests |
| Objection: the legacy-record test passes for an absent record (Astra, batch 7) | **Fixed.** It checks the record's id before the field. | `mechanical-lock.test.ts` |
| Objection: a version-only pin can't tell builds apart (Astra, batch 8) | **Fixed.** A versioning rule (README, "Versions"). 0.2.0 at the first batch 11 push and 0.2.1 at this tip (messages and display only). A test checks that the manifest, `package.json` and the lockfile's entry agree. Builds up to `27b3b136` all say 0.1.0, so pin those by commit. | `pack.test.ts` |
| Objection: the gate uses `toEqual` on id arrays (Sol, batch 7) | **Fixed.** Every gate assertion is now `toStrictEqual`, so `[undefined]` can't pass as `[]`. The gate stays at 58 tests, all green. | `gate.test.ts` |
| Objection: the gate can substitute another closing defect (Astra, batch 9) | **Accepted as evidence; no change.** The gate checks rule ids per door. The closing-leaves tests are the evidence for the active-leaf branch. | read |
| Objection: absent, unknown and unsupported leaf information are treated differently (Sol, batch 9) | **By design.** An absent `closingLeaves` is a readable legacy record and makes no per-leaf claim. An unknown stored value makes the set unreadable (`hardware_set_missing`). An operation that doesn't say how the door moves gives "not checked". Whether an absent field should be flagged on a rated pair is README trade question 3, still open. | read |
| Objection: a malformed deduction or a conflicting duplicate stops both exit checks (Sol, batch 8), and 0.3 and 0.1 + 0.2 disagree (Astra, batch 8) | **Kept.** One damaged or ambiguous table stops both checks, as the README says, even where the swing could have been compared. Rows for one count must agree exactly. That never picks a row silently, and a tolerance would bring back the order dependence fixed above. | design |
| Run note: a new reason on an open id gives empty new and resolved lists (Astra, batch 9) | **Host behaviour.** The edit API compares ids (bim-lint `block.ts`). Listed under known gaps; not an engine ask. | read |

### Batch 12: exit designation and the passive single-motion rule (`__tests__/exit-designation.test.ts`, `__tests__/egress-single-motion.test.ts`, ran)

Both tickets were written red first: 9 of 14 designation tests and 18 of 27 single-motion tests failed before the
change (logs `b12a-red.log`, `b12b-red.log`). The tests that passed while red pin today's behaviour, such as a blank
designation, or are refusals that a bad case met for another reason before the field existed. After the change, a
direct parse of each bad restraint list confirmed it is refused for its own reason.

| Ticket | What changed | Proof |
| --- | --- | --- |
| 12a | Door field Designated exit (Openings), `openings.egress_door`, a boolean pack parameter. Yes makes an exit door, No makes it not one, and blank keeps OP-7's marker (a supplied occupant load). The exit and egress rules read it. An unreadable designation keeps the lock rules running and stops the width and swing checks, as an unreadable load does. `exit_not_checked` explains a designation that doesn't read, Yes with no load, and No with a load. The door hardware schedule has an EXIT column (template revision 2). | The field reaches the Inspector's registry with its `set_element_values` writer. The schedule column evaluates (the engine stores a boolean as 1). Yes, No, blank, unreadable and empty cases run, with and without a load. A 40-character mark stays inside the cap. Per edit, setting and clearing the designation raises and resolves the findings. |
| 12b | Hardware-set field `egressRestraints`: up to four restraints, each a label (24 characters, once each) released `with_latch` or `separate`; `with_latch` needs latching. New rule `openings.egress_single_motion` (error, version 1): an exit door whose latch plus separately released restraints take more than one operation. It defers to `egress_lock_operation` when the set already says several operations or a key. Its finding names the door and the set's record. The hardware-set form shows EGRESS RESTRAINTS, before the lock columns. | Two and three operations, no latch, and the clean cases. Exit doors only (designated Yes even with no load, or blank with a load). The deferral, an electrified set, and the cap. Gate doors D-C11 (clean) and D-F15 (miswired, with its fix), a named mutation, and pinned N/A cells (D-C1 to D-C6 aren't exit doors; D-C11 is unrated). The 15th demo mistake. |
| 12b, acceptances | The finding id is the rule plus the sorted door and set-record ids. | Switching the door to another failing set gives a new id: per edit, the old id resolves and the new one is new. Renaming the set gives a new id. Editing the set down to one operation resolves it. **Pinned residual:** an edit inside the same set that still needs more than one operation keeps the id and changes only the message. The host keys acceptances by finding id and rule version, with no content fingerprint. **Pinned contrast:** the older lock rules name the door alone, so a switch to another failing set keeps their id. |
| Version | 0.3.0 (a field and a rule added), in the manifest, `package.json` and the lockfile entry. No existing rule's `version` moves: with the new fields blank, every existing rule decides as before. | `pack.test.ts` version agreement. |

Reviewer tests touched: `astra-batches-7-9.test.ts` addresses MECHANICAL LOCK by column index, now 11; a merge note
says why. No other reviewer test changed. Any position for the new form column moves some reviewer test's index,
and this placement moves only one.

### Batch 13: GPT Pro's P5 logic review of the rules (`__tests__/p5-review.test.ts`, `__tests__/p5-stage-failure.test.ts`, ran)

P5 found no contradictions and a stable rule order. Its verdict was that the rules are "not complete or stable under
the input and acceptance model". Before this batch, the builder had already checked three of its findings against
`739c8832` (F2, F3 and F4), and all three held there.

The tests were written red first. 26 of 32 failed before the change (log `b13-red.log`). The 6 that passed pin
today's behaviour: a clean door, a table with no stages, and a same-claim edit that keeps its id. Pro's witnesses
T1 to T3 are in these tests as written (T2 injects a stage-read failure by mocking the kernel lifecycle entry; the add-on is
its only caller on that module path).

| Finding | What changed | Proof |
| --- | --- | --- |
| F1 (high): a stale acceptance hides a new defect | **One claim per rule, and the record in the id.** `rated_door_closing_latching` is retired; in its place are `rated_door_closer`, `rated_door_latching` and `rated_door_leaf_closing` (each version 1). A set with neither a closer nor latching gives two findings. The key and tool case leaves `egress_lock_operation` (now version 2, several operations only) for the new `egress_lock_key` (version 1). Every finding about a hardware set names the set's record; rating and exit findings name the saved table's record. So moving a door to another set or table, or a change of claim, gives a new id. `RETIRED_RULE_IDS` lists the old id. | Pro's closing case (no closer, then active leaf only) and lock case (several operations, then a key) each give a new id. Pro's exit case, a changed shortfall, gives a new id when the door is checked against another table, and so does moving a door to another set. **Pinned residual:** a deeper shortfall against the same table and door keeps its id. Closing it needs an evidence fingerprint in the host; that is an engine ask, not built here. |
| F2: a failed stage read meant "every table applies" | **Read failure is its own state.** If the current stage can't be read and a candidate table names stages, the rating and exit checks give `not_checked`, "the model's current stage can't be read, and a saved … table names its stages". Tables that name no stages still apply. | T2, with the reader made to throw; a control with unstaged tables; a control read as normal. |
| F3: rows were compared with the first row | **Order-independent.** Every matching row's minimum must be a finite number of 0 or more. Rows agree when max − min is within 1e-6 h, and the requirement is the max. The table schema now refuses a door minimum that isn't such a number at save. | Pro's T3 rows (0.5, 0.50000075 and 0.5000015 h) disagree in all three orders. Two rows 0.0000008 h apart give one verdict in both orders, against the larger. Pro's witness, +0.0000001 and −0.0000001 h, stops the check in both orders. A text minimum is refused at save. |
| F4: a non-text operation read as single; an unknown one dropped coverage silently | **Absent, known and unreadable.** No operation, or a blank one, is a single leaf as before. A non-text operation is unreadable. New rule `door_operation_not_checked` (info, version 1) says so on a door with a readable set, as it does for a text operation that doesn't say how many leaves the door has. The exit swing check says "isn't text" for an unreadable operation. | An object, a number and an unknown string; a known pair and a known single as controls; the gate's USERDEFINED door D-F19. |
| F6: width had no unreadable path | **New reason.** An exit door whose width isn't a finite length above 0 gives `exit_not_checked`, "its width … isn't a length above 0", and the width check doesn't run. The kernel's reader types width as a number (`bim-kernel/src/elements/read.ts:67`, read), so this covers a stored value that isn't one. | Infinity, NaN, text, negative, zero, null and absent widths; 800 and 1000 mm still check. |
| F8: rows that don't match were never validated | **Whole-table checks at save.** The exit table refuses a width cell that isn't a length of 0 or more, and a swing cell that isn't 0 or 1, in every row. The rating table refuses a bad door minimum in every row. The kernel itself checks only row length and duplicate columns (`bim-kernel/src/policy/lookup-tables.ts:31`, read). | A bad cell in a row no door matches is refused at save. |
| F5, F7 | **Documented** in the README: "A table no door can meet" and "Tolerances". | read |

**Batch 13 addition: an independent twin of the rules (`__tests__/twin-replays.test.ts`, ran).** A separate checker,
written from the README and the fixture data alone, matched the add-on on every gate door. It reported two add-on bugs,
both in table reads, and its driver stores records past the save check.
- A malformed row the door doesn't use (text, null, negative or boolean cell) left the table in use. This is P5 F8 again,
  and the whole-table schema checks above had already closed it on this tip: those 8 replays pass.
- A conflicting duplicate at an occupant count the door doesn't use left the exit table in use. This was still red here
  (3 of 13 replays failed, log `b13t-red.log`). The exit lookup now compares rows for each count across the whole table,
  and a table that disagrees with itself anywhere stops the check, naming the smallest such count. An exact duplicate
  still checks. Rating tables are unchanged: matching rows already agree within the tolerance (F3), and no conflict at an
  unused wall rating was reported.

Rule versions after this batch:
- new, each version 1: `rated_door_closer`, `rated_door_latching`, `rated_door_leaf_closing`, `egress_lock_key`,
  `door_operation_not_checked`;
- version 2: `rated_door_hold_open`, `hardware_handing_mismatch`, `hardware_operation_mismatch`,
  `egress_held_fail_safe`, `egress_lock_operation`, `rating_not_checked`, `door_rating_mismatch`,
  `exit_swing_direction`, `exit_clear_width` and `exit_not_checked`;
- version 3: `egress_blocked`;
- unchanged: `hardware_set_missing`, `door_rating_unreadable` and `egress_single_motion`.

The pack is 0.4.0 (rules added and retired), in the manifest, `package.json` and the lockfile entry.

The gate is 30 doors. New miswired doors:
- D-F16, latching;
- D-F17, a rated pair with a closer on the active leaf only;
- D-F18, several operations;
- D-F19, USERDEFINED.

Each new rule has a named mutation, and the N/A list was regenerated (80 cells). No cell that passed before became
N/A. The demo has 19 mistakes, each caught by exactly one check.

Reviewer tests touched (each with a merge note where its text changed):
- `astra-gate.test.ts`: D-C5 and D-C6 now map to the closer and latching rules.
- `astra-batches-7-9.test.ts`: leaf closing, and the set's record.
- `astra-followup-display.test.ts`: the set's record.
- `review-b7-9-*.test.ts`: the three closing rules.

### Batch 14: Dot's independent check of batch 13 (`__tests__/batch-13-independent.test.ts`, `__tests__/batch-14.test.ts`, ran)

Dot wrote 23 tests against `89e46dcd` from the README and the code, on a separate Linux machine (fork branch
`dot/openings-b13-verify`, `2dcb51fe`). Their test file is cherry-picked here unchanged as its own commit, with Dot's
authorship and sign-off. Their notes file was not brought over. All 23 passed here before any change: Dot wrote the
residual tests to pin what was still open, so they passed while the bug was there (log `b14-dot-baseline.log`).

In a second commit, the six residual tests now assert the fix, each with a note where its text changed. Against
batch 13's source, 6 of the 23 fail (log `b14-dot-red.log`); with this batch's source, all 23 pass (`b14-dot-green.log`).
One of the six, "F1 keeps a hardware finding visible after switching to a different set record", fails there only
because the rule it names was renamed.

| Finding | Dot's verdict | What changed | Now |
| --- | --- | --- | --- |
| F1 (high): an old acceptance hides a new defect | Partly fixed | **The pair check is two rules.** `hardware_operation_mismatch` is retired for `pair_hardware_missing` and `pair_hardware_on_single_leaf` (each version 1), so editing one set in place from "no pair hardware on a pair" to "pair hardware on a single leaf" gives a new id. | **Fixed** for the leaf case: "F1 an in-place hardware record edit no longer shares acceptance across opposite leaf defects". **Still open** for a changed number under the same claim, door and record: "F1 a stage switch with the same edited table record still shares acceptance" passes as Dot wrote it. That needs an evidence fingerprint in the host (`OPENINGS-S1/ENGINE-ASK-ACCEPTANCE-FINGERPRINT.md`). |
| F2: a damaged stage plan reads as the default stage | Partly fixed | **A stored plan that doesn't read can't be read.** The table pick checks the stage plan record with the kernel's own reader (`readStagePlan`) first. A plan of the wrong kind, with no stage list, with a non-text or blank current stage, or that isn't an object, gives "the current stage can't be read" when a table names stages. With no staged table it can't matter, and the check runs. | **Fixed**: "F2 a malformed stored stage plan stops both scoped checks as an unreadable stage"; four damage cases and two controls in `batch-14.test.ts`. |
| F4: a made-up `DOUBLE_DOOR_` name gets a pair verdict | Partly fixed | **Pairs by name.** The seven IFC 4.3 `DOUBLE_DOOR_*` operations (bim-ifc `schema-ifc4x3.ts:311`, read) are pairs. Any other name gets `door_operation_not_checked` (now version 2). `rated_door_leaf_closing` moves to version 2 too, because it uses the same test. | **Fixed**: "F4 an unrecognized operation with a pair prefix reports skipped leaf checks"; each of the seven names, and lower case, in `batch-14.test.ts`. |
| F8: table checks wait for a door | Partly fixed | **Required columns at save; rating rows agree everywhere.** Both schemas refuse a table missing a required column. A table stored past that is still diagnosed when read. Rating rows for any one wall rating must agree within the tolerance anywhere in the table. If they don't, the rating check stops for every door and names the smallest such wall rating, in hours. Conflicts aren't refused at save: a door's own rows weren't either (F3), and the exit table's conflict check is also a read check. | **Fixed**: "F8 a conflicting unused rating group stops the check before any wall matches it" and "F8 required columns are refused at save and diagnosed in stored tables". Plus a minutes column, rows within tolerance, and the smallest wall named, in `batch-14.test.ts`. |
| F3, F5, F6, F7, twin replay | Fixed | none | Dot's tests pass unchanged. |

Two reviewer tests that saved a table missing a column now check the refusal and the stored read instead
(`rating-rule.test.ts`, `exit-rules.test.ts`). Tests naming the old pair rule now name the half they exercise.

Rule versions after this batch:
- new, each version 1: `pair_hardware_missing`, `pair_hardware_on_single_leaf`;
- retired: `hardware_operation_mismatch` (in `RETIRED_RULE_IDS` beside `rated_door_closing_latching`);
- version 2: `rated_door_leaf_closing`, `door_operation_not_checked`;
- version 3: `rating_not_checked`, `door_rating_mismatch`, `exit_swing_direction`, `exit_clear_width`,
  `exit_not_checked` (a damaged stage plan now stops them; the rating pair also stop on a conflict anywhere);
- the rest as after batch 13.

The pack is 0.5.0: rules were added and retired, and saved tables are refused differently. The version is the same in
the manifest, `package.json` and the lockfile entry. The gate is 31 doors. The new miswired door D-F20 is a single leaf
with pair hardware, and D-F6 now expects `pair_hardware_missing`. Each new rule has a named mutation. The N/A list is
unchanged at 80 cells, so every clean door takes each pair rule with one change. The demo has 20 mistakes, each caught
by exactly one check.

### Batch 15: the opening library and the part-number reader (`__tests__/batch-15-library.test.ts`, ran)

**Source (read).** The owner's Batch 41 hardware workbook, read only: its workbench model, its rules, its engine and
its engine contract. Nothing else was read and nothing was written there. The library's data file
(`src/library/data.ts`) was generated from the model by a script kept outside the repo. The rules and engine were
re-authored in this package's own structure and words. No code was copied.

**Scope (the owner's ruling, mid-batch).** Include by default. Project-specific door, frame, hardware and security
records come in with their part numbers. The one redaction class is end-of-line security devices, which get a generic
plate. Still out: costs, and the custody material (held files, coverage gaps). A first build left the project records
out (committed locally as `a9e090e5`, never pushed). This build replaces it.

**Licence (closed, 3 Dec 2026).** The owner's decision: "Apache-2.0, I own it". He owns the Batch 41 hardware workbook
content and licenses it Apache-2.0 under the DCO, the same terms as this package.

**Kept, by table (ran): every record.**

| Table | Records |
| --- | --- |
| Door types | 26 |
| Frame types | 19 |
| Hardware sets | 22 |
| Security types | 21 |
| Weathering sets | 16 |
| Finish sets | 14 |
| Security options | 6 |
| Performance sets | 6 |
| Application sets | 10 |
| Dimension variants | 12 |
| Frame installation options | 3 |
| Hardware families | 3 |
| Products | 23 |
| Components (one family each) | 173 |
| Component lines per record | 238 (all reconciled, none in conflict) |
| Model register | 15 |
| Office function matrix | 5 |

Each record keeps every filled column: the columns the checks read as named fields, and the rest in `details`,
keyed by the workbook's column name, with literal values.

**Left out, by reason (ran):**
- provenance columns (`Source`, `Source / Traceability`) on every record: they point at the workbook's source files,
  which are custody material;
- costs: none of the ported tables holds one;
- end-of-line device detail: plated, below. No record was dropped.

**End-of-line device plates (ran).** 33 values in 15 records became "security device — out of scope", or carry it.
- **Security types (9 records):** the reader, second-credential and contact answers that named a device tag or where
  it sits (9). The contact locations (9 of the 21; the other 12 are blank or a generic "exact approved
  contact/template" or "TBD per opening"). One contact edge offset. Two device-box locations, two box/swing notes
  that placed devices, two hole/prep notes with a contact offset, and one set of device mounting dimensions in a
  field-verification note.
- **One hardware set's description:** its contact device model.
- **One security option:** an added device's tag, side and spacing.
- **Four components:** the contact, reader, second credential and added device. They became `DEVICE-PLATE-CONTACT`,
  `-READER`, `-SECOND-CREDENTIAL` and `-ADDED-DEVICE`, with no manufacturer, model or finish, and the same lines and
  quantities.
- Device names in security text became their role (contact, reader, second credential, REX). Three codes that
  named a device became `OPT-SECOND-CREDENTIAL`, `OPT-SURVEILLANCE-WIRE` and `OPT-ADDED-DEVICE`, and the surveillance cable
  component became `SURVEILLANCE-WIRE-TBD`. The requirement is `openings.needs_security_devices`.
- **Kept literal, as the hardware interface:** electrified lock, lock model, wire transfer, transfer and lock cables,
  conduit, wiring, service loops, boxes, factory raceway and power. REX wiring stays too, because REX is a role. The
  security type codes stay as the owner's codes; some abbreviate a device kind.

**Other rewording (ran).** A private clean-room word appears in seven prose notes in its ordinary sense. Each phrase
was reworded, as was one hardware set's other-hardware note. In four application-set option lists, the
workbook's name for credential systems reads "security devices". None of these is a manufacturer or model string.

**Guards (ran):**
- End-of-line guard: a term list built outside the repo from every source value the generator plated, plus the
  device model strings, tags and offset phrases inside them (39 terms). Every changed file: **0 hits**.
- `scan-public.py` on the 16 package files: **CLEAN**. The 4 device words left in `package-lock.json` sit on lines
  this batch didn't touch.
- The clean-room term list (`clean-room.test.ts` with the list set, and `clean-room-scan.py` on the branch): 0 hits.
  Vendor names and model strings were probed against the list: none is on it. The owner's studio name is, so files
  call the source only "the owner's Batch 41 hardware workbook".

**What was ported (ran):**
- the schema chain: an opening's door type, frame type, library hardware set, security type, weathering set and
  finish set, each owning component lines with a quantity per opening, counted as base, conditional, option,
  blocked, excluded or unresolved; performance, application, dimension, frame-install, family and product tables;
- requirements as yes, no or unknown, blank unknown (`readTri`);
- the workbook's levels mapped onto lint: hold is an error, unknown is info (a "not checked"), review is a warning
  that a person can accept. One rule per gate, 37 in all, each version 1. No parallel system: acceptances work as for
  every rule;
- the evidence-parent idea: a record whose own status holds it (blocked, suspended, non-assignable, non-procurement)
  is `openings.lib_not_assignable`, so the rated door and frame evidence parents, the stainless acoustic types, the
  ballistic placeholders and the suspended project security types can't be assigned as approved;
- two register gates ported from fixed codes to the register itself: a model the register marks as a conflict
  (B41-020, TA4A3386) and a model it marks as not orderable (B41-021, the neutral 98/9975 basis);
- the five gates the project records bring into play: L9485 as an F15 basis (B41-019), a legacy 4041 closer (022),
  the unresolved EP10C transfer (024), the SEC-G-SCRAMBLE / ABLOY 8810100000 STOP (025), and a set that differs from
  the security type's default (029);
- hardware sets by ANSI/BHMA function (`setsByFunction`, 10 functions);
- the part-number reader (`readPart`), from the office hardware standard, the office function matrix, the sets'
  lock-function and finish columns, the model register, the product-coverage notes and the components. It reads all
  141 distinct manufacturer and model strings in the library: 82 part numbers, 59 bases or descriptions. Four
  segments go unread anywhere: 06, CON, LDW and NRP. The workbook never spells them out (CON appears only as a
  harness in the register, not as a lock suffix). The test pins all four. Where two sheets disagree, both are said:
  the coverage notes leave the P suffix open, and the F07 storeroom set reads it as a conventional cylinder.

**The three made-up openings (ran):**
- A 60-minute stair door with panic hardware: **HOLD**. The 60-minute door and frame are evidence parents
  (`not_assignable`). The set's exit device is the neutral 98/9975 basis (`model_not_orderable`). Its hinge is TA4A3386
  (`model_conflict`). Its set has no component lines (`set_unmapped`). Plus unknown: no closer model declared. Plus
  review: the listed assembly, smoke, egress and compatibility.
- An STC 46 office door with an electrified mortise: **HOLD**. The set has no component lines, and its hinge is
  TA4A3386. Electrification isn't unknown: the security type names an electrified lock. Plus review: electrified,
  product, conditional and compatibility. Its security lines are the contact and reader plates.
- An unknown-rating door: **HOLD**. Its door type isn't in the library, so no rating can be shown. A non-rated door
  type that needs a rating holds too (`fire_door_not_rated`), as does a rated evidence parent whose labels are TBD.
  A blank *needed* rating alone is unknown (`fire_rating_missing`), as the workbook has it, not a hold.

**Not ported, and why:**
- jurisdiction and code edition (B41-009, 010, 041) and the opening quantity (012): the model doesn't carry them;
- the source-coverage gates (017, 018): custody material;
- the submittal rules (SUB-001 to 014): there is no submittal in the model.
Every other gate in the rules is ported (36 gates as 37 rules). Two ported gates can't fire on the library, even with
every record in: `lib_component_overlap` (no two of an opening's records share a component) and `lib_quantity_unknown`
(every line has a quantity). A test pins both facts.

**Rules and version.** 37 new rules (`ALL_LIBRARY_RULE_IDS`), each version 1. They run only on a door that fills a
field of the new parameter set "Opening library (Openings)", so no existing rule decides differently and no
`version` moves. They are listed apart from `ALL_RULE_IDS`: the gate and the demo still exercise the door rules
exactly as in batch 14, and the library rules have their own coverage (every reachable gate fires through lint on a
made-up door). The pack is 0.6.0 (a minor bump: rules and fields added), in the manifest, `package.json` and the
lockfile entry.

**Host gap (red, `it.failing`).** Library records aren't model elements, so a library finding names only the door, and
its id is the rule plus the door. Moving a door to another library set keeps the id, so an acceptance made for one set
still covers the next. This is the same fingerprint ask as batch 14's F1 residual.

**Final run (ran, logs `b15i-*`):** jest 44 suites, 719 pass, 1 skipped (`--runInBand`, clean-room list set); tsc 0; eslint 0.
Guards on the final files: end-of-line guard 0 hits, `scan-public.py` CLEAN on the package files, clean-room scan CLEAN.

### Batch 16: weathering sets read under the wrong headers (`__tests__/batch-16-weathering.test.ts`, ran)

**The finding (Codex P2 on #437).** In `WT-HM-EXT-NORMAL` and the other extended weathering parents, threshold and
bottom both held "Compatible meeting seal if pair", `details.Pan` held the bottom text and `details["Opening Force"]`
the drainage text.

**Cause (read).** Not the generator's header mapping: the generator reads each cell under its own header, and an
independent check of every field against its cell found no mismatch. The workbook's own cells are late. In sheet 07,
rows 66 to 79 (14 sets: `WT-INT-SMOKE`, `WT-INT-ACOUSTIC`, `WT-INT-LIGHT`, the three hollow-metal and three aluminum
exterior parents, `WT-WASHDOWN`, `WT-COLD-ROOM`, `WT-FREEZER`, `WT-FLOOD`, `WT-PEST`), every cell from Meeting-Stile
Seals (column R) on sits one column late: R repeats Head / Jamb Seals. In 11 of the 14, a further value with no header
("Accessible profile and operating force review" or the like) sits after Opening Force, so from Replaceability on the
cells are two late. The last one or two values then fall past the last header (AH), and the workbench model has no cell
there. The rows' older columns (Threshold to Field Verification) are exact copies of cells from the late block,
alone or joined: the workbook's own threshold and bottom came from the cell under Bottom Type, which held the
meeting-seal text. The workbook's rules engine reads the same cells, so it inherits the shift.

**Fix (ran).** The generator finds the late rows mechanically: Meeting-Stile equals Head / Jamb, and Lifecycle State
holds no lifecycle word. The tail's lateness (one or two) is where the lifecycle word sits. Each value goes back under
its header. The unheaded value is kept in `details` as the "Unheaded workbook column (after Opening Force)". The
copied older columns are left out (nothing is lost: each copy is still in the block). Threshold and bottom take the
realigned Bottom Type, as the workbook's own copies did. The values lost past AH stay blank: procurement for all 14,
assignment for the 11 two-late rows. The owner's sheet may hold them; the workbench model doesn't.

**New rule.** `openings.lib_weathering_state_unrecorded` (info, B41-023), version 1: a selected weathering set with a
lost state isn't checked for assignability. Before the fix those sets carried text in their state fields that no gate
read as a hold, so no existing rule decides differently. 38 library rules now. Pack 0.7.0.

**Checks.**
- Against the workbook (ran, outside the repo: the workbench model isn't in the repo). Every field of the 14 late rows
  equals the cell under its corrected column, found by sheet cell letters, not by the generator: 473 of 473. Every
  other field of every record table: 2,440 checked, 2,378 identical, 62 changed by a stated rule (plate, recode,
  rewording), 0 unexplained.
- In the repo (ran): every weathering record's states are workbook state words, or blank where lost; no Meeting-Stile
  value repeats Head / Jamb; threshold and bottom name no meeting seal; Pan names no bottom and Opening Force no drain;
  the lost states are exactly the 14 and the 11; `WT-HM-EXT-NORMAL` matches the workbook's cells field by field;
  `WT-INT-SMOKE` and `WT-FREEZER` are pinned; the two untouched sets are unchanged. Across every record of all 12
  record tables, no state word sits outside a state or status column.

**Sweep of the other tables (read, then ran).** Door types, frame types, hardware sets, security types, finish sets,
security options, performance sets, application sets, dimension variants, frame installation options and hardware
families: each looked over for repeated neighbours and for values that don't fit their header, then checked by the
state-word test above. Only weathering sets are shifted. The repeats found elsewhere are the workbook's meaning: door
gauge and thickness both "By tested assembly"; frame face and soffit both "Manufacturer profile"; finish sets whose
door and frame finish agree; one security type whose assignment is TBD in two role columns. Components (1,384
fields: 1,375 identical, 9 plated or recoded) and products (69 of 69) were checked against their cells too. The
register and the function matrix are read by cell address, not by header.

Two door types (`DT-HM-INS`, `DT-O007-A5-HM`) and two frame types (`FT-HM-14`, `FT-HM-14-ELECTRIFIED`) have a blank
status in the workbook itself, not from a shift. They are read as not held, as before.

**Final run (ran, logs `b16a-*`):** jest 45 suites, 771 pass, 1 skipped (`--runInBand`, clean-room list set); tsc 0; eslint 0.
Guards on the changed files: end-of-line guard 0 hits, `scan-public.py` CLEAN, clean-room scan CLEAN.

### Batch 16: lengths through `@permitzip/bim-units` (`__tests__/batch-16-units.test.ts`, ran)

The review on #437 asked for the length and width maths to sit on `@permitzip/bim-units` before it leaves draft. The add-on's
own factor table (mm, cm, m, in, ft) is gone. A column's unit is looked up in bim-units' registry for the length kind
(`findUnit`), blank still meaning millimetres, and values are converted by its `convert`: the exit table's width
and deduction, the overflow check on save, and every finding's position in feet (seven sites that divided by 304.8).
bim-units is a peer dependency, as for the other packs; the workspace link already exists, so nothing was installed.

What changes: an exit table may now be in any length bim-units knows (yd, km, mi, US survey feet, and spellings
such as "inches" or "feet"); before, only the five units were accepted. A unit bim-units doesn't know as a length is
still refused when the table is saved. The clear-width subtraction (nominal width less the deduction) stays a
subtraction of two millimetre values: no unit is crossed, and routing it through bim-units' SI quantities would
round-trip millimetres through metres and could move a displayed value across a rounding step. Hours and minutes in
rating tables are a time, not a length, and keep the add-on's own table.

Tests: no length factor (25.4, 304.8, 0.3048, 0.0254) appears in the add-on's code, the generated library aside
(it is workbook text); unit spellings and refusals; conversions equal bim-units' `convert` exactly; exit tables in
yards and inches; a refused unit; a finding's position equal to bim-units' conversion. Every existing exit, deduction
and rounding test passes unchanged.

**Final run (ran, logs `b16b-*`):** jest 46 suites, 777 pass, 1 skipped; tsc 0; eslint 0. Guards as for batch 16 above.

### Batch 16: the opt-in host load, package side (`__tests__/batch-16-host-load.test.ts`, ran)

The review on #437 (Codex P1, and the repository's rule that every feature ships on the Showcase and through the
script API) found that nothing outside the package used `OPENINGS_PACK`. The package now has both pieces a host
needs, and stays private and opt-in:
- `openingsShowcaseCommands`: raw commands for the Showcase sheet (OP-101): example tables, one 1-hour wall, three
  made-up library doors with hardware sets, the door hardware schedule view and the sheet with its viewport.
- `openings` and `OPENINGS_SCRIPT_ENTRIES`: five read-only script entry points, each with a summary, a signature and
  a worked example, in the shape of the script reference's kit entries.

Tests (ran): the commands run in the add-on's pack set and add the sheet, the schedule view (the add-on's own
definition), the viewport and the three doors in one wall; each door raises the findings it is there to show (the
stair door's status hold and egress review and no clear-width error, the office door's electrified review, the
exterior door's lost-state finding and weathering review); a second copy with another prefix sits beside the first;
every entry point has exactly one entry; every worked example runs; `checkDoor` and `records` behave as documented.

Not done here (design, needs host changes): the Showcase seed (`bim-first-party/src/seed/showcase.ts`), the script
kit and reference (`bim-script`), the regenerated reference docs, and the live dev-server and MCP run. The host
package rule for this lane forbids editing `bim-first-party`, and the commit helper refuses files outside this
package, so these wait on the owner's approval.

**Final run (ran, logs `b16c-*`):** jest 47 suites, 789 pass, 1 skipped; tsc 0; eslint 0. Guards as for batch 16 above.

### Batch 17: mutation sweep over every rule (`__tests__/batch-17-mutants-*.test.ts`, ran)

Gate prep for the 17 Dec gate. One-line mutants of every library gate (all 38 in `GATES`), the library's facts,
line buckets and word readers, every door rule (22) and the helpers they decide with (`ratings.ts`,
`door-facts.ts`, `egress.ts`, `exit.ts`, `table-pick.ts`, `library/words.ts`). The operators flip a comparison,
swap `&&` and `||`, drop a `!`, swap yes and no, change a blank default, drop a guard, or make a gate or rule
return nothing. Up to 10 mutants per region (25 for a shared one). Each mutant ran in a scratch copy of the
package against the whole suite; the copy is never committed (ran).

| Family | Mutants | Killed by the suite | Survived | Real, now killed | Equivalent | Unreachable |
|---|---|---|---|---|---|---|
| library | 201 | 172 | 29 | 16 | 8 | 5 |
| rating | 51 | 39 | 12 | 4 | 6 | 2 |
| closing | 33 | 31 | 2 | 1 | 1 | 0 |
| hardware | 65 | 59 | 6 | 6 | 0 | 0 |
| egress | 51 | 47 | 4 | 3 | 1 | 0 |
| exit | 124 | 106 | 18 | 12 | 3 | 3 |
| **all** | **525** | **454** | **71** | **42** | **19** | **10** |

A survivor is **real** when some input the pack accepts tells the mutant from the original; each one now has a
test that fails on its mutant and passes on the original (ran: all 71 survivors re-run against the batch 17 tests
alone). **Equivalent** means no input can tell them apart. **Unreachable** means only data or a stored state the
pack never holds could: the library's own tables, or a record the schema refuses on read.

What the sweep found, by kill test:
- **A window is not a door** (hardware file). Every rule runs on every opening, and no test had a window. Dropping
  any rule's door guard crashed lint or reported the window as a door; that's 16 survivors across all six
  families, killed by one model with a window beside a door.
- **Public readers at their edges**: `occupantLoad` (blank text, 0, a negative number, infinity, a number written
  as text), `egressDirection` (blank text, null, a number), `isLocked` with no lock, `hasToken` with the token run
  into a letter on one side, `isUnresolved` on a named model, `bucketOf` on one made-up row per bucket, and
  `doorOperation` quoting an object as JSON.
- **Library gates**: `set_unknown`'s two messages could swap; `compatibility_review` with each of its three codes
  left out; `conditional_review`'s exact count; `electrified_review` on either requirement alone; a set's
  actuator by lock function or by lock model alone; a blocked line under a set that isn't held
  (`HW-BR-LISTED-TBD`).
- **A rating table row that asks 0 h**: an unrated door in that wall isn't below it.
- **A stored table that doesn't read**: a name that isn't text falls back to the id (the mutant threw), a
  wrong-type field is named by its path, and an unknown key at the top gets no path.

Equivalent and unreachable survivors, each with its reason:

| Where | Mutant | Class | Why |
|---|---|---|---|
| `rules/closing.ts:31` | drop guard | equivalent | with no rating kind loaded, ratingState is "missing" for the door and the wall, so it returns null anyway |
| `egress.ts:34` | drop guard | equivalent | precedence drops only `lock === "none"`; isLocked repeats that guard, so a set with no lock still blocks no state |
| `exit.ts:177` | flip >= | unreachable | a bad deduction unit is refused at save, and the pick re-parses every stored table with that schema first (defence in depth) |
| `exit.ts:246` | ?? default | equivalent | doorOperation always sets raw when it says unreadable |
| `rules/exit.ts:104` | flip >= | equivalent | the 1e-6 tolerance means > and >= differ only when clear + 1e-6 equals the minimum exactly in floating point |
| `table-pick.ts:65` | drop guard | unreachable | a failed schema parse always carries at least one issue |
| `table-pick.ts:80` | && to \|\| | equivalent | any stored value that isn't an object fails the kind check on the next line, so it reads unreadable either way |
| `table-pick.ts:81` | drop guard | unreachable | precedence drops only `plan === null`; a stored element is always an object |
| `library/opening.ts:176` | ?? default | equivalent | a missing record's code is undefined, and the next line drops entries with no code before the status is read |
| `library/opening.ts:177` | ?? default | equivalent | as above |
| `library/opening.ts:178` | ?? default | equivalent | as above |
| `library/opening.ts:249` | disable rule | unreachable | every library mapping has a quantity; batch 15 pins that the gate never fires on the library |
| `library/opening.ts:250` | drop ! | unreachable | as above |
| `library/opening.ts:258` | disable rule | unreachable | no library component is supplied by two records; batch 15 pins that the gate never fires on the library |
| `library/opening.ts:295` | ?? default | equivalent | "x" never holds the token 4041 |
| `library/opening.ts:319` | ?? default | equivalent | "x" isn't the token EP10C |
| `library/opening.ts:325` | \|\| to && | unreachable | 8810100000 appears only in SEC-G-SCRAMBLE's own records (its wire transfer and its one mapped component), so the code and the token always come together |
| `library/opening.ts:325` | ?? default | equivalent | "x" isn't the token 8810100000 |
| `library/opening.ts:350` | ?? default | equivalent | "x" isn't a set code, just as "" isn't |
| `library/opening.ts:376` | flip > | unreachable | no library set declares closer quantity 0 with a named model (HW-F07's 0 has a blank model, unresolved either way), and an opening can't bring its own set |
| `library/words.ts:48` | drop guard | equivalent | with at = -1 the loop's own `i >= 0` test ends it and returns false |
| `ratings.ts:47` | \|\| to && | equivalent | &&: an unrated-like value never reads alone as the implausible hours; drop guard: precedence drops only `v === undefined`, which isUnratedLike already skips |
| `ratings.ts:47` | drop guard | equivalent | &&: an unrated-like value never reads alone as the implausible hours; drop guard: precedence drops only `v === undefined`, which isUnratedLike already skips |
| `ratings.ts:50` | flip <= | equivalent | the 1e-9 tolerance means <= and < differ only at exact floating-point equality |
| `ratings.ts:50` | && to \|\| | equivalent | the kind reads its keys in parameter order and stops at the first that reads, so the first key that reads alone is the one that set the hours |
| `ratings.ts:61` | flip > | unreachable | the loaded fire_resistance kind always has levels; only a kind with none would differ |
| `ratings.ts:61` | flip > | equivalent | the 1e-9 tolerance means > and >= differ only at exact floating-point equality |
| `ratings.ts:63` | ?? default | unreachable | the loaded kind always has parameter keys |
| `rules/rating.ts:97` | flip < | equivalent | the 1e-6 tolerance means < and <= differ only when the rating + 1e-6 equals the minimum exactly |

Limits (design): the sweep is a sample, not every line. Each region got at most 10 mutants (25 for a shared one),
chosen one per operator first, so a region with no survivor isn't proven complete. Closing has no kill test of its
own: its one real survivor is a dropped door guard, which the window test kills. The sweep script and its scratch
copy stay out of the repository.

**Final run (ran, logs `b17-*`):** jest 52 suites, 856 pass, 1 skipped; tsc 0; eslint 0. The EOL guard has 0 hits,
the public scan is CLEAN and the clean-room scan is CLEAN.

### Batch 18: fixes from the second hostile review of #437 (`__tests__/batch-18-*.test.ts`, ran)

Each finding was first reproduced by a new synthetic test on the batch 17 code (red), then fixed (green). Made-up
values only.

- **A second Showcase turned table checks off (Medium).** The Showcase's example rating and exit tables took ids from
  the copy's prefix, so a second copy added a second pair of project tables, and both lookups then found two
  applicable tables and stopped. Now the tables have one fixed id per model (`OPENINGS_SHOWCASE_TABLE_IDS`), and
  `openingsShowcaseCommands` reads the model it goes into (`elements`) and adds a table only when the model has no
  table of that type, at any scope or stage. Without `elements` it refuses rather than guess; `tables: "never"` adds
  none. A project with its own tables keeps them: the Showcase adds none, and the project's tables decide. A firm
  table isn't overridden by an example project table. Tests: two copies in one model (both lookups `ok`, no
  not-checked finding, each copy's doors get a lone copy's findings), a project with its own tables, a firm table.
- **Script reads exposed shared data (Medium).** `records` returned the library's own rows; `check` and `checkDoor`
  returned component rows shared with the library; `showcaseCommands` returned the shared schedule definition and
  citation. A script that edited them changed every later call. Now each of the five entry points returns a copy
  (`structuredClone` at the script boundary), and the Showcase builds a fresh definition and citation per call.
  Cloning was chosen over deep-freezing: the shared rows are handed to the rules and the kernel, which may normalize
  what they receive, and a freeze would turn a script's edit into a thrown error in strict mode rather than a private
  change. The cost is a few dozen small objects per call. Test: every string, number, object and array a call returns
  is written over, and the next call (and `DOOR_SCHEDULE`, and the model) is unchanged, for all five.
- **`records` and `check` read codes differently (Low).** `records` trimmed and uppercased; `check` also collapsed
  internal spaces. `records` now uses the library's own normalizer (`libraryCode`). Test: a made-up code with an
  internal space, written three ways, is found by both, and a code both should miss is missed by both.
- **The clear-width sentence could contradict its numbers (Low).** The rule compares raw millimetres within 1e-6 mm;
  the sentence rounds to 1 mm or 1/16". A deduction equal to a 900.2 mm width read "the 901 mm deduction equals the
  900 mm width"; a deduction a hair over an on-step width read "the 900 mm deduction exceeds the 900 mm width"; and a
  clear width 1.8e-6 mm short read "888 mm clear ... short of the 888 mm". The sentence now changes what it shows,
  not what it claims: an equal deduction off the display step shows one fine number ("the deduction equals the
  900.2 mm width"); a deduction over the width by less than the rounding says "the deduction just exceeds the 900 mm
  width"; a shortfall smaller than the rounding drops the clear width and says "clear width just short of the 888 mm
  that 60 occupants need, by less than 0.1 mm" (0.001" in imperial). Ordinary messages are unchanged. Tests: metric and
  imperial for each case, plus ordinary controls.
- **Worked examples had smoke tests only (Low).** Each of the five snippets is now asserted against its full returned
  value on the Showcase model. The batch 16 length check is retired; the new test shows that it let `null`,
  `undefined` and a broken part reading through.
- **Weathering realignment could shift an aligned row (Medium).** The batch 16 realignment shifted any row whose
  Meeting-Stile repeated Head / Jamb with a blank lifecycle. The generator (outside the repository, in the lane's
  own tools; it reads the owner's Batch 41 hardware workbook export, which isn't in the repository either) now fails
  closed: a candidate row is shifted only when exactly one offset puts a lifecycle word under Lifecycle State and every
  older-column value is a copy of a late cell. Any other candidate is reported as ambiguous, left alone, and the
  generator refuses to write the library. Synthetic fixtures (outside the repository with the generator): a correctly
  aligned row with equal seals and a blank lifecycle is ambiguous, not shifted; so are a lifecycle word one column late
  with no corroborating copies, lifecycle words at both offsets, and an older value that isn't a late copy. The batch 16
  code shifted all four. All 14 real late rows are corroborated, and the regenerated `src/library/data.ts` is
  byte-identical to the committed one, so no weathering value changes (lost values stay blank).

**Not changed here.** Whether a suspended weathering lifecycle should hold the selection was a hardware policy
question; batch 19 answers it. A host still has no route to load the package (Known gaps). The absolute lint budget miss in the
review ran on a shared cloud worker; CI runs relative mode (see Lint cost per edit).

### Batch 19: a suspended weathering set holds (`__tests__/batch-19-suspended.test.ts`, ran)

**Policy (the owner's call, 4 Dec).** A weathering set whose lifecycle is SUSPENDED holds the selection by itself, like
a BLOCKED assignment, whatever its assignment and procurement say. LEGACY and PROJECT SPECIFIC don't hold. Before, the
hold path read only a weathering set's assignment and procurement, so a suspended set with permissive states came back
REVIEW.

**Change.** `not_assignable` (B41-023) also reads the weathering lifecycle, matched as the word SUSPENDED in any case
and spacing. Its rule version goes to 2, since a host keys an accepted finding by id and rule version and the rule
now has a new reason to fire. No other gate changes.

**Checks (ran).** Three made-up weathering sets, assignable and ready, added for the test file only: the SUSPENDED one
is held (`not_assignable`, status HOLD, and the lint error on a door that selects it); the LEGACY and PROJECT
SPECIFIC ones aren't. The test failed on the batch 18 code (3 of 5: no hold, no lint finding, version 1) and passes
now. No weathering set in the library is suspended, so no current result changes.

### Batch 20: add-on reads and `addOnPack` (`__tests__/batch-20-reads.test.ts`, ran)

For #447's opt-in list, whose script runner loads a listed package through its `addOnPack` export. The five script
entry points are contributed as add-on reads (`PACK_READ_POINT`), each a thin wrapper over `openings`, with inputs
checked by zod and refusals in words. No host file changes.

**Checks (ran).** Each read runs as `ctx.read` runs it: found in the model's pack set and given the model.
- `addOnPack` is `OPENINGS_PACK`, and the pack contributes exactly the five reads; a pack set without the add-on has
  none of them.
- Each read returns what its entry point returns (the Showcase model, made-up doors), and each has a refusal case: a
  misspelt or wrongly typed field, a missing or blank id, a part string or code that isn't text, a bad `tables` or
  `origin`.
- `check_door`: `check` null with `why` for a wall and for a door with no library field. An id the model lacks is
  refused with both causes, the script's reads (`reads.kinds`, `reads.ids`) or no such element, never just "doesn't
  exist" (the slice trap). `showcase_commands` does the same for a level.
- `showcase_commands` keeps batch 18's rule: on the Showcase model it adds no table; on a model with records but no
  tables it adds both once; when it can see no catalog record at all, it refuses, naming `reads.kinds` and
  `tables: "add"`; "add" and "never" don't read records.
- A read's result is the caller's own copy.

The test failed before the reads existed (17 of 18; the control, a pack set without the add-on, passed) and passes
now. A sealed-runner run through the #447 branch is that branch's proof, not this package's.

### Batch 21: merge of upstream main (ran)

Upstream main `92e7dfcf` merged into the branch (merge `0a6eaeec`; 64 upstream commits since the merge base
`43d4e911`). No conflicts; `package-lock.json` merged on its own, and outside this package the merged tree equals main
except this package's own lockfile entries.
- Four `it.failing` tests began to pass, because main carries the upstream fixes they were waiting for: #461 (the
  editor grid saves an editable add-on field) and #460 (lint re-runs catalog readers on both sides of an edit). They
  are plain tests now. The `it.skip` in `astra-door-schedules.test.ts` stays: it records an objection to its own
  expectation, not an upstream gap. The `it.failing` for acceptances across library sets stays red, as before.
- Openings behaviour from main's other opening work (read): #364 lets IFC import read a door's operation from the
  standard IFC enum (`readAttribute`) with the same field key and choices, so an imported door may now arrive with an
  operation where it used to be blank; the rules read it as any stored operation. #443 (import receipts) and #470 (a
  bim-ifc test) don't reach this package.
- After the merge: 59 suites, 909 passed, 1 skipped; typecheck and eslint clean.

### Lint cost per edit (`__tests__/lint-budget.test.ts`, ran)

This is the per-edit API (`lintEdit`) on one warm engine: 3 untimed warm-ups, then 21 timed real edits. The edits
cycle through:

- a door's rating;
- its hardware set's closing device (a saved record replaced);
- its host wall's rating.

The pack set holds all twenty rules, the exit and egress rules included. Every block's status is "ok", and 14 of the 21
timed edits raise or resolve an openings finding.

| Model | With openings (min / median / p95 / max) | Without openings, median | Pack's own median cost |
| --- | --- | --- | --- |
| Gate facility (30 doors) | 0.32 / 1.78 / 5.24 / 5.49 ms | 0.04 ms | 1.74 ms |
| XS full model (2,121 elements, 16 doors) | 0.26 / 1.53 / 1.76 / 2.25 ms | 0.06 ms | 1.48 ms |

Budgets:

- `LINT_BUDGET_MS = 50` is the per-edit hard stop (bim-lint/src/block.ts:17).
- `lint.advance.50` is the repo's per-edit target: p50 5 ms, p95 10 ms (docs/perf/mutinybim-budgets.json).

Both runs are under both budgets with room to spare. The test asserts them:
- on a developer machine, the median and p95 must meet the repo target, and no edit may reach the hard stop;
- with `MUTINYBIM_PERF_BUDGETS=relative` (as CI sets it), the pack's own p95 cost over the same edits without it must
  stay under the hard stop.
The log names the machine (platform, CPU and Node). Run to run, the medians move by about 0.2 ms. Batch 11: the
numbers above are from the file run alone (batch 13). In a full suite on parallel jest workers, the gate median rose to
about 5 ms and the p95 to about 18 ms, so the full suite runs `--runInBand`, as the command above does. A run straight after the full suite, with other work on the Mac (load
average near 4), gave a 1.71 ms median and a 4.72 ms p95 on the gate facility, still under both budgets.

**Batch 14 (ran).** The file ran alone in the default mode, with the budgets asserted, and passed. The load average was
4.4, with a browser's GPU process at 100 %. Gate facility (31 doors): 0.56 / 3.06 / 9.76 / 9.88 ms, against 0.06 ms
without openings. XS full model: 0.42 / 2.68 / 3.44 / 3.49 ms, against 0.08 ms.

To tell the change from the load, batch 13's source and this batch's ran back to back, twice each, on the same tests.
- Gate medians: 4.57 and 2.70 ms on batch 13's source; 2.49 and 2.72 ms on this batch's.
- Gate p95: 11.80 and 7.89 ms on batch 13's; 7.54 and 8.02 ms on this batch's.

Batch 13's own source missed the p95 target once in that run. So batch 14 adds no measurable cost, and on this laptop
the default-mode gate depends on what else is running.

Dot's Linux run (read, from their notes) missed the median target: 7.24 ms against 5 ms, and 6.24 and 5.06 ms in a
second run. In relative mode, everything passed there. This laptop's unloaded gate median is 1.8 to 3 ms. A 7 ms median
is a slower or shared machine, not a pack regression; the A/B above shows the batch 13 code costs the same.

**Batch 15 (ran).** One full-suite run under load had one failure: an egress-rule test saw a "deferred" result, which
is lint's time budget running out, not a wrong finding. The same file passed 3 times out of 3 straight after, and the
final run's result is in the batch 15 section. The library rules (37 in batch 15, 38 from batch 16) return at once on a door that doesn't use the
library, and the library check runs once per door state, shared by all 37.

**The target isn't too tight.** It is the repo's own per-edit target (`lint.advance.50`), meant for a quiet developer
machine. A shared or cloud machine should run the suite with `MUTINYBIM_PERF_BUDGETS=relative`, as the repo's CI does.

**Design, not done:** if default-mode runs on loaded laptops keep failing on p95, the test could assert the target only
when asked to, and otherwise report it. Loosening the repo target would be the wrong fix.

### Clean room (`__tests__/clean-room.test.ts`, ran)

- The public checks pass:
  - the package is named `bim-pack-openings`, private, with exactly the kernel, pack and zod peers;
  - src imports only the runtime entry, the kernel, rated routes, the kernel's lifecycle entry (for the current
    stage only), zod and its own files;
  - nothing names the upstream owner outside package names;
  - there are no home paths, no e-mail addresses, no millimetre strings in src and no lint disables;
  - only the two bare test files carry the bare-kernel marker.
- The private term list lives outside the repo, and the test reads it from the path in `OPENINGS_CLEAN_ROOM_TERMS`:
  - with the list set, there are 0 hits;
  - with a decoy list holding one generic phrase, the check fails and reports file:line plus the term's line number, never the term;
  - with the env unset, it is skipped with a warning; with it set to a path that doesn't exist, the run fails.
  - The matcher catches a term however it is written: separators (slashes too), run together ("DF8" for "D-F8"), or
    inside a longer token. A one-token term written with other characters, such as a path fragment, matches only
    literally.

## Bugs found and fixed after slice 1 (ran)

The review's fixes are listed under "The review" above. These three are the builder's own:

- **Wall name in rating messages** (commit `d7cbd2ea`), found by the demo. Lint names a wall "wall <type>", so the
  message read "that wall wall …" and didn't tell walls apart. Messages now name the wall by its id. The exact
  messages are pinned in `__tests__/rating-rule.test.ts`.
- **Double-acting door with no egress direction** (in the OP-7 commit, before it landed), found by the matrix. Such a door
  raised "not checked", even though it swings both ways and needs no direction. Swing kind is now read before the
  egress direction. A red test came first.
- **Stale door count in the timing test's name** (in the OP-7 commit). It said 14 doors after the gate grew to 18.
  The name now takes the count from the fixture.

## What was read

- **read**: the add-on contract, catalog record rows, rating kinds, form schedules, schedule templates, lint rules
  and per-edit lint at `43d4e911`. The file:line references are in the build notes kept beside this work.
- **read**: the Architecture add-on's door operation, handing and swing fields, which the exit rules read through
  the door's `swing_side` field.

## Design choices

- **design** (review fixes):
  - A saved table applies at the current stage when it names no stages or names that stage (the kernel's
    `lookupTable` rule). The project's tables beat the firm's.
  - A project table that can't be read stops the check. Two tables applying at once stop it too.
  - Table cells are converted from their column's unit; an unknown unit is refused at save.
  - A negative rating doesn't read; only zero is unrated.
  - A hardware-set id is matched exactly as stored, spaces included. Batch 10: letter case too (it was folded until
    then, against this claim); see the batch 10 section.
  - The seven IFC `DOUBLE_DOOR_*` operations are pairs (batch 14: by name, not by prefix). A pair whose leaves swing opposite ways gets "not checked" on an exit
    door that must swing with egress.

- **design**: the door field is the add-on's own `openings.hardware_set`, not the library's `arch.hardware_set`
  (the README says why).
- **design**: there are twenty rules with one claim per finding (batch 13 split closing three ways and the lock rule two ways; batch 14 split the pair check two ways). `rating_not_checked` and `exit_not_checked` (info)
  and `door_rating_unreadable` (warning) say why a check couldn't run. They are still rules, each with its own
  miswired door and mutation in the gate.
- **design**: closing, latching and hold-open apply when the door is rated or its host wall is rated. On a pair, a set
  that closes only its active leaf fails `rated_door_leaf_closing` (batch 9; its own rule since batch 13); a set that doesn't say passes (a reversible default). Panic hardware
  counts as latching in slice 1 (an open trade question).
- **design**: `hardware_set_missing` is unavailable until the model holds at least one hardware set.
- **design**: the rating table and the exit table are catalog records saved in the model. The add-on ships no
  numbers. Every value in the test tables is made up, so they can't be mistaken for code values.
- **design** (OP-7):
  - An exit door is a door with a supplied occupant load (`openings.occupant_load`). The add-on doesn't work out
    occupant load.
  - The egress direction (`openings.egress_direction`) uses the Architecture swing words, inward or outward. It is
    compared with the door's resolved swing side.
  - Clear width is the opening's nominal width, less the exit table row's optional deduction (batch 8; README trade
    question 5). The deduction is per row; a stored negative one stops the check rather than widening the door.
  - The row used is the one with the largest minimum load at or below the door's load. Project tables beat firm
    tables, as for ratings.
  - A double-acting door passes the swing check.
  - A door that doesn't swing (a slider, for example) gets "not checked" when the row needs a swing direction.
- **design**: OP-7 needed no kernel change, so there is no kernel gap to report.
- **design** (OP-6):
  - The electrified lock lives on the hardware set, as hold-open does. `electrifiedLock` holds the flag and the
    fail state together, so a fail state can't be saved without the flag. `egressSide` is what the lock does on the
    side people leave from.
  - Both fields are optional, so sets saved before OP-6 still read. An incomplete pair is refused when the set is
    saved, so the rule never guesses.
  - The rule tries all four states of one lock. A lock that holds the egress side blocks egress while powered and
    secured; a fail-secure one also blocks it whenever it's unpowered.
  - An exit door is a door with a supplied occupant load, as for OP-7.
  - No release path is modelled, so a fail-safe lock that holds the egress side is flagged even where a release
    would free it. Batch 10 (the trade's ruling): that case is a warning of its own, `egress_held_fail_safe`, until
    releases are modelled; `egress_blocked` stays an error and now covers only fail-secure.
  - Nothing names a reader or any other device.
- **design** (batch 7):
  - A lock that isn't electrified is the set's optional `mechanicalLock`, described by how its egress side opens
    once locked. Absent means none.
  - It has no fail state: only `electrifiedLock` can record one. Power doesn't change it, so it blocks in every
    locked state.
  - It's a sibling rule, not part of `egress_blocked`, because it makes a different claim. A door can raise both.

## Known gaps

- The repo's ESLint config barely covers this package: a probe through stdin shows `var` and `as any` both pass. The
  kernel's pack-isolation test checks only `bim-pack-civil` (its `PROOF_PACKS`), not this package.
- Hosts can't load out-of-tree add-ons yet, so this package runs only in tests and the demo script. Batch 16 adds the
  package's side of an opt-in load (a Showcase sheet's commands and script entry points); no host calls them yet.
- The `missing` rating state (no fire_resistance kind) is reachable only on a bare kernel. It is tested by calling the
  rules directly with a hand-built rule context, not through the lint engine.
- The timed edits don't include an occupant-load, egress-direction or exit-table edit. The per-edit exit-table test
  is functional, not timed.
- OP-6 models one lock with no release paths and no other hardware roles. The richer model needs a role list that
  hasn't been written yet. With only four states there's no state explorer and no shortest event sequence.
  TLC parity can't run on the integrator Mac, which has no Java runtime.
- A set may record panic or fire exit hardware next to a lock that needs a key. That isn't refused as
  contradictory.
- The timed edits don't include a lock edit either. The per-edit egress tests are functional, not timed.
- Gaps outside this package that were held red by `it.failing` tests are fixed upstream, and since the batch 21
  merge of main their tests are plain regression tests: the editor's schedule cell planner now opens a schedule inside
  the model's add-ons (#461), and the lint engine's pre-edit pass now sees the kind of a catalog record an edit creates
  (#460), including the first stage plan (`__tests__/table-stages.test.ts`).
- Batch 10 residuals from the review, answered in the batch 10 section: a current stage that can't be read makes
  every table apply; the swing side is read from the Architecture provider's display words; a pair's width is its
  whole nominal opening.
- Batch 11: when an open finding keeps its id but its reason changes (for example a set changed from "no closer" to
  "no closer and no latching"), the per-edit lists show nothing new or resolved, since the edit API compares ids
  (bim-lint block.ts). A screen that shows the message needs a full refresh. Deduction cells must agree exactly
  between rows for one count (0.3 and 0.1 + 0.2 don't).
- Lint's `reads` type lists element kinds only. The rules read the stage plan record by its kind through one
  narrow cast (`src/rules/reads.ts`); the per-edit stage test shows the engine honours it.
- `hardware_set_missing.available` walks the model once per revision through the kernel's catalog index. That
  cost is inside the measured per-edit time.
