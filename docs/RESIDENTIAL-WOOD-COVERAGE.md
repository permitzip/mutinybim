# Residential wood coverage

One row per capability. Read [Residential wood structures](RESIDENTIAL-WOOD.md)
first. Update a row in the same change that alters it.

**Status** is one of five:

- **Already implemented and verified:** built before the closing phases (14 to 19).
- **Complete and verified:** built or finished in them, within the limits named.
- **Implementing:** in work.
- **Partial:** it works, and the row says what it doesn't do.
- **Blocked by specific external dependency:** see [what is blocked](#what-is-blocked-and-by-what).

"Verified" means software tests on synthetic values. It doesn't mean fit for
construction. Independent engineering check: none recorded. Every decision here
is the implementing agent's and is **proposed** until the owner approves it.

**Reference evidence** is what the open-source plugins do, read as source
([below](#compared-with-the-open-source-plugins)). **Phase** is the change that
added the capability, with the phases it needs in brackets.

## Loads and members

| Capability | Reference evidence | Here, and its tests | Status | Remaining gap and limits | Phase (needs) | Decision and why |
| --- | --- | --- | --- | --- | --- | --- |
| Concentrated loads and stud packs | Bones: jamb studs only | `gravity-transfer/`, stud packs in `wood-framing/`; `gravity-transfer-model`, `gravity-path-members` | Already implemented and verified | Plies share a centred load. A load off the pack's centre is a warning, and the engineer states the eccentricity | 9 (5) | The path proposes a pack and never assumes one stud carries the load |
| Studs, posts and packs with bending | Pascal Structural: column buckling only | `struct.wood_beam_column`; `wood-beam-column` | Already implemented and verified | Rectangular sections | 9 (2) | One calc for studs, jacks and packs, so they can't disagree |
| Several supports, overhangs, patterns, uplift | None | `beam-analysis.ts`; `beam-analysis`, `gravity-continuous` | Already implemented and verified | Prismatic, on rigid or stated spring supports | 9 (3, 4) | Stiffness method, checked against closed-form answers |
| Load combinations | None | `wood-member/load-combinations.ts`; `wood-member` | Already implemented and verified | ASCE 7-16 and 7-22, 2.3.1, 2.4.1 and 2.4.5. No official copy of 7-22 was read; compare it | 9 | The two winds are separate cases, so an uplift never cancels a downward wind |
| NDS 2024, `struct.wood_beam` included | None | `nds-cite.ts`, `nds-edition.ts`; `wood-beam`, `wood-design-calcs`, `wood-connection` | Complete and verified | `struct.wood_beam` run with no edition stated uses 2018 and says so | 9, 14, 15 | Each edition cites its own clauses, in every wood calculation. Neither stands in for the other |
| Sawn members at holes, notches and tapers | Bones: a note beside a bore | `wood-engineering/cut-section.ts`, `engineering-record.ts`; `wood-cut-section`, `wood-engineering-model`, S-643 | Partial | Net section in bending and shear, and the NDS limits on notches. A hole that isn't round, or is past the IRC's limits, leaves it incomplete: the NDS has no method for a hole. A sloped end cut is taken as a square notch as deep ([blocked](#what-is-blocked-and-by-what)) | 15 (12) | The services' cuts are read from the model on every read, so a moved pipe puts the check out of date |
| Sloped rafters, hips and valleys | Bones: drawn, not checked | `wood-engineering/sloped-member.ts`; `wood-sloped-member`, `sloped-design-model` | Complete and verified | One pair or one member at a time. A ridge board isn't a beam and isn't checked as one | 15, 16 (4) | Push, bending and shear together through `struct.wood_beam_column`. An overhang's relief counts only by choice |
| Engineered wood | Bones: I-joists drawn | `member-material.ts`; `wood-member` | Already implemented and verified | A hole in an I-joist or composite member stays with its maker's rows. All values are stated | 8, 11 | No maker's table is in the code |
| Product library: lumber and engineered wood | Pascal catalog: finishes and furnishings | `wood-products/`, `catalog-source.ts`; `wood-products`, `wood-products-model`, `connector-catalog`, S-626 | Complete and verified | Every value is entered by the project. A hole table isn't in the CSV | 11, 19 | A design keeps its own copy of a record. A new revision marks each design that used it stale and changes none |
| Truss reactions | None | `truss-reactions.ts`; `gravity-path-members`, S-624 | Already implemented and verified | Horizontal reactions stop at the bearing, with a finding | 9 | Entered as the supplier states them, by case |
| Truss analysis | None | `wood-engineering/truss-analysis.ts`; `wood-truss-analysis`, `wood-engineering-model`, S-644 | Partial | Forces, reactions and lumber are worked out. Plates are compared only with stated values; heels, plate placement and bracing aren't checked ([blocked](#what-is-blocked-and-by-what)) | 15 (4) | Its reactions go to a truss in the model only when asked, and the check warns once the two differ. See [Trusses](#trusses) |

## Framing

| Capability | Reference evidence | Here, and its tests | Status | Remaining gap and limits | Phase (needs) | Decision and why |
| --- | --- | --- | --- | --- | --- | --- |
| Whole-house setup | Bones and Pascal Structural: always worked out, and edits lost on a rerun | `house-framing/`; `house-framing`, `house-framing-dialog`, S-625 | Already implemented and verified | Sawn stock at the stated sizes. A post that stands in no wall needs a footing, which is named and not added | 10 (1 to 5) | A proposal can't pass and then fail to frame. What is framed already is kept |
| Wall details, pockets and transitions | Bones: corners and openings | `wood-framing/`; `wall-framing-members`, `wall-framing-model`, `wall-framing-details`, `framing-shapes-model` | Complete and verified | A top or base that steps or curves is refused: split the wall there | 10, 16 (1) | Corner, tee, splice, backing and pocket details are framed only as stated |
| Raked walls | Bones: gable studs | `wood-framing/`; `framing-shapes-model`, S-648 | Complete and verified | Tops that slope along the wall | 16 (1, 4) | Plates and bevels follow the wall's own top, so a roof edit moves them |
| Curved and sloped floors, skewed openings | None | `wood-floor/`; `floor-framing-members`, `floor-framing-model`, `gravity-cantilever`, `framing-shapes-model`, S-647 | Partial | An edge nearly along the joists; a bent rim, and how curved rim pieces are spliced | 16 (3) | A curve is framed only once its rim is stated as straight pieces. A sloped floor uses the roof's plane framing |
| Complex roofs: gambrel, mansard, Dutch hip, arched, crossing | Bones: gable, hip, valleys, collar ties | `wood-roof/`; `roof-framing-members`, `joined-roofs`, `joined-roofs-model`, `roof-shapes-model`, S-646 | Partial | An arch is straight pieces. A gablet's studs and a flat top's drainage aren't drawn or checked. A valley's jacks go into the gravity path; the skew in their hangers isn't checked | 10, 16 (4) | Crossing roofs are framed as one set. A change of pitch needs a stated beam on posts, never an assumed kneewall |
| Dormer and concentrated roof loads | None | `gravity-transfer/`; `framing-shapes-model`, S-648 | Complete and verified | The rafters that carry them are named, and checked when you ask | 16 (5) | Dormer walls and point loads go onto the rafters under them, then down the same path |
| Hip and valley design | Bones: drawn | `wood-design/sloped-member-geometry.ts`; `sloped-design-model` | Partial | A hip's load and any push at its top are stated, not read from the load path. The skew at its hanger isn't checked | 16 (15) | Checked with the axial force and saved. The record goes stale with the roof, framing or code |
| Ties, struts and purlins | Bones: collar ties | `rafter-ties.ts`, `wood-engineering/sloped-member.ts`; `rafter-ties`, `sloped-design-model`, `joined-roofs-model` | Partial | Pairs with unlike rafters or walls at different heights are refused. A purlin under a roof on a ridge board isn't split, with a warning | 10, 15, 16 | Collar ties are never counted as rafter ties |

## Wind and seismic

| Capability | Reference evidence | Here, and its tests | Status | Remaining gap and limits | Phase (needs) | Decision and why |
| --- | --- | --- | --- | --- | --- | --- |
| Prescriptive bracing, portal frames, alternates, veneer | Bones: lists panels, lengths not verified | `wall-bracing/`; `wall-bracing`, `bracing-construction`, `alternate-panels` | Partial | Panel connections and supports are compared as stated, not read from the framing. SDC E, wind of 140 mph or more, and a townhouse in SDC D with veneer above the first story are refused: the rule leaves them to a design | 8, portal frames, 15 | Cripple and angled walls, mixed methods and washers are covered. One line is braced by rule or designed, never both |
| Shear walls, both faces, gypsum, openings | Pascal Structural: set hold-down forces | `lateral/`; `lateral-engine`, `sdpws`, `shear-wall-methods`, `lateral-extensions` | Complete and verified | SDPWS 2021. Nominal values are the engineer's. Panels other than wood structural and gypsum board are refused | 6, 7, 8, 15 | A drift with a part missing is refused, since half a drift looks like a pass |
| Diaphragms, openings, high-load, rigid | None | `lateral/`; `lateral-closeout`, `lateral-overhang`, `lateral-extensions`, S-645 | Partial | No deflection of a diaphragm with an opening or another shape. A semi-rigid floor is the larger of the flexible and rigid answers. The forces round an opening are by statics ([blocked](#what-is-blocked-and-by-what)) | 6, 8, 15 | Torsion, irregularity, story strength and drift come from the same solution |
| Wind and seismic forces from the house | Pascal Structural: a percentage with no source | `lateral/story-forces.ts`; `lateral-story-forces`, `showcase-residential-house-s615`, S-616 | Complete and verified | The pressures, coefficient and weights are the engineer's. No map, zone or minimum is looked up. Roof uplift is still stated with the loads | 18 (6) | Worked out on every read, so a changed house changes them and a review goes stale. A building behind another isn't taken as sheltered |

## Connections and concealed spaces

| Capability | Reference evidence | Here, and its tests | Status | Remaining gap and limits | Phase (needs) | Decision and why |
| --- | --- | --- | --- | --- | --- | --- |
| Hardware checks and selection | Bones: uplift hardware placed. Pascal Structural: capacities listed | `connectors/`; `connectors`, `connector-model` | Already implemented and verified | Any maker's ratings are entered by the project | 7, 11 (5, 6) | Compared with the signed reaction at the real end. A tie is not a pass on its own |
| Connector catalog | Pascal Structural: a fixed list in the code | `connectors/connector-catalog.ts`; `connector-catalog`, `connector-catalog-model`, S-654 | Complete and verified | No maker's values come with it ([blocked](#what-is-blocked-and-by-what)). Import, export, search, compare, revisions, and the day each record was compared with its document | 19 (7, 11) | One set of rules for both catalogs, so a record means the same in each. Brought in from #126 |
| Wood at a connection | None | `struct.wood_connected_member`, `wood-engineering/fastener-group.ts`; `wood-connected-member`, `wood-fastener-group` | Partial | Checked where the engineer states the wood. The group action factor is for rows, not for turning. No strength for a pull across the grain ([blocked](#what-is-blocked-and-by-what)) | 11, 15 | The worse of the product and the wood counts. A connection whose wood nobody stated is never called good on both sides |
| Anchors in concrete | None | `struct.wood_anchorage`, `aci-anchors.ts`; `wood-anchorage`, `connector-model` | Partial | ACI 318-19, strength level: cast-in, hooked, off-centre, SDC C to F, post-installed on its report's values. Brittle steel isn't checked. The clauses were read in reproduced and secondary copies ([blocked](#what-is-blocked-and-by-what)) | 11, 15 | It shares the pad footing assembly's equations. ASD loads are never converted |
| Fire blocking and draftstopping | Bones: blocks at plates | `fire-blocking/`; `fire-blocking`, `concealed-spaces`, `showcase-concealed-spaces-s623` | Complete and verified | Soffits, chimneys, chases, stair linings, stringers, cornices and shafts are stated, then measured. No fire rating is worked out: a listed assembly you supply is compared with what it is for | 7, 8, concealed spaces, 18 | Spaces with no element are stated by the engineer, never guessed |

## Services

| Capability | Reference evidence | Here, and its tests | Status | Remaining gap and limits | Phase (needs) | Decision and why |
| --- | --- | --- | --- | --- | --- | --- |
| Services against each member | MEP kernel: sleeves, plates and a note | `framing-cuts/`; `wood-framing-cuts`, `wood-service-contacts`, `wood-one-classification`, S-627, S-649 | Complete and verified | A contact is judged by the code's limits or the maker's rows. The strength left is [its own check](#loads-and-members) | 12, 17 | One name for each contact, so the shared clash check and the wood check never list a place twice |
| Holes in engineered wood | None | `framing-cuts/hole-rules.ts`; `wood-service-contacts`, `wood-products` | Partial | Only by the maker's rows. A member that runs past a support or over a middle one is left as insufficient | 12 (11) | Where a hole table measures differently, the safe side is taken |
| Services through trusses | None | `framing-cuts/truss-contacts.ts`; `wood-service-contacts` | Already implemented and verified | A truss redrawn by hand stays with the shared clash check | 12 (4) | Any contact with a member or plate is refused and names the supplier |
| Whole systems round the framing | MEP kernel: lays out systems from nothing, inside bays and plenums | `kit-service-networks.ts`, `kit-service-routes.ts`; `wood-service-networks`, `wood-service-routes`, S-649 | Partial | Mains, branches, risers, bends and drains move with their joints and falls. Flexible runs and equipment stay put, and a drain gets no second slope. Hangers, pressure and trap arms aren't checked | 12, 17 | Several ways are shown with what limited the search. Nothing is applied without a person's approval, and no framing moves |
| Linked IFC services | None | `framing-cuts/linked-services.ts`; `linked-services-framing`, `linked-straight-body` | Partial | Straight runs by their own shape. A fitting or unit is known only by a box, so it is left as insufficient information | 17 | A linked file is never changed. A finding names its revision and goes stale with it |
| Framing across two native models | None | `shared-site-clashes.ts`; `wood-shared-site` | Complete and verified | An I-joist whose flange and web aren't stated is a box | 12, 17 | Each source says whether its solids are exact |

## Quantities, prices and buying

| Capability | Reference evidence | Here, and its tests | Status | Remaining gap and limits | Phase (needs) | Decision and why |
| --- | --- | --- | --- | --- | --- | --- |
| Lumber to buy | Bones: stock lengths and waste | `lumber-order/`, `wood-order/`; `stock-plan`, `lumber-order-model` | Already implemented and verified | Lengths only. The procurement ledger refuses lines tied to model elements, so the order leaves as CSV | 5, 10, 14 | One cutting planner, for sawn and engineered wood |
| Sheathing, subfloor and roof deck panels | Bones: area over 32 sq ft plus 10% | `wood-panels/`; `panel-layout`, `wood-panels-purchase-model`, S-641 | Complete and verified | Nominal size on flat faces. Whether a panel spans its supports, adhesive and tape. The cutting plan says how close to the least it is | 14 (1, 3, 4) | Every panel is a cut from the real face. A joint with nothing behind it is given as a length and gets no nails |
| Fastener quantities | Bones: pounds of nails from a table | `wood-purchase/fastening.ts`, `wood-panels/`; the same tests | Complete and verified | Counted only from a stated schedule. Not nails that come fixed to a product, or a truss's own | 14 (7) | An end in a hanger is left to the hanger, so none is counted twice |
| Purchase list and prices | Pascal Structural: unit costs built in | `wood-purchase/`; the same tests, S-642 | Complete and verified | Tax, delivery, labour and returns. No link to a supplier's system | 14 | No price is built in. List prices, estimates and quotations are added apart. A quotation for another quantity, or past its day, leaves the total |
| Material takeoff | Both: lists | `wood-house/house-takeoff.ts`; `wood-house-model`, `showcase-wood-house-status` | Already implemented and verified | Truss plates and concrete | 13, 14 | It repeats the plans above instead of counting again |

## Drawings, fabrication and status

| Capability | Reference evidence | Here, and its tests | Status | Remaining gap and limits | Phase (needs) | Decision and why |
| --- | --- | --- | --- | --- | --- | --- |
| Pieces to cut | Bones: a cut list by length | `wood-fabrication/`; `piece-cuts`, `wood-pieces-model`, S-652, S-653 | Complete and verified | Lengths, plies, end cuts, bevels, birdsmouths, hip and valley cuts, notches and holes, each with the member's name. No file for a saw or a machine | 18 (1 to 4, 12, 16) | An issue is kept, and each piece changed since says so |
| Schedules | Bones: framing and hardware lists | `wood-fabrication/schedules.ts`; `wood-pieces-model`, S-653 | Complete and verified | One register gives every schedule's design state, source and revision | 18 (13) | It reads each record; it works out nothing itself |
| Structural drawings | Bones: framing plans and elevations | S-608 to S-618, S-623 to S-629, S-641 to S-655 and their Showcase tests | Partial | No truss shop drawing. Panel nails are drawn one by one; nails between members are a schedule | all | A refused calculation prints INCOMPLETE and its reason, never a ratio or a zero |
| Status of a whole house | None | `wood-house/house-status.ts`; `wood-house-model`, `showcase-wood-house-status` | Already implemented and verified | A stage passes only for what was modelled | 13, 14, 18 | The worst state counts for the house. A stage nobody started is not a pass |
| One house through every stage | None | `residential-whole-house` example; `whole-house-model`, `linked-services-framing` | Complete and verified | Synthetic throughout. Run in one go it uses most of the 30 seconds a script gets, and was stopped once on a busy machine | 18 (all) | The house is changed at the end, and each record it reaches must update or say it is stale |

## Trusses

`struct.wood_truss_analysis` gives the forces, the bending in the chords and the
reactions, and checks the lumber on values you state. A plate check needs the
plate maker's tested values and the truss plate standard, and the project holds
neither. So a plate is compared only with a value stated for it, and a truss
with any plate unstated is incomplete. A pass is still not the truss designer's
drawing: plate placement, heels and bracing aren't looked at.

## What is blocked, and by what

| Not built | What it needs |
| --- | --- |
| Working out a truss's plates | The plate maker's tested values and the truss plate standard |
| A strength for wood beside a hole, or pulled across its grain | A published method: the NDS has none for either |
| Any gain from the slope of a tapered end cut | The NDS sends it to other methods and names none |
| Forces round a diaphragm's opening, by the standard | SDPWS 2021 gives no method |
| Comparing the anchor clauses with their source; a post-installed anchor nobody has a report for | The licensed ACI 318-19 text, and each anchor's qualification report |
| Comparing the ASCE 7-22 combinations with their source | An official copy |
| Any manufacturer's ratings in the box | The maker's permission. The catalog takes the values you enter |

## Compared with the open-source plugins

Read as source on 2026-12-26, for ideas only. No code or table was copied. All
are under the MIT licence. `kruschdev/pascal-plugin-structural` couldn't be
reached, so the copy that names it as author was read.

| | [Bones](https://github.com/pascalorg/plugin-bones) at `cdd3dab0` | [Pascal Structural](https://github.com/Juanmaes83/pascal-plugin-structural) at `470f5bea` | Here |
| --- | --- | --- | --- |
| What it is | A framing drafter that labels its limits | Beam arithmetic on loads it assumes | Checks on loads and values the engineer states, with their sources |
| Framing a house in one step | Yes, always worked out from the walls | Yes. Running it again deletes edits | Proposed with reasons, stored when approved; what is framed is kept |
| Roofs | Valleys, hips, collar ties | Ridge and rafters in 3D | Gable to mansard, Dutch hip and arch; valleys, hips, jacks, ties and purlins, and their loads |
| Member design | None. Spans from tables | Bending, shear, deflection and column buckling | NDS 2018 and 2024, several spans, uplift, axial load with bending |
| Loads to the ground | None | Connections only, with set reactions | Each load case from roof to footing, with equilibrium shown |
| Wind and seismic | Lists braced panels, and says lengths aren't verified | A percentage with no source; set hold-down forces | Prescriptive bracing on stated table lengths, SDPWS walls and diaphragms, and story forces from the house and stated pressures |
| Connections | Uplift hardware placed | Capacities listed, not compared with demand | Product, wood and anchor each checked against the reaction |
| Lumber, panels, fasteners, hardware and prices | Stock lengths and waste. Sheets as area over 32 sq ft plus 10%. Nails by the pound from a table | Priced list, with unit costs built in | Stock lengths and panels each cut by a plan, nails counted where they go, and only the prices you enter, with their date |
| Light-gauge steel, masonry | Yes | No | Outside this wood program |

The same author's plumbing, HVAC and electrical plugins, at `5715b42c`,
`a9d6d186` and `359ce3b9`, share a routing kernel at `73ee7767`. It keeps runs
inside stud bays and plenums, and prices the parts of every trade in one list.
In the parts read, framing bores get sleeves, plates and a note. Here each hole is
measured against the member it goes through, and an engineered member against
its maker's rows. **They lay out whole systems from nothing. Here whole systems
already drawn get another way round the framing, for a person to approve.** Their
surfaces plugin (`e0f2deb0`) and catalog (`69125ec6`) hold finishes and
furnishings and were only listed.
