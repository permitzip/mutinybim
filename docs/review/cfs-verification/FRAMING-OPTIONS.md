# Comparing steel framing by weight

What the program does to find lighter framing for one wall, floor or roof, what was
there before, and what was checked. Written 2026-12-30 by one coding agent. The
decisions are [CFS-P5-01 to -11](../../structural-decisions/steel-verification.md#lighter-framing),
all proposed. #144, separate verification, is open for all of it.

It adds no strength equation. A choice is framed and checked by the code that
frames and checks the wall, floor or roof itself.

## What was there before

| Capability | Before | Used here |
| --- | --- | --- |
| Framing a wall, floor or roof from its host | Complete | As it was |
| Member, connection, bracing and deflection checks | Complete within [their limits](CAPABILITIES.md) | As they were |
| Weight, cut list, screws | Complete | As they were |
| Selected products, printed values, roll formers | Partial: no product ships, no machine row is verified | As they were |
| Acceptance that goes stale, kept results | Complete | As they were |
| Choosing one member (`struct.cfs_select`) | Complete. It ranks sections for one span | Left alone. It knows nothing of tracks, headers or spacing |
| Trying named wall options (`structural.steelWallOptions`) | Partial: walls only, listed one by one. **Two faults**, below | Corrected, and kept |
| Making the combinations, for walls, floors and roofs | Missing | Built |
| Spacing, sizes and bridging together, with whole weight | Missing | Built |
| Why each fails, what is close, whether everything was looked at | Missing | Built |
| Preview and apply | Missing | Built |
| Whether a stated load or strength holds for other framing | Missing | Left to the engineer: `carries` |
| Costs, several sets at once, what reactions do underneath | Missing | [Not done](#not-done) |

`structural.steelWallOptions` tried a wider spacing with the load each stud had at the
old one, so a wider spacing could read as fitting when its studs carry more. It also
left out the wall's own systems, such as uplift and how a header is put together. Now
the load goes with the spacing and the option stays open for the engineer to confirm,
and the systems are kept. Nothing it returned was ever stored.

## How a comparison runs

1. The choices listed are combined. Tracks, rims, headers and trimmers follow the
   studs, joists or rafters unless they are listed too. 500 combinations are made
   unless `most` says otherwise.
2. Each is laid out in full and all of its steel weighed: tracks, headers, jacks,
   kings, cripples, blocking, bridging, posts and beams too.
3. They are checked in full from the lightest up. Checking stops past `closePercent`,
   5% unless stated, over the first that passes. What is left is heavier. 60 are
   checked unless `most` says otherwise.
4. Equal weights go by fewer pieces, then fewer sections, then name, so the order
   the choices are listed in doesn't matter.

| Result | Meaning |
| --- | --- |
| feasible | Framed, every required check passes and nothing is open |
| failed | A check is over, or a product or machine that has to be there isn't |
| incomplete | Nothing is over, and something isn't settled for this choice |
| unsupported | It can't be framed, or a check doesn't cover it |

Only a feasible one is ever recommended or applied. `searched` gives the counts and
says whether anything lighter was left unchecked.

## What the engineer states

A load on each stud, a clip's strength or "bridging is designed elsewhere" was said
about the framing as it stands. `carries` is the engineer's word, with a reason, that
it holds for the others: `studLoad`, `strengths`, `steel` and `separately`. Without
it a choice that relies on one stays incomplete. A load or stiffener that belongs to
a numbered member can't be carried to another spacing at all.

A floor's or roof's loads are per area, so the load on a joist or rafter goes with
its spacing by itself.

## What was checked

All inputs are synthetic. Tests are in `cfs-optimize` unless named.

| Case | What was found |
| --- | --- |
| The lightest fails | A 20 ft wall in 35 psf wind: 33 mil studs at 24 in, 217 lb, fail |
| A heavier one passes | 43 mil at 24 in, 273 lb, against 405 lb as drawn |
| Spacing changes the load | A stud's 100 lb at 16 in is 150 lb at 24, only with `studLoad` |
| Bearing governs | That wall's king studs in their track, 1.13 of what they hold |
| Deflection governs | A floor held to span/720: 68 mil joists at 24 in fail on it alone |
| Bracing governs | A floor's joists pass with three rows of strapping and fail in bending with one. None drawn and still claimed is incomplete |
| A connection governs | A header's hanger at 60 lb rules out every joist |
| A product nobody verified | Named as unverified. Refused where `verifiedProducts` is asked |
| A machine whose limits aren't known | Incomplete, never taken as able |
| Nothing passes | None is recommended, and what stops them is counted |
| Effective Width against Direct Strength | 33 mil at 24 in, 217 lb, by the first. The second puts it at 1.07 and picks 16 in, 261 lb |
| ASD against LRFD | The governing check and its ratio change with the method |

Three checks are about the search and not the strengths:

- Every wall and floor choice was also framed from the start with those sizes and that
  spacing. Weight, member count, result, governing check and ratio are the same.
- Checking everything finds the same framing as stopping early.
- The weight agrees within 5% with member lengths times published areas at 490 lb/ft³.

These show that the search is faithful to the engine. They say nothing new about the
engine's strengths, and the same agent wrote both.

## On the Showcase

Synthetic, like every load there. The schedules compare the choices again from the
model each time they print.

| Sheet | Before | Now |
| --- | --- | --- |
| S-635, floor | 1000S162-68 at 16 in, 2,039 lb | 1000S162-54 at 16 in, 1,709 lb |
| S-637, gable | 800S162-68 rafters, 2,312 lb | 800S162-54 at 24 in, 2,022 lb |
| S-631, south wall | 600S162-54 at 16 in | The same. No choice passes, since how the strapped bay's lean gets into its shear isn't stated |

## Not done

- One wall, floor or roof at a time. Reactions are reported before and after, and
  what is underneath isn't checked. The lightest floor can need a heavier wall.
- Nothing is priced. Weight, pieces, cuts, sections, screws and waste stay separate.
- Waste packs the longest pieces first into the stock lengths listed, with no saw
  cut. It is an estimate.
- Doors, windows, walls and supports never move. Joists turn only to the directions listed.
- Z-purlins and laps (#203), new strengths, frame analysis, a building's seismic
  design and machine files are other work.
