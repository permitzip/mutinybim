# Decisions: holes in engineered wood

How a maker's hole rows are judged. The code is in `packages/bim-pack-structural/src/framing-cuts/hole-rules.ts` and `hole-rules-from-catalog.ts`. Issue: vibhanshu-mishra/mutinybim#211. The NDS gives no equation for these holes, so the tool applies only limits somebody stated.

| ID, date | Decision | Why, and what was rejected | Consequence | Status | Reopen when |
| --- | --- | --- | --- | --- | --- |
| EH-1, 2026-12-31 | A row keeps the longest span it holds for | Rows are matched by label, and joists of one label come in many lengths. A row picked for a 16 ft joist passed a hole in a 20 ft one | Holes in longer joists fail on that row | Proposed | - |
| EH-2, 2026-12-31 | The span is center to center of the bearings. With no support known, the member's whole length stands for it | It is never less than the clear span some makers use. Rejected: the length alone, which fails a joist at its limit by a bearing | - | Proposed | A maker measures it longer |
| EH-3, 2026-12-31 | A row copied from a catalog carries the record's digest. If the record has changed or is gone, no hole passes on it | A new revision may allow less. Rejected: a warning beside a pass | The rows have to be copied again after a revision, even one that changes no hole | Proposed | A digest of the hole table alone is wanted |
| EH-4, 2026-12-31 | The product's limits, and a record nobody compared with its document, are given as notes | They can't be measured here | - | Proposed | - |

## What was compared

`wood-products.test.ts` tries a joist at 18 ft center to center (219.5 in. of joist on 3.5 in. bearings) and one half an inch longer. `wood-service-contacts.test.ts` puts a pipe through a framed floor, then revises the catalog. All values are made up. No maker's table was read.

Engineering review status: none recorded.
