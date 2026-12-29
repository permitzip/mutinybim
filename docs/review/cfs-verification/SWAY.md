# The wall's lean (B2) on strap walls

Written 2026-12-29. It covers what a strap wall has to say of the building's lean and
what the program does with it, what the first tracking of it got wrong, and what
sheathed walls would need. Nobody else has checked this reading of AISI's text, which
is copyrighted and not quoted.

S100 C1.2.1.1 works out a member's force from a first-order analysis in two parts.
What comes without the building leaning keeps its size, or grows by the member's
own bow (B1). What comes from the building leaning grows by B2.

## What a strap wall says

`sway`, on a strap wall by itself or a strap panel of a model:

```ts
sway:
  | { kind: "included", b2?, source }                      // the shear already has the lean in it
  | { kind: "factor", b2, method: "ASD" | "LRFD", source } // the shear is first-order: multiply it
  | { kind: "not_required", stabilityCoefficient, source } // seismic: the building code lets it be left out
```

| Wall | Nothing said |
| --- | --- |
| Seismic, any strap wall, both editions | "The building's lean (P-Delta, B2)" is not checked and the wall is incomplete |
| Wind or other, with straps on one face or a frame | The same |
| Wind or other, straps on both faces and no frame | It keeps its line under what the wall still needs, and can pass. It can say `sway` too |

The last row is a gap: a wind wall can still pass on a first-order shear. It was
left because only seismic walls were asked for.

| Rule | Why |
| --- | --- |
| B2 multiplies the stated shear, once, before anything else is worked out | Everything from the lean is proportional to that shear, so this is Eq. C1.2.1.1-1 and -2 with `Mnt` and `Pnt` from gravity only |
| Gravity on the chord is never multiplied | It is the part that comes without the lean |
| Seismic: the load with overstrength uses the multiplied shear, and still stops at the strap's or wall's expected strength | The parts are asked to hold no more than that. A strap that has yielded can't pull harder |
| B1 then uses the larger axial force | The clause lets P be the sum of both parts. On the frame's moment this also applies B1, which is more than the equation asks |
| `above.overturningLb` is not multiplied | It is the upper story's result, with that story's own B2 |
| Drift uses the multiplied shear | The lean moves the wall further. This may be more than the building code asks where the effect is small |
| A B2 under 1 is refused. Over 1.7 it is refused as a factor, with a request for an analysis (`included`) | Past 1.7, C1.1.1.2 also wants the notional loads beside the lateral ones |
| `method` has to be the wall's | ASD puts 1.6 times the loads in B2, so an LRFD value isn't an ASD one |
| `not_required` is for seismic walls, up to a stability coefficient of 0.1 | ASCE 7-16 12.8.7. S100 has no such limit, so the row passes with a caution that says how much more the forces could be |

`source` should name the story, the direction and the load combination: B2 is one
number for those three. The program can't see whether the B2 used C1.1.1.3's reduced
stiffness, or the drift of this line of walls where the floor is flexible. The result
lists both as the source's job. It is the engineer's number, and is not checked.

ASCE 7 itself wasn't read for this. The 0.1 comes from published summaries of it, so
compare it with the standard. A project under another edition should too.

What was said is part of the wall's fingerprint, source included. An acceptance goes
stale when any of it changes. Leaving it out adds nothing to the fingerprint, so what
was accepted before is still accepted.

### At yield

Where the strap or the wall already yields, B2 raises the strap's demand and the
drift, and leaves the chords, hold-downs and track where they were. AISI's 2020
commentary multiplies a one-face chord's moment by B2 and doesn't mention that limit.

So the chords are checked at yield, and then once more with the moments grown by the
B2 that is left over. If both pass, it doesn't matter which reading is right and the
row passes. If only the first does, the row is not checked and says so. An `included`
shear that doesn't say how much it grew is tried at 1.7, the most allowed.

Only the moments are tried this way. The axial force, the hold-down and the track stay
at yield. For a frame there is more: its drift past yield goes on bending the chord,
and that isn't worked out in either reading.

