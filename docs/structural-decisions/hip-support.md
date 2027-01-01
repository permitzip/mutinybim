# Decisions: hips and valleys on a ridge board

What holds up the top of a hip or valley, and where its load goes. The code is in `packages/bim-pack-structural/src/gravity-transfer/`. Issue: vibhanshu-mishra/mutinybim#208.

| ID, date | Decision | Why, and what was rejected | Consequence | Status | Reopen when |
| --- | --- | --- | --- | --- | --- |
| HS-1, 2026-12-31 | A hip on a ridge board still puts all its load on its low end, and the path now says what a support at its top would take | A ridge board holds nothing up. The load balances only if the corner is tied against the push, which nothing said. Rejected: sending part of the load to the ridge, where there is nothing to take it | A warning on every such roof until a brace, a ridge beam or a corner design is stated | Proposed | The thrust at a tied corner is worked out here |
| HS-2, 2026-12-31 | The engineer states the brace: which hip, and the wall, beam or column it stands on | Rejected: finding a wall under the ridge. A partition there may not bear on anything | The hip is then a beam on two supports, and can be designed from the path | Proposed | - |
| HS-3, 2026-12-31 | A brace that stands to the side of the hip's top is reported, and is an error where it lies flatter than 45 degrees | It pushes the ridge and the wall sideways, and this path carries only vertical load. The angle is IRC R802.4.5's limit for a purlin's brace, used here as a guide | The push has to be worked out elsewhere | Proposed | Braces are designed here |

A named brace has to land on the finite support in the same structure and phase. Its bottom must lie below the top of the hip. The angle is measured from the actual seat, including the slope of a carrying beam. A missing, ambiguous or misplaced seat leaves the path open.

The sections are IRC 2021 R802.4.3 (hips and valleys) and R802.4.5 (purlins), cited from memory of the published code and not compared with a licensed copy.

## What was compared

| Check | Where | Expected, worked by hand | Tolerance |
| --- | --- | --- | --- |
| Load at a hip's top | `gravity-transfer-model`, "says what the top of a hip" | A 10 ft square corner at 10 psf: 500 lb on the hip, growing evenly from the corner, so 333 lb at the top | 290 to 375 lb, for jacks at 24 in. |
| Balance with braces | Same | 6,000 lb on the roof, all at the walls | 0.01 lb left over |
| Leaning brace | "reports a hip brace that leans" | 5 ft of rise with 2 ft and 7 ft to the side | One warns, one is an error |

The path reports dead load and uplift separately. When a brace takes uplift, verify that both ends can hold tension. The load path does not size the fastenings.

Engineering review status: none recorded.
