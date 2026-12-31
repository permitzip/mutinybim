# Z purlins, lapped roofs and girts

What the program does for cold-formed Z purlins and girts, what was there before, where
each rule comes from and what was checked. Written 2026-12-31 by one coding agent, who
also wrote the code, its tests and the second calculations. None of this is independent
verification, which #144 stays open for. The decisions are
[CFS-P7-01 to -14](../../structural-decisions/steel-verification.md#z-purlins-laps-and-girts),
approved for the scope they state, except CFS-P7-06. **How stiff a lap is stays provisional, so no lapped
line here is ever complete.**

It checks the purlins and girts. It is not the design of a metal building: frames, columns,
foundations, diaphragms and the roof's anchorage are named as somebody else's in every result.

## What was there before

| Capability | Before | Now |
| --- | --- | --- |
| Gross properties of a Z, with bends, sloped lips and unequal flanges | Complete (`struct.cfs_section`) | The same engine, unchanged |
| Effective sections, plate and distortional buckling, shear, web crippling | For lipped C-sections and track only | A Z's own module. The pieces S100 states for any stiffened flange, web or bearing are now shared functions. No C-section result moved |
| Beams over several supports | One stiffness along the beam | Stiffness by length, for laps. One stiffness gives the same digits as before |
| ASCE 7 combinations and live load by span | For joists and wall members | The same combinations, with suction, and every placing of roof live load, snow and wind |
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
| Joints over a support | One piece through, pieces that only meet. A lap is worked out and **always left open** | One piece through a change of section |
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

Left open by name, since nothing here works them out: at every lap, and at bolted bridging and bolted supports
where the section bends, the net section, rupture in shear and tension, block shear (J6), effective widths with
holes, and slotted webs. `holes: "none"` on a support or its bridging says it takes no bolt through the Z.

Not checked: twist (S100 H4 gives no reduction for a Z), and bending
about the other axis. Where one of these would matter and nothing shows it doesn't, the line is left open.

## How a lap is worked out

Two Zs that overlap aren't one section twice as stiff. Bolts slip in their holes and the webs give at the lap's ends,
so a lap takes less moment to the support than two joined sections would, by an amount that depends on the detail.

1. **Moments are worked out twice**, with the lap as stiff as both sections together and at a least stiffness under
   every published test found with that kind of hole. Each check takes the worse one.
2. Over the support, each section takes its share of the moment by its own stiffness and is checked alone.
3. Each section's far end is held by the bolts there. Statics gives their force, and the shear it puts in the webs.
4. At a lap's end one section is left with all of the moment and shear, and is checked for both.

5. The result still says PROVISIONAL and stays open. The comparison never recommends it or puts it on, and
   `acceptSteelPurlins` refuses it **with a reason or without**. An acceptance written into the model some other way doesn't
   count, and the model check says so. Both analyses' moments are in the open item, for study.

Basis for the method: AISI's tests and design guide for lapped Z purlins (CF97-1, D111-09), Murray and Elhouar (1994)
and CCFSS Technical Bulletin of August 1992.

## What is known of a lap's stiffness

Read in full 2026-12-31. All three are open conference papers by the people who ran the tests. Stiffness is a share of
one section's, and length is the whole lap over the depth.

| Tests | What was tested | What they found |
| --- | --- | --- |
| [Chung and Ho, 2004](https://scholarsmine.mst.edu/isccss/17iccfss/17iccfss-session9/6) | 26 laps, 150 and 250 mm deep, round holes, 4 or 6 web bolts, length 1.2 to 6 | 0.10 to 1.74. Lower lines of `0.23x - 0.18` for 4 bolts and `0.23x - 0.33` for 6 |
| [Liu, Xu and Fox, 2014](https://scholarsmine.mst.edu/isccss/22iccfss/session10/2/) | 42 laps, 8 to 12 in deep, slotted holes, 1/2 in bolts, length 2.67 to 7.25 | 0.27 to 1.21. About 7.7 depths before a slotted lap is as stiff as one section |
| [Robertson and Kurt, 1986](https://scholarsmine.mst.edu/isccss/8iccfss/8iccfss-session2/3) | 8 and 9.5 in deep | Bolts only finger tight lose about half the stiffness |

**The least stiffness used before was too high.** It was the first line above, read in an abstract. Three of the six-bolt
laps fell under it. So did slotted laps, which every lapped design in the Showcase and the example uses: at a length of 6 it
gave 1.00 where slotted laps near that length measured 0.63 to 0.67. It is now:

- round holes: `0.23x - 0.33`, the lower of the two published lines;
- slotted holes: the lower of that and `0.11x - 0.17`. **The second is this program's own line, drawn under all 42 results.**
  No paper gives it;
- never under 0.1 or over 1.

A test holds both under each length's lowest result. The stiffest end, 2.0, is over the highest, 1.74.

What isn't shown, so the decision stays provisional:

- In the first two, every test was one simple span with one load, on web bolts alone. None had flanges bolted to a support, a
  uniform load over several spans, a panel, or two thicknesses in one lap.
- The program asks for 2 or more flange bolts and allows thicknesses within 1.3 times. No test found covers that lap.
- None was loaded as wind lifts, though the first paper takes its deflections 15% low for it.
- Tight bolts are assumed. Nothing in the model shows them.
- Not had: the journal versions (Ho and Chung 2004, Chung and Ho 2005), Zhang and Tong (2007, 2008), Dubina and Ungureanu
  (2010), and any maker's lap tests.
- **Most slotted laps failed just past the lap, below the curve for bending with shear that H2 gives.** Bending there was
  about 0.6 to 1 of the section's strength. The program uses H2, so a slotted lap's check there may read too low.

To close it: a maker's tests of the lap as built, or a published series with the flanges bolted down over several spans,
loaded both ways, and the net section and slotted web worked out (CFS-P7-07).

### Against the 1992 bulletin

Its four-span ASD example, 25 ft spans, kip-ft. The bulletin takes its laps as fully stiff.

| Moment | Published | Laps fully stiff | Least stiff, round holes | Least stiff, slotted holes |
| --- | --- | --- | --- | --- |
| First inner support | 13.1 | **12.95** | 11.38 | 10.17 |
| End of its lap | 8.03 | **7.89** | | |
| End span | 7.90 | 7.96 | **8.57** | **9.06** |

Bold is what governs here.

With the same assumption as the bulletin the two agree within 2%. **The whole of the 8.5% is the least stiff lap**, which sends
moment from the support to the end span. With slotted holes it is now 14.7%. Which figure is right depends on how stiff
the lap is, and the bulletin doesn't show that either.

## What holds the steel

A panel or a brace that is drawn counts for nothing. What counts is stated under `restraint`, with a source:

- `panel`: a strength against the sideways force, and what takes it from there. It holds the outer flange only.
- `bridging`: a strength at each flange, and its anchorage.
- `throughFastened`: the panel's own details, for suction by I6.2.1.
- `inflection`: counting the place where the moment changes sign, and a lap, as holding the pressed flange. It is customary
  and S100 doesn't give it, so it takes a source. Each check it changes says so and names the source.

With none of them, a line is checked with its flange free from support to support, and what holds it is an open item.

A Z's web isn't one of its main axes, so gravity pushes a roof's purlins sideways even on a flat roof. The program works
that force out for each line. A girt differs: its own weight and its cladding's run along the wall, and wind comes from both sides.

## What it showed on a shed of 76 ft by 30 ft

`npm run example -- steel-purlins-and-girts`: 7 lines at 5 ft, three 25 ft spans, 16 psf roof live, 18 psf suction.

| Case | Result |
| --- | --- |
| 0.085 in, 2 ft laps | **Provisional.** Its numbers reach 0.93, 2,748 lb |
| 0.085 in, 3 ft laps | **Provisional**, 2,869 lb, lighter than what is recommended |
| 0.105 in, simple spans | Passes every check, 3,033 lb. The lightest listed that does |
| 0.085 in, simple spans | Fails at 1.14 |
| 0.75 ft laps | Refused: under 1.5 depths |
| No evidence of what holds the lines | Fails, at over 6 times what the free flange can take |

Showcase sheet S-662 draws the same shed with 0.085 in purlins and lapped girts on its low wall, beside a small canopy
whose purlins are simple spans. The canopy passes every check. The lapped sets are labeled provisional on the sheet, and
the model check warns of them.

## Where live load and snow go

Every mix of loaded and unloaded spans is run, up to 8 joined spans. A single placing isn't conservative by itself: load
on the next span takes away from this one's moment. What counts is the worst over all of them, checked against:

- each span's own influence on each moment and reaction, from a separate three-moment solution, added where it hurts;
- every placing run by hand as its own line, with a panel, with only a change of sign to hold it, and with laps. This is
  the one that tests the checks where two forces act together, or where the free length changes with the load.

Roof live load is full or absent. Snow is full or half. Both agree to 1 part in 10,000 or better.

## Where wind goes

Wind, pressing or lifting, is tried on every mix of joined spans too: all of it or none on each, by every mix of live load
and snow. Spans that meet over a support don't affect each other, so they have nothing to try.

**This is a check on the result, not a code rule.** ASCE 7 asks for loading by span for live load and snow. No rule was
found that asks for it for wind, or that says it isn't needed. A search of the open literature on 2026-12-31 found none
either. ASCE 7's wind chapters were not read in full for this. So the two results are kept apart:

| With the wind on every span | With it off some | What the line says |
| --- | --- | --- |
| Over | Either | Over |
| Passes | Passes | Passes, at the worse of the two. The combination says "wind off some spans" |
| Passes | Over | **Open.** The check shows both ratios, and the line stays INCOMPLETE and is never recommended |
| Passes | Too many mixes to try | **Open**, saying which supports |

At most 1,024 mixes are tried for one combination. That covers 8 joined spans with wind alone and 5 with live load or
snow in the same combination, an overhang counted as a span.

The case that governs: three equal spans, wind lifting the outer two. The middle span has no wind on it, and its free inner
flange is pressed from end to end by `wL²/20`, where wind on all three gives `wL²/40` at its middle. The test works this by
hand. On the line of 18, 25, 22 and 15 ft tried with a panel, bending that presses the inner flange rises 2.5 to 4.4 times,
and supports are pulled up to 1.4 times as hard. Checked against:

- the separate three-moment solution, each span's influence added where it hurts;
- all 16 mixes run by hand as lines of their own, with a panel, with only a change of sign to hold it, and with laps.

What it doesn't do: a share of the wind between all and none isn't tried, though a free length can change with it. The panel's
sideways force, its screws and the bridging's force use the wind on every span. A zone with its own pressure goes in `loads.strips`.

## Speed

Measured 2026-12-31 on a shared 4-core cloud machine, one process, medians of 3, with
`node --expose-gc --import tsx scripts/perf/mutinybim/cfs-purlins.ts --roofs=20 --spans=3`. Each roof is 30 ft deep with
7 lapped lines on 25 ft spans, and has its own live load, so no roof's checks serve another. Milliseconds:

| Roofs | Spans | Lines | Layout | First read | Read again | Something else added | One roof's load changed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 5 | 3 | 35 | 5 | 196 | 0.03 | 0.4 | 40 |
| 20 | 3 | 140 | 17 | 757 | 0.06 | 1.9 | 41 |
| 60 | 3 | 420 | 41 | 2,465 | 0.14 | 2.7 | 42 |
| 20 | 1 | 140 | 10 | 50 | 0.04 | 1.1 | 4 |
| 1 | 5 | 7 | 2 | 631 | 0.04 | 0.5 | 606 |
| 1 | 8 | 7 | 3 | 1,851 | 0.03 | 0.5 | 1,833 |

- After one roof's load changes, that roof alone is worked out again: 1 set of 60.
- Trying wind by span took the first read of three-span roofs to about twice what it was, and of five-span roofs to about 5 times.
- 60 roofs keep 12 MB of heap. The process stays under 760 MB, most of it the program itself. With 8 spans a search took it to 1.7 GB.
- A search of 47 choices on one roof took 0.7 s at 3 spans, 7.7 s at 5 and 20 s at 8 (17 checked, 30 the same framing as
  another). No lapped choice passes, so none cuts the search short.
- **Many joined spans are the slow case.** Every combination of loaded spans is tried, which doubles the work with each
  span, or takes four times as much with wind and live load together. That is why 8 is the most one beam may reach over, and
  why wind stops being tried by span past 1,024 mixes. Pieces that meet over a support start a new beam.
- Two things found by measuring cut the first read of 6 roofs from 4.2 s to under 0.2 s. A Z's gross properties were worked
  out again for every line, and the innermost loops checked every array read. The results didn't change by a digit.

## Not done

- Framing isn't saved as parts, and there is no clash check. The Showcase and tests check that lines bear on their frames.
- Girts don't go on the gravity path. A purlin set does, as one stiffness along each line, so the path's split between
  frames differs a little from the set's own reactions, and it gives the roof's edge to the outer line even where `edges` gives it to something else.
- The building search (CFS-P6-05) doesn't take purlin sets. Each set is compared alone.
- Standing seam roofs count only with a test's own factor. No maker's roof, clip or lap ships.
- Wind is tried by span only up to 1,024 mixes, and only all or none of it on each. No rule was found to settle a check that passes only with it on every span.
- Roof live load is placed on every mix of spans, which the code may not ask of a small one. That reads high.
