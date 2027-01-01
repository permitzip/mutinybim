# Decisions: holes in engineered wood

How a maker's hole rows are judged. The code is in `packages/bim-pack-structural/src/framing-cuts/hole-rules.ts` and `hole-rules-from-catalog.ts`. Issue: vibhanshu-mishra/mutinybim#211. The NDS gives no equation for these holes, so the tool applies only limits somebody stated.

| ID, date | Decision | Why, and what was rejected | Consequence | Status | Reopen when |
| --- | --- | --- | --- | --- | --- |
| EH-1, 2026-12-31 | A row keeps the longest span it holds for | Rows are matched by label, and joists of one label come in many lengths. A row picked for a 16 ft joist passed a hole in a 20 ft one | Holes in longer joists fail on that row | Proposed | - |
| EH-2, 2026-12-31 | The span is center to center of the bearings. With no support known, the member's whole length stands for it | It is never less than the clear span some makers use. Rejected: the length alone, which fails a joist at its limit by a bearing | - | Proposed | A maker measures it longer |
| EH-3, 2026-12-31 | A row copied from a catalog carries the record's digest. If the record has changed or is gone, no hole passes on it | A new revision may allow less. Rejected: a warning beside a pass | The rows have to be copied again after a revision, even one that changes no hole | Proposed | A digest of the hole table alone is wanted |
| EH-4, 2026-12-31 | The product's limits, and a record nobody compared with its document, are given as notes | They can't be measured here | - | Proposed | - |
| EH-5, 2027-01-01 | In a joist that runs over a support, or past its last one, only a row stated to hold there is used (`holds_for`) | Moments and shears differ there, and a chart for simple spans says nothing about it. Rejected: using the simple span row from the nearest support, and refusing every such hole, which hid rows some makers do give | Old rows behave as before: insufficient | Proposed | A catalog record says which joists its table covers |
| EH-6, 2027-01-01 | There the distance is from the nearest face of any support, and the longest span is held to the row's limit | The worst of each. A hole over a support is no distance from it | - | Proposed | A maker measures from the point of zero moment |
| EH-7, 2027-01-01 | A row limited to a share of the span isn't used in such a joist | The share is of a simple span | Insufficient | Proposed | - |

## What was compared

`wood-products.test.ts` tries a joist at 18 ft center to center (219.5 in. of joist on 3.5 in. bearings) and one half an inch longer. `wood-service-contacts.test.ts` puts a pipe through a framed floor, then revises the catalog. For EH-5 to EH-7, `wood-products.test.ts` puts a hole a twentieth of an inch either side of each limit in a joist on three supports with an overhang, and `wood-service-contacts.test.ts` runs three pipes through a framed floor that cantilevers. All values are made up. No maker's table was read.

Not covered: a maker's least distance to the free end, and rafters. Their holes past a support stay insufficient.

Engineering review status: none recorded.
