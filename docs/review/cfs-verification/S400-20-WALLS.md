# S400-20 walls: which force each part has to hold

Written 2026-12-29. A strap wall calculated by itself is worked out under
S400-20. Everything else under S400-20 is refused: sheathed walls, walls in a
model, and walls that aren't seismic. This page says which clause sets the force
on each part, how the force gets there, and which walls the rule fits. It is a
reading of AISI's published text, which is copyrighted and not quoted. Nobody
else has checked it.

## Strap walls

The rule has two steps:

1. **B3 and E3.4.2 name the parts.** Everything but the strap itself: collectors,
   the strap's connections, chords, hold-downs, anchorage and the rest. Each
   takes the force that goes with the *system's* expected strength, and never
   more than the load with overstrength.
2. **E3.3.3 gives that strength.** The strap's expected yield plus the finish, over
   the strap's nominal strength, at most 1.8. The finish counts for at least 0.2
   of nominal, even on a bare wall.

S400-15 has the same first step. Its second is the strap's expected yield alone,
so one force served every part. With the finish added there are two:

- **S**, the strap's own: its expected yield. A strap can't pull harder than that.
- **W**, the wall's: S plus the finish's share, as shear on the wall.

A finish is fastened to the studs and tracks along their whole length. It pushes
on them directly and never passes through the strap. So the two part company at
the strap's ends, and come together in the chords and anchors.

| Part | Force along its path | Does the finish add to it? | Clause | Built as |
| --- | --- | --- | --- | --- |
| Strap end: weld or screws, strap side | S | No. The strap's force ends here | E3.4.2 lists it with the rest, which read plainly gives W. [Why it is S](#the-straps-own-ends) | S. W is shown, with a caution where the stated strength is under it |
| Strap's net section | The strap's expected yield | No | E3.4.1(a) | As in 2015: expected rupture over expected yield |
| Gusset or corner, where the strap lands | S from the strap. The finish's own force goes into the track and chord beside it | Only if finish is fastened to the plate | as the strap's end | Not an input. Named as outside |
| Chord, compression | W, as overturning over the wall's length, with gravity | Yes. The finish's shear overturns the wall as the strap's does | B3, E3.4.2 | W |
| Chord, bending from straps on one face | The vertical pull, half the stud's depth off center | It has its own offset, on its own face | E3.4.2 asks for eccentricity and gives no force for it | [W's vertical force, all on the straps' face](#straps-on-one-face) |
| Chord, bending from frame action, past 1.9 times as tall as long | The frame at the wall's expected strength | The clause says the wall's | E3.4.1(b) and its note | W. How a finish shares with the frame isn't stated |
| Hold-down and its anchor | W, less the least gravity | Yes | B3, E3.4.2 | W |
| Track to foundation, shear | W | Yes. Both paths end in the track | B3, E3.4.2 | W |
| A device tying the strap straight to the foundation, where the track can't take the shear | The strap's horizontal pull | Not through the device. The finish's share stays in the track and has to be held there | E3.4.1(d), E3.4.2 | Not an input. Named as outside |
| Collector and top track | W: what the wall can draw from the floor | Yes | B3, E3.4.2 | The force is given. No strength is asked for |
| Drift | The stated shear | No | E3.4.1 commentary | As in 2015 |
| Diaphragm and its chords | The building code's load | No | B3's note, F2.3 | Outside this calculation |
| Foundation | The seismic load, without overstrength | No | E3.4.3 | Outside this calculation |

Every force from S or W stops at the load with overstrength.

### The strap's own ends

They are checked for S, the owner's decision of 2026-12-29 (CFS-P2-05).

- **Load path.** A strap can't pull on its weld harder than it yields. The finish
  never passes through that weld.
- **S400-20.** The text lists strap connections among the parts that hold the
  wall's expected strength. Its commentary, on the same clauses, speaks of the
  strap's expected yield.
- **S400-26, as clarification only.** Its foreword lists the strap connection's
  force among what it clarifies, and E3.3.3 now gives those connections the
  strap's factor with no finish. No code this program covers refers to that
  edition, and no result cites it as the governing standard.

The plain reading of the text still gives more. On a bare wall it counts 0.2 of
nominal for a finish that isn't there, 18% more on a Grade 50 strap's weld than
the strap can deliver. So a result shows both forces, and says so where the
stated strength lies between them. That is a caution, not a failed check.

### Straps on one face

The straps pull at one face of the chord, half its depth from the middle. The
finish pushes at a face too, and which one isn't an input. The chord is bent by
**all of W's vertical force at half the depth, on the straps' side**.

This can't be exceeded by any split of the finish between the two faces: finish
on the other face pulls the other way. It is up to 64% over the strap's own
moment for a Ry of 1.1, and further over the real one where the finish is all on
the far face, since the two then partly cancel. The force from a story above comes down the chord and isn't counted as off
center. Straps on both faces are taken as balanced. Finish on one face alone
would still push off center there, and the result says that it isn't counted.

### The wall's lean

S100 C1.2.1.1 grows a moment two ways: for the member's own bow (B1) and for the
story leaning (B2). The program has B1 only, in both editions. B2 needs the
story's whole gravity load and stiffness, which aren't inputs.

It matters where a chord bends: straps on one face, or the frame of a tall wall.
[What that changed, and the input drafted for it](SWAY.md).
Those walls now read "not checked" for the chords' moments and stay incomplete,
**under 2015 as well**, sheathed walls excepted, since nothing here bends their
chords. No number moved. The rest of the lean's effect, more shear and more
overturning, belongs in the shear that is stated, and every strap wall says so.

**One face or two.** The finish's strength is stated for the whole wall, both faces
added. What one strap's end carries is S shared among the straps in tension.

## Sheathed walls

E1.3.3 and E2.3.3 divide by the table's nominal strength per foot, before any
reduction. Where the wall's own strength is less than the table's, the text and
the wall don't agree on what the factor multiplies.

| Wall | S400-20 | Why |
| --- | --- | --- |
| Wood panels, Type I, blocked, no more than twice as tall as long, one face | **Can be built.** (1.1 x table + finish) / table, at most 1.8, finish at least 0.1 of the table's | The wall's strength per foot is the table's |
| Gypsum or fiberboard | **Can be built.** 1.5, as in S400-15 | E6.3.3 has no finish in it |
| More than twice as tall as long | Not covered | Strength falls with the shape. The factor's divisor doesn't |
| Unblocked | Not covered | The same, by the unblocked factor |
| Type II | Not covered | The same, by the opening factor. Which lengths the finish acts on isn't stated |
| Both faces sheathed | Not covered | Whether the divisor is one face or both isn't stated |
| Steel sheet | Not covered | E2.3.3 names the wood panels' table. Its commentary names the steel sheet's |
| Steel sheet by the effective strip method | Not covered | The strength is typed in from a table. The method isn't worked out here |
| Different materials on the two faces | Not covered in either edition | The input takes one material |

"Can be built" is not built. All sheathed walls are refused under S400-20 today, by name.
`sheathedNotSettled` in `cfs-edition.ts` holds the refusals, and
`cfs-edition.test.ts` checks them, except the last two rows, which have no input.

Reading the divisor as the wall's own reduced strength would give a larger
factor times a smaller strength. The finish's share is the same in pounds either
way. The bias of 1.1 falls with the wall. That may be what is meant, and the text
doesn't say it.

## What has to be told

A seismic S400-20 wall of straps, wood or steel sheet needs `finish`: its mean
shear strength per foot with a source, or `kind: "none"` with a source. Leaving
it out is refused. The least value in the clause is not used silently, because
a wall somebody finishes later is not a bare one.
