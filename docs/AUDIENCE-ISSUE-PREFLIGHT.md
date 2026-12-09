# Audience-specific issue preflight

Use this local review for the exact PDF, XLSX and plain UTF-8 output files selected for an issue. It does not choose which files belong in the issue, grant access, send files, or change a native issue or model. Review the final artifacts, not the underlying authoring model.

Create a local JSON request with the audience (`owner` or `submission`), a nonempty file inventory, and any literal phrases that should be blocked for particular audiences. Use opaque IDs that are safe to show in a report. A file path is resolved from the request and is not included in the receipt. Each digest begins with `sha256:` and is a SHA-256 of the entire original file.

```json
{
  "audience": "submission",
  "files": [
    {
      "id": "review-drawing",
      "kind": "pdf",
      "file": "synthetic-drawing.pdf",
      "sha256": "sha256:0000000000000000000000000000000000000000000000000000000000000000"
    }
  ],
  "rules": [
    {
      "id": "supplier-id-for-review",
      "category": "old_supplier_code",
      "phrase": "SYNTH-OLD-117",
      "audiences": ["submission"]
    }
  ]
}
```

Replace the example digest before running.

```sh
mutiny audience-preflight request.json
mutiny audience-preflight request.json --receipt <reviewed-digest> --out new-local-staging-dir
```

The check reports the artifact and exact observed line, page, PDF object, worksheet cell or archive part. It does not echo the original path, the matched text, attachment names or rule phrases. Staging requires the reviewed receipt, rereads the original files, and writes nothing when any known blocker, unreadable content or missing evidence remains. It creates new locally staged copies, not an issued package.

It recognises labelled private notes and prices, explicit client contact labels, obsolete supplier codes, placeholders, and configured literals. Use the private request to list important exact values that may be unlabelled. It inventories hidden and very hidden Excel worksheets and inspects supported cells and common document metadata. Nonempty author, subject and comparable contact metadata also needs review. Embedded files, unfamiliar workbook parts, PDF images and interactive or otherwise unsupported PDF surfaces block. A retained PDF stream that belongs neither to active page content nor to a supported page font also blocks, even when it does not appear on the visible page. The finding names the object, not its contents. It does not perform OCR, semantic data-loss prevention, or full inspection of arbitrary PDF graphics. Scanned, opaque, or inaccessible content needs a narrower source selection or human review. Reports describe observed supported surfaces, not secrecy guarantees.

Showcase G-023 and the `audience-issue-review` script demonstrate a blocked synthetic case. The script processes already supplied observations and does not attest that it inspected original bytes.
