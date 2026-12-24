## What this changes

Words on a plan print upright, however the plan is turned. But the layout that keeps them apart worked along the building's axes, not the page's. So on a plan turned to true north or to a working angle:

- A room's number printed on top of its name.
- A part's mark, a duct size or a clearance note could land on a room name it had been kept clear of.
- A label could be pushed away from words it would never have touched.

Now all of these labels are laid out on the page. A turned plan keeps its words apart as a square one does.

Plans that aren't turned print as before, with one exception: on a ceiling plan, a room's name that moves aside for a light or another symbol no longer lands on a ceiling's height and hides it. That could happen at any turn. No unturned Showcase plan changes.

## How it works

The change is in `bim-kernel`'s drawing layout.

- **One page.** `page-axes.ts` is new and holds the plan's turn. `PartLabelIndex`, the list of space already taken on a plan, now keeps its boxes square to the page and carries that turn. Part marks, run sizes, room and space names, clearance notes and stacked callouts work on the page and convert back only to print. Without a turn, the conversion does nothing.
- **Plans at an odd angle.** A long wall turned 30 degrees has a far bigger box on the page than the wall itself, and that box blocked every free spot near it. Walls and symbols now also keep their box along the building's axes, and a label is on them only where it meets both boxes.
- **Labels beside something.** A riser's label, a flex duct's size and a symbol's upright text were each put "to the right" or "above" along the building's axes. They now go there on the page.
- **Ceiling heights.** When a room's name has to move off a symbol, the search now skips spots where the name's white background would cover a ceiling's height. A name that doesn't need to move stays where it is.

**Still open.** These also overlap on a turned plan, and this change does not fix them: text that an add-on places at a fixed distance (column marks, roof slopes), wire labels, and some of the site plan's own labels. Runs drawn side by side also swap sides on a half turn, because they fan out by their direction in the model.

## Kernel-first check

The rule belongs to the kernel's one list of taken label space, and the change is there, so every plan and every label that uses it gets the fix. No new command and no new tool.

## Performance

Each label converts a few points, and nothing is added per pair of labels on a plan that isn't turned. I didn't run a benchmark; the performance suite is left to CI.

## Evidence / verification

**Unturned plans are identical.** I drew the same Showcase with main's kernel and with this one and compared 487 views and sheets, including the words and marks that auto-tag reads. Only the new turned plan and its sheet differ.

**Turned plans.** I turned every Showcase plan and counted pairs of kernel labels that overlap.

| Turn | Before | After |
| --- | --- | --- |
| 0° | 3 | 3 |
| 30° | 30 | 7 |
| 90° | 206 | 7 |
| 180° | 2 | 3 |
| 270° | 212 | 15 |

The 3 pairs left at 180 degrees are new ones. Each is a tight spot where the layout finds no free place, as it can on an unturned plan:

- Level 1 ceiling plan: the restroom's name over its ceiling height. The small room has no spot clear of both.
- Site utilities plan: two `4" PVC` labels on one short pipe between other utilities.
- The new M-206 plan, when turned 180 degrees instead of 30: `10"x8"` and `8"Ø FLEX` where a branch meets its flex.

About 2% fewer labels print on a turned plan than before, because a clearance note is left off when its zone is too narrow for it on the page.

**Tests that fail without this change:**

- `labels-on-turned-plans.test.ts` checks a space's number under its name, a mark against space and ceiling words, and a space's name against a ceiling's height, at five turns.
- `turned-plan-matches-turned-building.test.ts` turns the building in the model and turns the plan back. Every word has to print where the square building prints it.
- `showcase-turned-plan.test.ts` checks the new Showcase plan.

@@CHECKS@@

CI runs the rest, including the full examples file, Docker builds and the performance suite.

## Checklist

- [x] Tests added or updated, and they fail without this change.
- [x] `npm run check:changed` passes, and what it left to CI is listed above.
- [x] Built on the shared kernel: no kernel gap is worked around, and quantities carry units from `@permitzip/bim-units`.
- [x] No ratchet count or performance budget was raised.
- [x] No client, project, building or personal data, and no secrets.
- [x] No new dependency on closed-source or copyleft code; any new third-party notice is in `NOTICE`.
- [x] Messages and labels are in plain words that tell a person what to do next.
- [x] Shown in the Showcase (M-206, plan 3) and checked live as described above. Scripts need nothing new: a script already sets a plan's turn, and its labels print this way.
- [x] If this adds or changes an engineering calculation, code rule or design default: not applicable, this only places labels.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
