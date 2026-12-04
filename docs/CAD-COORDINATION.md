# Review a local drawing revision

The local coordination workflow keeps the signed or otherwise authoritative
source files with their authors. A DXF and its matching PDF are a linked pair,
not an editable BIM conversion. Export DWG to DXF with a separately approved
converter. This workflow does not write DWG or resolve references by opening
an arbitrary path in a drawing.

## Intake and the shared frame

Run the standalone editor with `BIM_DEV_PINNED_DRAWINGS_DIR` set to a private
local folder. The option is available only in the in-process loopback demo.
Open a level plan, choose **Spaces → Add drawing**, and put in the matching
DXF, PDF page, shared document ID and revision. Optional referenced drawing
bytes must be selected by the operator. Supply declared paths in file order
if the references live in different folders under the same name.

Give corresponding control points in both drawing formats and the shared
frame, a tolerance, and a vertical datum. Inspect the residuals, linked layers
and reference-coverage notices. Failed residuals are not accepted. DXF
geometry comes from supported model-space vectors. A reference can be pinned
without having its geometry compared. PDF preview shows supported vectors
from the selected page, not a reconstruction of every printed object.

Use **Approve and place both** for the current drawing pair. Use **Save for
revision review** for the proposed next pair. Saving is explicit and writes
the accepted coordinate sidecars, not a model change. Existing pinned
calibration cannot be silently edited in place.

## Review and replace, without editing the author files

Use a saved native model file and the drawing artifacts from the local
store. The UI lists the long receipt and coordinate IDs after saving. A
`drawing:<digest>` receipt is stored as `drawing-<digest>.json`, with its
original bytes. A `drawing-setup:<digest>` setup is stored as
`setup-<digest>.json`. Keep both pairs and their source files.

```text
mutiny cad coord init review.cad.json --model original.model.json --stored-drawing R01-DXF.json --coordinates R01-DXF-setup.json --pdf-drawing R01-PDF.json --pdf-coordinates R01-PDF-setup.json --underlay cad-v1 --pdf-underlay pdf-v1
mutiny cad coord review review.cad.json --stored-drawing R02-DXF.json --coordinates R02-DXF-setup.json --pdf-drawing R02-PDF.json --pdf-coordinates R02-PDF-setup.json --grid-mm 0.1 --targets targets.json --json
mutiny cad coord replace review.cad.json --accept <approvalId> --by <reviewer> --note <reason> --underlay cad-v2 --pdf-underlay pdf-v2
mutiny cad coord status review.cad.json --json
mutiny cad coord schedule review.cad.json --out openings.json
mutiny cad coord model review.cad.json --out accepted.model.json
```

In the example, `R01-DXF.json` and the other short names stand for the exact
files from the local store. The optional target file is an array of native
element IDs and roles (`structural` or `installation`). A target can name
reviewed drawing feature IDs and a `min`/`max` envelope in model millimetres.
Intersections are candidate impacts, not a clash certification.

The preview names affected findings and accepted opening rows that would
leave the schedule. It does not change current standings or schedule rows.
Use the `approvalId`, not the component drawing's diff ID, after the
reviewer sees the suggested changes. A register edit after this review
requires a new review. Both original files and their
accepted coordinate evidence are checked again. One native revision places
the new pair and hides the old one. The local project retains both prior
underlays and the decision history. It never writes the original model input.

Use `track`, `decide`, and `reopen` to keep a location, owner, discipline
and exact inputs for each issue or opening. The schedule omits open,
rejected and stale issues, including when a drawing or native contributor
is superseded. `cad coord help` shows the exact arguments.

## Next steps

- Choose sheets and exact revised sources in a [local discipline handoff](COORDINATION-HANDOFF.md).
- Open the current and prior saved frames in [coordination playback](COORDINATION-PLAYBACK.md).
- See sheet **Q-208** in Showcase. Ask `bim_script_reference` for `coordination-review`,
  `documents.reviewDrawingBasis`, or `documents.reviewDrawingChange` to try
  the script side. Those helpers report on supplied evidence. They do not
  substitute for the host's approval, file access or publication controls.