**Not built:** working out B2 from a story's gravity and drift, notional loads, and one
B2 kept for a whole story of a model.

## Sheathed walls, looked at separately

**No rule is built for them, and none of the above applies to them.** A sheathed panel
refuses `sway`.

- C1.2.1.1 is about the whole frame, so it doesn't depend on what braces the wall.
- The 2020 commentaries take it up for shear walls on their own (S400-20 E1.4.1.2,
  S240-20 B5.2). The 2015 ones don't mention it for shear walls.
- A sheathed wall's chords aren't bent off center, so there is usually no moment for
  B2 to grow. It grows the axial force from overturning, and with that the hold-down.
- What the program's own check would do with a larger shear:

| Sheathed wall | What a B2 on the shear would raise |
| --- | --- |
| Wind or other | Wall shear, chords, hold-down, track, collector, drift |
| Seismic, parts held for the wall's expected strength | Wall shear and drift only |
| Seismic, parts held for the load with overstrength | All of them, until that strength |

- Differences that keep the strap rule from being copied over: its strength is a
  tested value per foot and not a yielding strap; a Type II wall spreads its overturning
  by the opening factor; gypsum and fiberboard have other expected strengths; and its
  drift isn't linear, so a story B2 has to come from a stiffness at the right load.
- So the gap is real and simpler than a strap wall's: nothing on a sheathed wall says
  whether its shear has the lean, and it can pass without. **The smallest honest step
  is a line under what the wall still needs, which changes no status.** Making
  it a check would leave every seismic sheathed wall incomplete until it is said.
  Neither is done. It is decision CFS-P2-15.

## Before: what the first tracking changed

This is the state before the input above. Compared: `8c478b2f9` (before) and `d20e6bb67` (after), both on `main` at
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
the chord's force is already at its limit, and the two readings under "At yield" part. Their
strap still has to hold the larger shear.

## What that got wrong, now corrected

1. **The row says the chord's real ratio is higher.** That is only so where the
   stated shear leaves the lean out. The same result asks for a shear that has it.
   Nothing records which one was given.
2. **It looks in the wrong place.** The lean grows the shear, so it grows the
   strap's pull, the chord's axial force, the hold-down and the track as much as the
   chord's moment. S400-20's commentary says so for chords and hold-downs. Raising
   the shear step by step, the wall shear check was the first to fail in 11 of
   the 17 walls, at 1.19 to 1.27 times. The chord came first in 3, the strap's end in
   1, and nothing by 2.0 in 2.
3. **36 sampled walls passed with the same gap.** Straps on both faces, no
   frame, and a force set by the stated shear. Their chords don't bend, so they get
   no row. They have only the line that asks for a shear with the lean in it. The 4 seismic ones
   are now incomplete until it is said. The 32 wind ones still pass.
4. **Sheathed walls don't say anything**, not even that line. This one is still so.

The same 1,109 results after the input was built: no force, strength, ratio, clause or
digest differs, and those 4 are the only strap walls whose status changed.

## What was tried first

With B2 at 1.2, the 17 walls above were run with 1.2 times the shear. Where the shear
sets the force, the overturning, the axial force from the lean, the strap's pull and
both chord moments grew by exactly 1.2. Where the strap yields they didn't move. One
wall near the limit grew by 1.052 and stopped at yield. Taken past yield, the moment
part alone would have to grow 2.7 to 4.5 times to fail the four one-face walls, and
only 1.36 and 1.14 times to fail the two with a frame.

## Tests

`cfs-sway.test.ts` has a wall worked by hand from C1.2.1.1, by the same agent that
wrote the code. It also holds that a B2 of 1 gives the numbers of a wall that says
nothing, that a factor and the same shear `included` agree, that gravity and the story
above aren't multiplied, the yield limit, each refusal, and both readings at yield.
`showcase-steel-framing-s631.test.ts` holds the fingerprint and the stale acceptance in
a model.
