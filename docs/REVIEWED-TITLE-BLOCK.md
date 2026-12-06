# Reviewed title-block bindings

Use separate project and contract identifiers. The project number identifies the drawing project. The contract number identifies the agreement and does not replace the project number. A reviewed profile has both values, a project name, the SHA-256 reference of the chosen metadata source, and explicit signature-field assignments for each relevant sheet discipline. A profile is a local operator assertion, not a certificate, permission grant or automatic update of other files.

`documents.bindReviewedTitleBlock` can set those three identifiers on a selected unissued native sheet, cover or index. Run it through the ordinary script preview and apply flow. It refuses to modify a sheet with a revision record, a discipline without an exact reviewed assignment, or a library title block with no sheet-data slot. It does not populate any signature, seal, checker name or engineer name. The Showcase G-025 plate and the `reviewed-title-block` example use synthetic identifiers.

For an existing received or stamped PDF, run the **read-only** local comparison. This never updates that PDF. The `original.pdf` argument is the actual file and the request provides its exact `sha256:` digest. The following example illustrates the request shape. Replace both digests before using it.

```json
{
  "profile": {
    "status": "reviewed",
    "source": { "id": "reviewed-metadata", "digest": "sha256:0000000000000000000000000000000000000000000000000000000000000000" },
    "projectName": "Synthetic design",
    "projectNumber": { "kind": "project_number", "value": "P-SYN-125" },
    "contractNumber": { "kind": "contract_number", "value": "AG-SYN-462" },
    "disciplines": [
      { "discipline": "general", "signatures": [
        { "field": "engineer_name", "expectation": "not_applicable", "reason": "Administrative cover only" }
      ] },
      { "discipline": "mechanical", "signatures": [
        { "field": "engineer_name", "expectation": "required" },
        { "field": "seal_statement", "expectation": "required" }
      ] }
    ]
  },
  "discipline": "general",
  "pdf": { "id": "author-cover", "origin": "received_pdf", "digest": "sha256:0000000000000000000000000000000000000000000000000000000000000000", "page": 1 },
  "regions": [
    { "field": "project_name", "region": { "left": 0.8, "top": 0.20, "right": 0.98, "bottom": 0.24 } },
    { "field": "project_number", "region": { "left": 0.8, "top": 0.25, "right": 0.98, "bottom": 0.29 } },
    { "field": "contract_number", "region": { "left": 0.8, "top": 0.30, "right": 0.98, "bottom": 0.34 } },
    { "field": "engineer_name", "region": { "left": 0.8, "top": 0.35, "right": 0.98, "bottom": 0.39 } }
  ]
}
```

```sh
mutiny title-block-review original.pdf --expect review.json
```

Each region is a non-overlapping value cell in fractions from the visible page's top left. Select values, not the label next to a value. The comparison reports matches, mismatches and unobserved cells for the named fields. A visually absent signature needs human review. The command can tell when a selected cell has no **selectable text** or contains a placeholder, not whether a handwritten signature, image, stamp or digital signature exists or is valid. PDFs with no selectable text, including wholly scanned pages, require separate manual review. The `stamped_pdf` tag records the operator's classification, not authentication. Omitted cells do not count as a blank-field exception.
