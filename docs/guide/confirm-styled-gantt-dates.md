# Confirm dates in an exact styled Gantt workbook

Run the existing intake first with a layout choosing one sheet, timeline range,
label column, header row, weekly or monthly periods, and the fill legend.

    mutiny schedule gantt program.xlsx --layout layout.json --evidence cells.json --out initial-review.json

A formula header (even if it has a cached result) and a merged header do not
provide independently readable dates. Their timeline bars remain unknown.
After a reviewer checks the missing dates, add this optional **confirmedDates**
object to the layout JSON. Replace the illustrative digest with the exact
**workbookSha256** in the initial report. Use the same sheet and period.

    "confirmedDates": {
      "workbookSha256": "sha256:0000000000000000000000000000000000000000000000000000000000000000",
      "sheet": "Program",
      "period": "week",
      "headers": [
        { "header": "C2", "start": "2026-01-12", "reviewRef": "program-axis-review-02" }
      ]
    }

Re-run intake with a new report filename. Only named, previously unreadable
header cells can be given dates. This does not fill adjacent cells, reinterpret
the shade of a bar, make a merged body cell readable, or override a date the
workbook already provides. The normal spacing checks can still report
conflicting dates. Revise the workbook and the old confirmations are rejected.

Bars now show whether their date was read directly or explicitly confirmed.
The result preserves the original evidence and the supplied review reference.
A reference is not an authenticated signature. The command does not change the
workbook, add tasks, or infer construction progress. Its retained JSON can also
be reopened by the existing script API.
