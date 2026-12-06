# Check an external author PDF plot

The drawing-set print and issue commands keep receipts for files rendered from a native MutinyBIM model. The local `plot-receipt` command checks an external author's original PDF instead. It never renders a MutinyBIM sheet, changes an issue, or certifies that a drawing is correct.

Prepare a review file for one 1-based page. Supply paper width and height in the expected displayed orientation, with a dimensional tolerance. Pick a title-block rectangle using fractions from the visible page's top left. Specify the exact phrases used for the number, title and revision. Give the plot's intended scale and a known model distance between two unique printable control labels. The labels' PDF text baseline origins must be the agreed control positions. Do not select one printed scale caption as both anchors.

```json
{
  "page": 1,
  "sheetNumber": "A-124",
  "paper": { "widthMm": 841, "heightMm": 594 },
  "paperToleranceMm": 1,
  "titleBlock": {
    "region": { "left": 0.6, "top": 0.7, "right": 1, "bottom": 1 },
    "numberText": "A-124",
    "titleText": "SYNTHETIC LEVEL PLAN",
    "revisionText": "REV R2"
  },
  "scale": {
    "denominator": 100,
    "modelDistanceMm": 10000,
    "firstLabel": "PLOT CONTROL A",
    "secondLabel": "PLOT CONTROL B",
    "toleranceMm": 0.5
  }
}
```

```sh
mutiny plot-receipt author.pdf --expect review.json --out author-plot-receipt.json
```

The receipt pins the SHA-256 of the entire, unchanged input PDF and identifies the particular page. It reports both physical media size and visible crop size, exact title-block phrase observations, and the calculated and measured control distance. For a known 10 m at 1:100 the expected interval on paper is 100 mm. If the measured interval is 90 mm, it returns `needs_review` and exits with code 1 even if the PDF opens, its printed label says 1:100 and the paper remains A1. A smaller or cropped page also needs review. The optional JSON receipt is kept even when the page needs review.

The review only applies to the selected interval and title-block phrases. It does not infer a scale from a label, check other viewports, perform OCR, or establish that a graphic printed correctly on a physical printer. Missing or ambiguous text anchors do not count as a measurement. A plot with only raster images, CAD outlines, or nonextractable text needs manual review or new explicit control marks. The digest is a content identifier, not a signature or approval.

See G-024 in Showcase and request `bim_script_reference({ example: "external-plot-review" })`. The scripts compare supplied measurements only. The local command is what observes original PDF bytes.
