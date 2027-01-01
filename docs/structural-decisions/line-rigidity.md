# Decisions: the stiffness of a shear wall line, and the floor between stories

The choices behind `rigidity` on a line of `structural.lateralSystem`, and the
overturning handed down through a floor. Issue: vibhanshu-mishra/mutinybim#38
(its wood part).

| ID, date | Decision | Why, and what was rejected | Consequence | Status | Reopen when |
| --- | --- | --- | --- | --- | --- |
| LR-1, 2026-12-31 | The engineer states a line's relative stiffness, on any one scale | Counted length is a poor stand-in where walls differ in panel, nailing or openings. Rejected: working it out from the deflection equation, which depends on the force itself | Without it, a line is still as stiff as its counted length | Proposed | The deflection is solved together with the forces |
| LR-2, 2026-12-31 | All lines of a diaphragm state it, or none | A length in feet can't be compared with a stated number. Rejected: filling the gaps with lengths | A script that states some is refused. A stored system like that has an error | Proposed | - |
| LR-3, 2026-12-31 | The stated number stays when a wall piece stops counting | It is the engineer's. Rejected: scaling it down in silence | The review goes stale when the framing or the number changes | Proposed | - |
| LR-4, 2026-12-31 | A story's shear goes in at its deck, over the top of the walls that take it | Left out, hold-downs under an upper story are 3 to 5 percent low in the sample houses. The roof uplift check already added this for itself (UPL-16). Rejected: leaving two reports that differ | The lateral system does it, and the uplift check reads it from there. The uplift report keeps its numbers. Lateral force reviews from before this change need a fresh look where a deck adds depth | Proposed | - |

## What was compared

- The issue's own example: stiffness 1 and 3, 20 ft apart, 40 kip midway gives 20 kip each.
- A 24 ft square house with stiffness 1 and 3 along the load, and 1 for each line across it: 9,600, 14,400 and 2,400 lb.
- Two stories of one wall as a single free body, with the floor's depth in it.
- The roof uplift check's forces at the chords, which are the same as when it added the depth itself.

All are hand arithmetic by the author of the code. Steel and concrete lateral
systems aren't covered.

Engineering review status: none recorded.
