# Source-reviewed project publication metadata

Client correspondence address, physical site, official project contact, contract identifier and drawing project code are separate facts. The registry does not assume that a contract identifier belongs in the title block or that a client's postal address is the job site.

Use the `publication-metadata-review` example or Showcase G-704 to try the workflow. A script declares `organization` reads and calls `documents.previewPublicationMetadata` with its proposed facts and, optionally, the number and name for a fresh drawing draft. Each fact gives a source document ID, revision, SHA-256 and exact page or record. These are provenance supplied by the caller, not proof that the host retrieved the document.

- A confirmed value has an explicit review reference and permitted use. Registry-only values stay in the model's evidence registry and never fill this draft. Values explicitly confirmed for draft paper can be used in their matching title-block field.
- An unconfirmed entry can flag an alias to another field. The alias is not followed. Unconfirmed and masked entries record the review state and source but do not retain their candidate values.
- A missing or unconfirmed field prints `NOT CONFIRMED` in the draft's mapped fields instead of taking an earlier title-block default. A mask or registry-only value prints `WITHHELD`. This is a publication rule, not new access control over the model's actual registry.

The preview writes nothing. To stage the changes, pass that review's digest and unchanged input to `documents.stagePublicationMetadata`, then use ordinary script approval to save the resulting native edit. The authority rechecks the revision, source pins and draft target in the transaction. It keeps publication evidence out of shared title-block defaults. It does not update existing sheets, issue a set or modify stored PDFs. A new review can prepare a fresh successor draft while preserving earlier artifacts.
