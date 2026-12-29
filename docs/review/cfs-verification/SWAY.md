# The wall's lean (B2) on strap walls

Written 2026-12-29. **Nothing on this page is built.** The first part records what
the B2 tracking changed. The second drafts an input for a B2 the engineer enters.
Its rules were tried outside the program, on the program's own functions. Nobody
else has checked this reading of AISI's text, which is copyrighted and not quoted.

S100 C1.2.1.1 works out a member's force from a first-order analysis in two parts.
What comes without the building leaning keeps its size, or grows by the member's
own bow (B1). What comes from the building leaning grows by B2.

## What the tracking changed

Compared: `8c478b2f9` (before) and `d20e6bb67` (after), both on `main` at
`cbca6b293`. 1,109 saved 2015 results, 208 of them strap walls calculated alone.

- No force, strength, ratio, clause or digest differs.
- 164 strap walls got one new row, `chord_sway`, and went from complete to
  incomplete. 116 of them were already failing.
- **48 went from passing to not passing. In all 48 the new row is the only
  difference and the only thing in the way.** Every other check is still "ok".
- Of the 44 that got no row, none changed status. 36 pass.
- In a model, 25 of the sampled S-631 walls went from complete to open. An acceptance
  made before still counts as current and says it has an item open. A new one is
  refused unless a reason is given.

The 48 are 17 different walls. A wind wall doesn't read Ry or the overstrength
factor, so each one was sampled four times.

| What bends the chord | Force set by | Rows | Different walls | Can the lean raise that force? |
| --- | --- | --- | --- | --- |
| Straps on one face, wind | the stated shear | 8 | 2 | Yes |
| The frame, wind | the stated shear | 16 | 4 | Yes |
| Both, wind | the stated shear | 8 | 2 | Yes |
| Straps on one face, seismic | the strap yielding | 7 | 4 | No, the strap already yields |
| Both, seismic | the strap yielding | 4 | 2 | No for the strap's pull. The frame's part is less clear |
| Straps on one face, seismic | the load with overstrength | 1 | 1 | Until the strap yields |
| The frame, seismic | the load with overstrength | 4 | 2 | Until the strap yields |

All are 8 or 9 ft tall and 8 ft long, with chords of two 600S162-68, under S240-15
or S400-15. The strapped panel on S-631 is the wind case with both. So the status is
right for 37 of the 48: B2 is missing from numbers it would raise. For the other 11
the chord's force is already at its limit, and it depends on a decision below. Their
strap still has to hold the larger shear.

## What the tracking got wrong

1. **The row says the chord's real ratio is higher.** That is only so where the
   stated shear leaves the lean out. The same result asks for a shear that has it.
   Nothing records which one was given.
2. **It looks in the wrong place.** The lean grows the shear, so it grows the
   strap's pull, the chord's axial force, the hold-down and the track as much as the
   chord's moment. S400-20's commentary says so for chords and hold-downs. Raising
   the shear step by step, the wall shear check was the first to fail in 11 of
   the 17 walls, at 1.19 to 1.27 times. The chord came first in 3, the strap's end in
   1, and nothing by 2.0 in 2.
3. **36 sampled walls still pass with the same gap.** Straps on both faces, no
   frame, and a force set by the stated shear. Their chords don't bend, so they get
   no row. They have only the line that asks for a shear with the lean in it.
4. **Sheathed walls don't say anything**, not even that line.

## The input, as drafted

One statement on a strap wall, by itself or as a panel in a model:

```ts
sway:
  | { kind: "included", source }   // shearLb already has the lean in it
  | { kind: "factor", b2, source } // shearLb is first-order: multiply it
```

Left out, the wall says that nothing states it. Decision 1 settles which walls that
leaves incomplete.

| Rule | Why |
| --- | --- |
| B2 multiplies the stated shear, once, before anything else is worked out | Everything from the lean is proportional to that shear, so this is Eq. C1.2.1.1-1 and -2 with `Mnt` and `Pnt` from gravity only |
| Gravity on the chord is never multiplied | It is the part that comes without the lean |
| Seismic: the load with overstrength uses the multiplied shear, and still stops at the strap's or wall's expected strength | The parts are asked to hold no more than that. A strap that has yielded can't pull harder |
| B1 then uses the larger axial force | The clause lets P be the sum of both parts. On the frame's moment this also applies B1, which is more than the equation asks |
| `above.overturningLb` is not multiplied | It is the upper story's result, with that story's own B2. The two stories' factors differ |
| Drift uses the multiplied shear | The lean moves the wall further. This may be more than the building code asks where the effect is small |
| `b2` is at least 1. Over 1.7 is refused as a factor, with a request for an analysis (`included`) | Past 1.7, C1.2.1.2 also wants the notional loads beside the lateral ones |
| `source` names the story, the direction, the load combination and the method | B2 is one number for a story and a direction. ASD uses 1.6 times the loads inside it, so an LRFD value isn't an ASD one |
| The result prints the shear before and after, and the source. The statement is in the digest when given, so an acceptance goes stale when it changes | As for the finish |

It applies where gravity goes down mainly through nominally vertical studs, walls or
frames (C1.2). The engineer's B2 has to use the reduced stiffness of C1.1.1.3 and
the drift of the line of walls where the floor is flexible. The program can't see
either. It would list both as the source's job.

**Not in this step:** working out B2 from a story's gravity and drift, notional
loads, sheathed walls, and one B2 kept for a whole story of a model.

## What was tried

- With B2 at 1.2, all 17 walls were run with 1.2 times the shear. Where the shear
  sets the force, the overturning, the axial force from the lean, the strap's pull
  and both chord moments grew by exactly 1.2. Where the strap yields they didn't
  move. The one-face wall near the limit grew by 1.052 and stopped at yield.
- So no equation has to change. The program can take a shear with B2 in it today. It
  can't say that it did.

## Decisions for the owner

1. **Which walls have to say it.** Recommended: every strap wall, both faces
   included. The 36 above would then read incomplete until someone states it. The
   other way, only walls whose chords bend, keeps those passing with a gap that the
   others are stopped for.
2. **Does the lean raise a force already set at yield?** Recommended: no. The
   commentary to S400-20 E3.4.2 multiplies a one-face chord's moment by B2 and
   doesn't mention the limit. Taken past yield, the moment part alone would have to
   grow 2.7 to 4.5 times to fail the four one-face walls, but only 1.36 and 1.14
   times to fail the two with a frame. So for straps on one face it hardly matters.
   **For a frame it does**, and there the drift past yield goes on bending the
   chord. Until it is settled, keep walls with a frame at yield open.
3. **How much a small lean may be left out in a seismic shear.** ASCE 7 allows it
   under a limit and S100 doesn't repeat that. ASCE 7 wasn't reread for this page.

## Tests it would need

A B2 of 1 gives today's numbers. A factor and the same shear `included` agree. The
yield limit holds. Gravity and the story above aren't multiplied. Values under 1 and
over 1.7 are refused. A change of B2 makes an acceptance stale, and leaving it out
changes no saved digest. The row's wording is corrected. One wall worked by hand from
C1.2.1.1 before the code is written.
