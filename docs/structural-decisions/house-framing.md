# Decisions: whole-house framing

How `structural.proposeHouseFraming` says which walls bear. The code is in `packages/bim-pack-structural/src/house-framing/house-framing.ts`. Issue: vibhanshu-mishra/mutinybim#213.

| ID, date | Decision | Why, and what was rejected | Consequence | Status | Reopen when |
| --- | --- | --- | --- | --- | --- |
| HF-1, 2026-12-31 | A wall under a floor or roof whose framing isn't settled is `manual`, with what may load it | The middle wall of a house was offered as non-bearing, ready to apply, when its floor couldn't be framed or wasn't asked about. Rejected: calling every such wall bearing, which frames closets with headers they don't need | Walls proposed alone, before floors, mostly come back `manual` | Proposed | - |
| HF-2, 2026-12-31 | The engineer's word settles it: `bearing` names a wall, and `include` stores it as `others` says | They may know what the model doesn't | A wall can still be stored as non-bearing, by a choice made for that wall | Proposed | - |
| HF-3, 2026-12-31 | A beam that carries framing loads the walls it ends on, unless a post stands there. A beam ending on a beam passes it on | Only walls that joists touch were found | End walls under a beam are bearing | Proposed | Beam seats are modeled |
| HF-4, 2026-12-31 | A wall said to be bearing makes the wall below it bearing | The load is taken as real, so it goes on down | - | Proposed | - |

"Under" means the wall's top is within 600 mm below the floor's top, or the roof's underside at some point along the wall. The check clips the full wall line to each footprint or roof face, so a narrow crossing between the ends counts. Incomplete steel and wood framing both leave support unresolved. That is the depth `transfer-from-model.ts` already uses for a floor.

## What was compared

`house-framing.test.ts` runs each case on a two-storey box: walls alone, a span no joist can make, one level only, a floor framed first, a beam on two walls, and the same beam on a post. The answers were set by reading the box, not by a second program.

Not covered: ceiling joists and trusses that nobody has modeled, and a beam's end that meets nothing.

Engineering review status: none recorded.
