# Decisions: structural graphics profile

Why the [structural graphics standard](../STRUCTURAL-GRAPHICS.md) is implemented this way, what was checked and what was not. Paths are under `packages/`.

## Decisions

| ID | Decision | Why | Where | Status | Reopen if |
| --- | --- | --- | --- | --- | --- |
| G1 | A profile is a row an add-on contributes; a detail view names it; the native painters write widths | Screen, SVG and PDF share one scene. The choice is stored, so it can be read, changed and undone | `bim-kernel/src/drawing/graphics-profile.ts`, `drawing/views.ts` | Approved | A rule cannot be applied while painting |
| G2 | No pass that rewrites the finished scene | A second pipeline can drift between screen and print, and cannot tell a bar from a leader once the items are gone | not built | Rejected | No |
| G3 | The values live in the structural pack; the kernel holds none | Another trade can bring its own, and nothing structural leaks into shared code | `bim-pack-structural/src/graphics-profile.ts` | Approved | Two packs need something this shape lacks |
| G4 | A graphic style names a `lineRole`; nothing is inferred from names or geometry | Guessing what a line means is engineering judgment | `bim-kernel/src/organization/model.ts`, `commands.ts` | Approved | Assigning roles proves too much work |
| G5 | Precedence: a width the painter set (hatch), then the item's `weight`, then the style's role, then annotation width, then the painter's pen | An author's explicit choice keeps working | `drawing/graphics-profile.ts` | Approved | Owner wants roles to win |
| G6 | The pen table covers authored geometry; annotation and pattern widths follow the object's type | A thin pen at 0.13 would leave authors no 0.25 pen | same | Approved | Print test, or authoring experience |
| G7 | A new structural detail view stores the profile when created; existing views never gain it; `graphicsProfile: null` declines | Agents do not adopt an optional standard, and stored drawings must not move | `commands/views.ts` (`create_view`), `defaultForDisciplines` | Directed by the owner; replaces an earlier plan to enable this last. Awaiting review | Ordinary drawings look worse without role styles |
| G8 | Values may change until the print test passes; then a change is a new id | Avoids migration code during tuning. Views on `usgs-1` move when values change | pack | Approved | Print test passes |
| G9 | A peer that cannot read the field refuses an explicit choice; the default is left off instead. Printing is refused if no loaded add-on provides the named profile | No silent loss, and no silently wrong print | `commands/views.ts`, `bim-sync/src/protocol-version.ts`, `bim-sheets/src/pdf-core.ts` | Built; not separately approved | |
| G11 | Built-in styles are add-on rows merged into the organization's styles, like built-in tag styles. Each sets only a line role | Nothing is written into a project. A style with a pen would refuse to print on either a line or a region, and would change unprofiled drawings | `bim-pack-structural/src/graphics-profile.ts`, `bim-kernel/src/organization/model.ts` | Built; not separately approved | A role needs a look as well as a width |
| G12 | A region styled only by role, with no fill of its own, draws its outline only | Unhatched concrete stays valid, and no material is drawn that the author did not give | `drawing/graphic-style-items.ts` | Built; not separately approved | Authors expect the old grey fill |
| G13 | The profile also carries dimension and leader end sizes and the placed view's title form. A project text style for view titles, or a dimension's named units, wins | These are paper shapes, like widths, so the existing painters read them; no second renderer | `drawing/graphics-profile.ts`, `annotation/annotations.ts`, `annotation/callouts.ts` | Built; not separately approved | A project needs these sizes apart from the widths |
| G14 | On a profiled view the `earth`, `concrete` and `sand` fills draw the profile's marks. A typed hatch spacing keeps the plain hatch | The author already named the material. No new pattern ids, so older readers and stored drawings are unaffected | `drawing/material-graphics.ts` | Built; not separately approved | Marks must be chosen per item |
| G15 | Grout beds are trapezoids, offered as a script helper that writes an ordinary region | Owner direction. The kernel never reshapes a region somebody drew | `bim-script/src/kit-drafting.ts` (`groutBed`) | Directed by the owner | Editor users need the same one-step tool |
| G16 | A break names what it stops through its detail group. `cuts` merges the listed items' groups and never splits one. The older masking `break_line` is unchanged | Uses what the model already stores, so no format change. The cost: grouped items also select and move together | `drawing/break-cuts.ts` | Built; not separately approved | Authors need one item in two breaks' separate groups |
| G17 | A profiled view's notes are laid out together: each on its target's side, stacked in target order. Earth is background; structure and drawn lines are never hidden | Owner direction. Moving one note at a time to the nearest clear spot cannot produce side or order. Unprofiled views keep the older composer | `drawing/annotation-composition.ts` | Directed by the owner | A detail whose two-sided arrangement reads badly |
| G18 | Every profiled leader is a landing and one angled leg. It applies to automatic leaders and to leaders with no elbow placed | Owner direction. A placed elbow is the author's and is kept | `annotation/leader-routing.ts`, `drawing/views.ts` | Directed by the owner | An elbow-placed straight leader is found in use |
| G10 | Note arrangement stays an explicit, previewed step | Styling must not move a person's notes | `composeNotes` | Approved | |

Elevation datum (added after G18):

