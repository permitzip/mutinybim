"""Independent readback for quantity-package.ts, using openpyxl and PyMuPDF."""
import hashlib
import io
import json
import math
import sys
import zipfile

import fitz
import openpyxl


archive, span_arg = sys.argv[1:]
span = float(span_arg)
net_face = span * 3 - 0.9 * 2.1
with zipfile.ZipFile(archive) as packed:
    receipt = json.loads(packed.read("receipt.json"))
    report = json.loads(packed.read("report.json"))
    assert receipt["identity"] == report["identity"], "Both records must name the same snapshot"
    assert {row["name"] for row in receipt["outputs"]} == {"quantities.xlsx", "drawing.pdf", "report.json"}
    for row in receipt["outputs"]:
        data = packed.read(row["name"])
        assert len(data) == row["length"] and hashlib.sha256(data).hexdigest() == row["sha256"], row["name"]
    scope = report["scope"]
    assert scope["sheetNumber"] == "Q-101" and scope["measuredElementsOutsideSchedule"] == 2
    assert scope["referenceMeasurementsExcluded"] == 1 and not scope["scheduledButUnmeasuredIds"]
    with io.BytesIO(packed.read("quantities.xlsx")) as binary:
        book = openpyxl.load_workbook(binary, read_only=True, data_only=False)
        try:
            snapshot = dict(book["Snapshot"].values)
            assert snapshot["Model"] == receipt["identity"]["modelId"]
            assert snapshot["Revision"] == receipt["identity"]["revision"]
            assert snapshot["Snapshot SHA-256"] == receipt["identity"]["snapshotSha256"]
            printed = [list(row) for row in book["As printed"].values]
            assert printed == report["printedSchedule"]["cells"]
            assert printed[-1] == ["GRAND TOTAL", f"{span:.3f} m", f"{net_face:.3f} m²"], printed
            native = {row[6]: (row[8], row[9]) for row in list(book["Native quantities"].values)[1:]}
            assert set(native) == {"qto.length", "qto.area_net"}
            entry = {line["measure"]: (line["unit"], line["value"]) for line in report["lines"]}
            assert native == entry
            for key, unit, expected in (("qto.length", "m", span), ("qto.area_net", "m2", net_face)):
                assert native[key][0] == unit and math.isclose(native[key][1], expected, rel_tol=1e-10)
            contributors = list(book["Contributors"].values)[1:]
            assert len(contributors) == 2 and {row[1] for row in contributors} == set(scope["measuredElementIds"])
        finally:
            book.close()
    with fitz.open(stream=packed.read("drawing.pdf"), filetype="pdf") as drawing:
        assert drawing.page_count == 1
        assert receipt["identity"]["snapshotSha256"] in drawing.metadata["keywords"]
        page = drawing[0]
        text = page.get_text()
        assert "LEVEL 1 PLAN" in text and "Q-101" in text and "NOT ISSUED" in text
        assert page.get_drawings(), "The plan and schedule must render vector geometry"
        schedule_start = text.index(report["printedSchedule"]["heading"])
        schedule_end = text.index("PROJECT", schedule_start)
        schedule_tokens = " ".join(text[schedule_start:schedule_end].split())
        on_paper = " ".join(" ".join(cell.split()) for row in printed for cell in row if cell)
        assert on_paper in schedule_tokens, schedule_tokens
print(f"Verified XLSX and vector PDF against measured wall: {span:.3f} m, net {net_face:.3f} m2. All receipt hashes match.")
