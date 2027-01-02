# Decisions: whole-house framing

How `structural.proposeHouseFraming` says which walls bear. The code is in `packages/bim-pack-structural/src/house-framing/house-framing.ts`. Issue: vibhanshu-mishra/mutinybim#213.

| ID, date | Decision | Why, and what was rejected | Consequence | Status | Reopen when |
| --- | --- | --- | --- | --- | --- |
| HF-1, 2026-12-31 | A wall under a floor or roof whose framing isn't settled is `manual`, with what may load it | The middle wall of a house was offered as non-bearing, ready to apply, when its floor couldn't be framed or wasn't asked about. Rejected: calling every such wall bearing, which frames closets with headers they don't need | Walls proposed alone, before floors, mostly come back `manual` | Proposed | - |
| HF-2, 2026-12-31 | The engineer's word settles it: `bearing` names a wall, and `include` stores it as `others` says | They may know what the model doesn't | A wall can still be stored as non-bearing, by a choice made for that wall | Proposed | - |
| HF-3, 2026-12-31 | A beam that carries framing loads the walls it ends on, unless a post stands there. A beam ending on a beam passes it on | Only walls that joists touch were found | End walls under a beam are bearing | Proposed | Beam seats are modeled |
| HF-4, 2026-12-31 | A wall said to be bearing makes the wall below it bearing | The load is taken as real, so it goes on down | - | Proposed | - |
| HF-5, 2027-01-01 | A wall that a loaded beam passes over between its ends is `manual` | It was offered as non-bearing, ready to apply. The model doesn't say whether the beam bears there or only runs over a partition. Rejected: calling it bearing, which puts headers and load into partitions | Partitions that reach a beam's underside wait for the engineer | Proposed | Beam seats are modeled |
| HF-6, 2027-01-01 | A beam that carries framing, with an end on nothing and under two places to stand, is a warning on the floor or roof it carries | What it carries went nowhere, and nothing said so. Rejected: refusing the framing, since the post is often drawn later. Two posts inside its ends are enough: it hangs past them | The setup no longer shows that floor as free of warnings | Proposed | - |

"Under" means the wall's top is within 600 mm below the floor's top, or the roof's underside at some point along the wall. The check clips the full wall line to each footprint or roof face, so a narrow crossing between the ends counts. Incomplete steel and wood framing both leave support unresolved. That is the depth `transfer-from-model.ts` already uses for a floor.

## What was compared

`house-framing.test.ts` runs each case on a two-storey box: walls alone, a span no joist can make, one level only, a floor framed first, a beam on two walls, and the same beam on a post. The answers were set by reading the box, not by a second program.

HF-5 and HF-6 run the same box with a partition under the beam and with an end drawn short.

Not covered: ceiling joists and trusses that nobody has modeled. Whether a beam is long or stiff enough isn't looked at.

Engineering review status: none recorded.
