# Declared deliverables by phase and discipline

Use `documents.deliverableMatrix(ctx, template, evidence)` to inspect what a phase and discipline are expected to hand over. In Showcase, open General sheet **G-902, Permit deliverable checklist**. Run `npm run example -- deliverable-matrix` or fetch `bim_script_reference({ example: "deliverable-matrix" })` to try the synthetic matrix. The example optionally creates a display sheet. The matrix itself does not edit the model, issue a file, or approve any package.

A versioned template contains rules with phase IDs, discipline IDs, and deliverable requirements. Each rule expands across its listed phases and disciplines. Use the same stable IDs across projects when a template is reused. Each requirement names its own kind, label, and required standing. Duplicate generated rows fail rather than choosing an implicit precedence rule.

| Result | Meaning |
| --- | --- |
| Missing | No exact current receipt was supplied. A native sheet may exist without having arrived as a reviewed file. |
| Waived | This precise phase, discipline, and deliverable has a documented waiver. It does not carry forward to a different phase or excuse another discipline's row. |
| Received | A current receipt identifies the artifact, revision and complete SHA-256. |
| Reviewed | A supplied review record refers to the same current artifact. A revision or digest change leaves the prior review visible as stale instead. |
| Signed | A trusted host resolves an authorized approval of this exact model, template, row and artifact. The result names the signer and approval record. |

`documents.issuedDeliverableReceipt` accepts an existing drawing-set issue manifest and the digest you measured from its retained per-sheet PDF. It requires the exact model and sheet ID and refuses a different file or an older manifest that has no per-page fingerprint. Printing or issuing is not evidence that a person signed. Calculation, report and editable-file receipts can be supplied as exact artifact references from the host that owns those records.

Script inputs describe the template, receipts and recorded reviews. They do not authenticate a waiver author, verify a signer, or grant access to evidence. The script output says signatures were not checked. An integrating host may use `buildDeliverableMatrix` with its existing verified approval lookup. The callback must bind the result to the supplied model ID, template digest, phase, discipline, deliverable and artifact ID/revision/digest. An arbitrary `signed` flag is ignored. This change does not add a signer, a hosted approval endpoint, or an adapter for external handoff signatures.

Only rows that still need action appear in `outstanding`. Choose a required standing per rule rather than treating every received item as if it needed a signature. The matrix is a review aid and does not replace existing issue preflight, sharing rules, or the user's approval step.
