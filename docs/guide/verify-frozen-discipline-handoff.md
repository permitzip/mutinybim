# Reopen a frozen discipline handoff

Use this local check after the audience and exact drawing files have been
reviewed. It independently repeats the audience check against the retained PDFs
and binds separate discipline reviews into one reproducible receipt. It does not
copy, issue, email, or grant access to any file.

1. Run `mutiny audience-preflight` separately for each discipline with the same
   audience and rules. Retain each clean report's `digest` and every PDF's
   declared `sha256`. Keep the actual PDFs and rules used for the reviews.
2. Freeze the reviewed list in a JSON manifest. Each discipline and PDF has a
   distinct opaque ID. No file paths or sensitive document text go in the
   manifest. Have the reviewer retain the SHA-256 of those exact manifest bytes
   separately, as `sha256:<lowercase hex>`.
3. Give the verifier the exact approved manifest hash and explicit PDF files.
   The command does not look up any files named by the manifest.

```json
{
  "schema": "frozen-discipline-handoff/v1",
  "audience": "submission",
  "disciplines": [
    {
      "id": "architecture",
      "reviewedPreflightDigest": "sha256:<architecture preflight digest>",
      "pdfs": [{ "id": "A-101", "sha256": "sha256:<original PDF digest>" }]
    },
    {
      "id": "structure",
      "reviewedPreflightDigest": "sha256:<structure preflight digest>",
      "pdfs": [{ "id": "S-101", "sha256": "sha256:<original PDF digest>" }]
    }
  ]
}
```

```sh
mutiny handoff verify handoff.json --approval "$APPROVED_HANDOFF_DIGEST" \
  --rules rules.json A-101 retained-architecture.pdf S-101 retained-structure.pdf --json
```

Changing the audience, approved manifest, PDF bytes, file order within a
discipline, or reviewed policy does not carry the old review forward. Leaving
out a selected PDF or supplying an extra one is an error. A relocated
byte-identical PDF is fine.

The receipt says `verified_not_delivered`. It rechecks only the supported
surfaces of the selected PDFs under the given rules. It does not validate the
reviewer's identity, read an unrelated source model, prove the content of
unsupported PDF surfaces, or substitute for an audience approval.
