# Compare two named saved wall revisions

Use the native sync client's `readSavedWallComparison` to make a bounded,
read-only receipt of one model's authored wall centrelines. The caller picks the
reference and observed saved-version IDs and the wall IDs. The helper resolves
those names through the same `version_list` used by Versions and asks the
authorized model server for `state_at` on those exact revisions. It never uses
the local draft or the live head's wall or site geometry for the comparison.

```ts
import { readSavedWallComparison } from "@permitzip/bim-sync";
import { measure } from "@permitzip/bim-units";

const receipt = await readSavedWallComparison(connectedClient, {
  modelId: "sample-model",
  referenceVersionId: designSavedVersionId,
  observedVersionId: observedSavedVersionId,
  wallIds: ["wall-north", "wall-old-vestibule"],
  tolerance: measure("length", 10, "mm"),
});
const reviewJson = JSON.stringify(receipt, null, 2);
```

The JSON names both saved version IDs and revision numbers, their shared site
basis, and field values and differences as typed lengths in canonical SI.
For a matched wall, it compares the stored start and end separately, plus the
plan centreline length. The supplied tolerance is inclusive and applies to
these three magnitudes only. It is not a construction or acceptance standard.

A wall is reference-only or observed-only only when the server explicitly
returns absence at the other saved revision. An omitted or unreadable record is
not absence, and a mismatched record ID, changed kind, or inconsistent record
version is not a match. Walls in the same location but with different IDs
remain two separate evidence rows. Matching IDs do not certify physical
identity or prove that an ID was never reused between the saved revisions.

Use two different registered revisions of the same model with matching authored
site origins, orientation, named projected CRS and horizontal and vertical
datums, projected units and grid scale. If either saved basis is missing or
differs, review stops. This workflow does not align surveys, reproject, compare
other models, measure IFC meshes, or certify field conditions. It compares only
the native wall IDs supplied and writes no model or file changes.