| # | Decision | Why | Where | Status | Revisit when |
| --- | --- | --- | --- | --- | --- |
| G19 | A profiled elevation is one datum: a line from just off the point to a quartered circle at its far end, description over, value under, no added "EL.". The helper and the native spot elevation both draw it, sized by the profile | Owner direction, after rejecting the symbol-at-the-target arrangement | `annotation/annotations.ts`, `kit-drafting-paths.ts`, profile `elevationMark` | Built; awaiting the owner's visual approval | Original reference sheets are available to measure |
| G21 | Note columns are laid out at a few fixed distances from the cut work, and from everything drawn, and the best is kept. A note goes to the far column only for a target near the middle, or when nothing else holds it | A column set by whichever note landed first came out ragged. The search is a heuristic with a fixed budget, not a proof that no better layout exists | `drawing/annotation-composition.ts` | Built from validation findings | A dense detail stays unresolved where a hand arrangement is clear |
| G22 | `drafting.arrangeNotes` composes in one call, and re-routes the callout stacks made earlier in the same script. `calloutStack` itself draws as before | Agents reached for the stack helper, whose computed elbows looked hand-placed to composing, so their notes were never composed. Changing the helper's own output broke an existing example | `kit-drafting.ts` | Built from validation findings | Authors want a stack's placed column kept exactly |
| G23 | Non-level dimension text runs along its line, read from the right; a whole number and its fraction don't split | Owner direction. Both apply only to profiled views | `annotation/annotations.ts`, `annotation/text-layout.ts` | Directed by the owner | Another discipline adopts a profile and wants level text |
| G20 | Words may stand in place of a value (`valueText`), for levels another discipline sets | A structural drawing often points to civil or architectural drawings; a made-up number would be worse than a reference | `kit-drafting-paths.ts` | Directed by the owner | Civil grades can be read from a shared civil model |

## Why each width

| mm | For | Reason |
| --- | --- | --- |
| 0.50 | bars, primary plan members, `wide` and `heavy` pens | Bars must read before the concrete around them. The earlier 0.70 was at the top of published practice |
| 0.35 | cut outline, finished grade, `medium` | The usual published object line |
| 0.25 | secondary, `thin` | The usual published hidden line |
| 0.13 | notes, dimensions, leaders | Thin annotation under heavy cuts, as measured on professional sheets. Below the published ladder; unproven on paper |
| 0.09 | hatch | Keeps pattern behind annotation. The most likely to fail on paper |

Because `wide` and `heavy` both measure 0.50, a view drawn with `heavy` concrete and `wide` bars shows them equal. Use `medium` for concrete, or a `cut_outline` role style.

## Known limits

- The model records no origin for a `weight`, so a helper's stamp looks like an author's choice. `drafting.detailTitle` stamps `wide` on its underline (0.50).
- `drafting.elevationMarker` and `drafting.chain` draw ordinary lines: 0.35 unweighted, 0.25 with `thin`, 0.13 only with an annotation-role style.
- Components' internal lines follow pens, not roles.
- A detail holding a styled item still can't be saved to the detail library, built-in styles included.
- Breaks do not cut components, notes or dimensions. A member drawn as a component keeps its lines past a break.
- Components are sized in model units, so a weld symbol must be sized for the view's scale.
- **Automatic layout did not carry the independent test.** Six fresh sessions drew six details on one revision; none of the final drawings used it. Two reported runs past the 30 s script limit, two rejected long or bent leaders, and two never reached for it. All six placed notes by hand. Whether to make it fast or remove `arrangeNotes` is open.
- `composeNotes` keeps notes inside the view's crop; `arrangeNotes` widens the crop first. A note with no clear place stays where it was written and is reported.
- The side is chosen from the middle of the cut work, or of all linework when nothing is filled. A drawing that reaches far past its cut work, as a wall with its grades does, gets long leaders.
- Layout of ten or more notes can still leave one unresolved or a leader passing within 1 mm of a line, and can take several seconds.
- Targets on opposite sides of a detail with one note are served from above, below or one side; a shared landing is drawn when both legs leave the same end.
- Weld and other symbols are obstacles, not laid out: they stay where placed.
- An elbow placed by hand in the editor or by `elbow` in a script is kept, straight or not.
- A typed note that has not been composed stays where it is: it bends, but may cross another leader or hide structure.
- The multiline text pitch is 1.67h, not the proposed 1.5h.
- A spot elevation reads words at "EL.", a feet value, "REF." or "SEE" as the value line; a typed new line sets the split exactly.
- A stacked pair of datums closer than about 10 mm on paper is not spread apart for the author.
- A marker's words are separate notes and line work in one group; moving the group moves all of it, but the line does not re-stretch when the words are edited.
- View-title drag handles are not verified. Grid and section markers belong to the plans slice.
- A detail that draws its own title with `drafting.detailTitle` and is then placed on a sheet shows two titles.
- The `earth` band follows only the region drawn: an author who wants no band on a face leaves the earth off it.
- Steel, masonry and timber patterns were not redesigned. No pattern for other materials was added.
- **Plans are deferred.** Profiles apply to detail views only, so primary plan members at 0.50 are unbuilt.
- **Activation covers new detail views with discipline `structure` only.** Changing an existing view's discipline does not add it, and views with no discipline get none.
- **Print verification is required** before the values are frozen: print at actual size and at half size, and check that 0.13 leaders and 0.09 hatch stay continuous. If not, use 0.18 and 0.13. No print has been made.

## Evidence

Recorded on the pull request that introduced the profile, with the commit each run used. In short:

- A stored baseline of one unprofiled detail per discipline: screen, SVG and PDF unchanged.
- Showcase compared view by view and sheet by sheet against `main`: apart from printed counts, only structural detail views and their sheets change, plus the new sheet S-543.
- No mechanical, electrical, plumbing or architectural drawing changed.

## Approval status

- The owner accepted pen resolution (G5, G6) and the implementation direction of the pull request, subject to the remaining merge gates.
- Default activation for new structural detail views (G7) was directed by the owner and awaits review of its effect on the Showcase.
- The line widths have not been checked on paper and may still change.
- The pull request is not merged.
