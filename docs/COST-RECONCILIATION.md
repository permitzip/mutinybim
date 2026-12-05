# Compare a budget with its detailed estimate

Run the synthetic worked example with `npm run example -- budget-reconciliation`. It prints the reconciled report and saves no model. An assistant can load it with `bim_script_reference({ example: "budget-reconciliation" })` and run it with the existing script tool. There are no edits to apply.

In the Showcase project (`npm run demo`), open General sheet **G-901, Budget and estimate review**. It shows standings and exact source rows derived by the same comparison, without publishing any amounts on the sheet. Use the script example for a full synthetic report.

Prepare structured records for the two reports. Keep the approved original and the detailed export intact. Each structured record defines its own `id`, `revision`, `kind`, a common `scope`, and `lines`. Use `approved_budget` for the budget and `detail_estimate` for the estimate. The two scopes must explicitly agree on `projectId`, `scopeId`, `basis` and `currency`. Use the same amount basis, for example direct costs before tax and before contingency. The role of each report is separate from that common basis.

For each additive line, supply a stable `category` and `line` key, a precise original `sourceLine` such as `Budget!B12:F12`, and an amount in whole currency minor units. One approved budget line can match many detailed object rows. Include their exact source rows and any available native `objectIds`. Don't pass spreadsheet subtotals as leaves or match two scopes by similar labels. This workflow does not parse a spreadsheet, verify that a named object still has the same geometry, or fetch prices from a model.

Retain the digest of each structured source when you make the copy. `cost.reportDigest(report)` returns SHA-256 over the canonical structured content. It does not prove a PDF or spreadsheet was approved, and doesn't authenticate a signer. The caller must be allowed to read both sources and supply the approved copy. When comparing later, give `cost.reconcile` the structured inputs and their separately retained digests. A different amount, source reference, or revision does not match the pin.

Choose an explicit `roundingTolerance` in the same currency. For USD, `minor: 1` is one cent. Use zero if even one cent should be treated as a disagreement. A nonzero difference inside this threshold is `within_rounding`, which does not establish that rounding caused it. `material_difference` means the estimate minus budget exceeds the tolerance in either direction. A missing side has no delta, even when the amount on the other side is zero.

Categories and the overall row show available amounts. If any constituent line is missing, their net status is `incomplete` and no delta is reported. Even when the net matches, check `materialLines` for offsetting line disagreements. No currency is converted. Reconciliation does not store money in the model, update a price book, approve either report, or send a report anywhere by itself. Use the script only with inputs and on a host you are authorized to review.

The script tool limits how much a run may print. For larger inputs, report the overall rollup and one category's source rows at a time instead of printing the entire result with `ctx.report`.
