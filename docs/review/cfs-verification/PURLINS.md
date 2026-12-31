# Z purlins, lapped roofs and girts

What the program does for cold-formed Z purlins and girts, what was there before, where
each rule comes from and what was checked. Written 2026-12-31 by one coding agent, who
also wrote the code, its tests and the second calculations. None of this is independent
verification, which #144 stays open for. The decisions are
[CFS-P7-01 to -14](../../structural-decisions/steel-verification.md#z-purlins-laps-and-girts),
all proposed.

It checks the purlins and girts. It is not the design of a metal building: frames, columns,
foundations, diaphragms and the roof's anchorage are named as somebody else's in every result.

## What was there before

| Capability | Before | Now |
| --- | --- | --- |
| Gross properties of a Z, with bends, sloped lips and unequal flanges | Complete (`struct.cfs_section`) | The same engine, unchanged |
| Effective sections, plate and distortional buckling, shear, web crippling | For lipped C-sections and track only | A Z's own module. The pieces S100 states for any stiffened flange, web or bearing are now shared functions. No C-section result moved |
| Beams over several supports | One stiffness along the beam | Stiffness by length, for laps. One stiffness gives the same digits as before |
| ASCE 7 combinations and live load by span | For joists and wall members | The same combinations, with suction, and every placing of roof live load and snow |
| Strength of a Z | Missing | Bending about the axis square to the web, for a line something holds |
| Laps, bolts in laps | Missing | The laps in the table below |
| Purlins from a roof, girts from a wall | Missing | `structural.steelPurlins`, `struct.cfs_purlins` |
| Lighter framing by weight | Walls, floors, roofs and buildings | One set of purlins or girts, by the same rules of evidence |
| Loads carried to what is under them | Steel floors, roofs and walls | A purlin set can carry its roof on the gravity path. Girts can't |
| Bending about the other axis, compression, twist strength of a Z | Missing | Still missing. A line that needs one is left open |

## What it takes and what it refuses

Every row needs AISI S100-16 (2020) with S2-20 on record. S240 isn't asked for: it is for light framing.

| | Taken | Refused or left open |
| --- | --- | --- |
| Section | Two flanges with lips at 40 to 90 degrees, one thickness, any bend | Lips past those angles, flats past S100's limits, holes in the web |
| Flanges of two widths | With the pressed flange held all along | Unbraced, since S100 F2.1.3 is for equal ones |
| Spans | Up to 30, equal or not; 8 or fewer joined into one beam; an overhang at each end | More, since every placing of load is tried. An overhang's free end until something is stated to hold it |
| Joints over a support | One piece through, pieces that only meet, or a lap | One piece through a change of section |
| Lap | Webs in contact, same depth, 1.5 depths or more each side, thicknesses within 1.3 times, 2 or more web bolts at each end and 2 through the flanges, h/t to 150, bends to 5.5 thicknesses, Fy to 70 ksi | Anything else. **The whole line then has no moment, reaction or strength**, because each depends on the lap |
| Roof | Rectangular planes: shed, gable, flat with a stated direction | Hips, L-shapes and any other plane, by name |
| Supports | Beams, walls and columns named, crossed squarely and touched | One that is skewed, off by more than a small gap, or missing. Nothing is moved to meet a line |
| Openings | One that crosses a line takes out the span it is in | The framing around it |
| Loads | Dead, roof live, snow, wind pressing and lifting, strips, and points through the web | Seismic, rain, ice. Site values are stated, never worked out. A case that is neither stated nor said not to act is reported as missing |

## Each check

All use the Effective Width Method. ASD divides by the first factor, LRFD multiplies by the second.
"Second script" is `z_sections.py`, which shares no code with the program and runs pyCUFSM.
"By hand" is the same agent's arithmetic in `cfs-purlin.test.ts`.

| Check | Clause of S100-16 | ASD, LRFD | Assumes | Compared with |
| --- | --- | --- | --- | --- |
| Gross properties | geometry | - | One sheet, true bends | Second script, 7 sizes, within 0.25%. A published table, 2 sizes |
| Local buckling | F3.1, App. 1 §1.1 to 1.3 | 1.67, 0.90 | Lip taken at its own angle | A published table's effective modulus, 2 sizes |
| Distortional buckling | F4, App. 2 §2.3.3 | 1.67, 0.90 | Nothing from the panel unless a stiffness is stated | pyCUFSM, 7 sizes: the stress here is 4 to 13% lower |
| Lateral-torsional buckling | F2.1.3 | 1.67, 0.90 | Half the point-symmetric stress. Cb from quarter points, rounded down | By hand |
| Suction, flange screwed to a panel | I6.2.1 | 1.67, 0.90 | Every limit in the clause is asked for. A span over 20% different from its neighbor counts as simple | By hand, at each limit |
| Tested roof factor | I6.2.2 | 1.67, 0.90 | Holds only for the depths, thicknesses and spans tested | - |
| Shear | G2.1 | 1.60, 0.95 | Plain web | The C-section's function |
| Bending with shear | H2 | in each part | At every station where one section stands alone | By hand |
| Web crippling | G5, Table G5-3 | the table's | One flange loaded, at an end or inside, fastened or not | By hand from the table's coefficients |
| Bending with web crippling | H3(a), H3(c) | 1.70, 0.90 | (c) only for two nested Zs | By hand |
| Bending and shear in a lap | F3.1, H2 | as above | Each section takes moment by its stiffness, never both as one | Statics, by hand |
| Lap bolts in shear | J3.4 | 2.00, 0.75 | Threads may cross the joint | By hand |
| Lap bolts bearing | J3.3.1 | 2.50, 0.60 | The thinner sheet. Slots only as J3 allows them in laps | By hand |
| Force on braces | C2.2.1 | against a stated strength | The panel helps with none of it | By hand |
| Force in the panel | C2.2.2 | against a stated strength | One line's own. **What all the lines add up to at the anchorage, I6.4.1, isn't worked out** | By hand |
| Panel screws against suction | J4.4 | as for walls | Skipped where a source is stated | The C-section's functions |
| Clips, uplift, web connections | the document stated | against a stated strength | The strength is available strength, by the method in use | - |
| Deflection | L2 | - | Service loads only, with the least effective section of the span along all of it | By hand |

Not checked: the net section at lap holes, twist (S100 H4 gives no reduction for a Z), and bending
about the other axis. Where one of these would matter and nothing shows it doesn't, the line is left open.

## How a lap is worked out

Two Zs that overlap aren't one section twice as stiff. Bolts slip in their holes and the webs give at the lap's ends,
so a lap takes less moment to the support than two joined sections would, by an amount that depends on the detail.

1. **Moments are worked out twice**, for the stiffest a lap can be, both sections added, and for the least stiff that
   published tests of bolted Z laps found for its length. Each check takes the worse one. The least is a fit to
   those tests, `0.23 (total lap / depth) - 0.18` of one section, and never more than one section.
2. Over the support, each section takes its share of the moment by its own stiffness and is checked alone.
3. Each section's far end is held by the bolts there. Statics gives their force, and the shear it puts in the webs.
4. At a lap's end one section is left with all of the moment and shear, and is checked for both.

Basis: AISI's tests and design guide for lapped Z purlins (CF97-1, D111-09), Murray and Elhouar (1994), CCFSS
Technical Bulletin of August 1992, and Ho and Chung's tests (2004). **The fit was read in an abstract of the last
one, not the paper.** What its ratio is taken against isn't certain from that, so it is held to one section at most.
It only ever makes the span moments larger. The upper end, both sections in full, is the usual design assumption.

Against the four-span ASD example in the 1992 bulletin, 25 ft spans:

| Moment, kip-ft | Published | Here |
| --- | --- | --- |
| First inner support | 13.1 | 12.95 |
| End of its lap | 8.03 | 7.89 |
| End span | 7.90 | 8.57 |

The end span is larger here because the least stiff lap governs it.

## What holds the steel

A panel or a brace that is drawn counts for nothing. What counts is stated under `restraint`, with a source:

- `panel`: a strength against the sideways force, and what takes it from there. It holds the outer flange only.
- `bridging`: a strength at each flange, and its anchorage.
- `throughFastened`: the panel's own details, for suction by I6.2.1.
- `inflection`: counting the place where the moment changes sign as a brace. It is customary and S100 doesn't give it, so it takes a source.

With none of them, a line is checked with its flange free from support to support, and what holds it is an open item.

A Z's web isn't one of its main axes, so gravity pushes a roof's purlins sideways even on a flat roof. The program works
that force out for each line. A girt differs: its own weight and its cladding's run along the wall, and wind comes from both sides.

## What it showed on a shed of 76 ft by 30 ft

`npm run example -- steel-purlins-and-girts`: 7 lines at 5 ft, three 25 ft spans, 16 psf roof live, 18 psf suction.

| Case | Result |
| --- | --- |
| 0.085 in, 2 ft laps | Passes at 0.89, 2,748 lb |
| 0.079 in, 2 ft laps | Passes, 2,572 lb, the lightest listed |
| 0.079 in, simple spans | Fails at 1.26 |
| 0.75 ft laps | Refused: under 1.5 depths |
| No evidence of what holds the lines | Fails, at 6 times what the free flange can take |

Showcase sheet S-662 draws the same shed with 0.085 in purlins and lapped girts on its low wall, beside a small canopy
whose purlins are simple spans. Every check on it is worked out and passes, and the model check finds nothing.

## Speed

Measured 2026-12-31 on a shared 4-core cloud machine, one process, medians of 3 (the last row, once), with
`node --expose-gc --import tsx scripts/perf/mutinybim/cfs-purlins.ts --roofs=20 --spans=3`. Each roof is 30 ft deep with
7 lapped lines on 25 ft spans, and has its own live load, so no roof's checks serve another. Milliseconds:

| Roofs | Spans | Lines | Layout | First read | Read again | Something else added | One roof's load changed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 5 | 3 | 35 | 6 | 117 | 0.04 | 0.6 | 24 |
| 20 | 3 | 140 | 19 | 372 | 0.08 | 1.4 | 21 |
| 60 | 3 | 420 | 49 | 1,134 | 0.16 | 3.3 | 22 |
| 20 | 1 | 140 | 15 | 57 | 0.05 | 1.4 | 4 |
| 1 | 5 | 7 | 2 | 117 | 0.04 | 0.5 | 118 |
| 1 | 8 | 7 | 4 | 1,371 | 0.05 | 0.9 | 1,341 |

- After one roof's load changes, that roof alone is worked out again: 1 set of 60.
- 60 roofs keep 12 MB of heap. The process stays under 760 MB, most of it the program itself.
- A search of 47 choices on one roof took 0.2 s at 3 spans (8 checked, 9 heavier than one that passed, 30 the same
  framing as another) and 6.9 s at 8 spans.
- **Eight joined spans are the slow case.** Every combination of loaded spans is tried, which doubles the work with each
  span. That is why 8 is the most one beam may reach over. Pieces that meet over a support start a new beam.
- Two things found by measuring cut the first read of 6 roofs from 4.2 s to under 0.2 s. A Z's gross properties were worked
  out again for every line, and the innermost loops checked every array read. The results didn't change by a digit.

## Not done

- Framing isn't saved as parts, and there is no clash check. The Showcase and tests check that lines bear on their frames.
- Girts don't go on the gravity path. A purlin set does, as one stiffness along each line, so the path's split between
  frames differs a little from the set's own reactions, and it gives the roof's edge to the outer line even where `edges` gives it to something else.
- The building search (CFS-P6-05) doesn't take purlin sets. Each set is compared alone.
- Standing seam roofs count only with a test's own factor. No maker's roof, clip or lap ships.
- Roof live load is placed on every mix of spans, which the code may not ask of a small one. That reads high.
