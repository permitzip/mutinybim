/** @jest-environment node */
import type { IntakeProposal } from "@permitzip/bim-kernel/intake";
import { previewRows } from "../src/models/intake";

const prefix = "A".repeat(40);

function previewMark(mark: string) {
  const proposal: IntakeProposal = {
    source: { kind: "document", name: "synthetic-schedule.pdf" },
    columns: [{ index: 0, heading: "Mark", field: "mark" }],
    rows: [{
      key: "p0r1", page: 0, sure: true, values: { mark },
      cells: [{ column: 0, heading: "Mark", field: "mark", text: mark, value: mark, confidence: 0.99, sure: true }],
    }],
    threshold: 0.8, notes: [],
  };
  return previewRows(proposal).rows[0];
}

it("keeps a high-confidence 40-character mark selected without warning", () => {
  expect(previewMark(prefix)).toMatchObject({ mark: prefix, ticked: true, check_this: [] });
});

it.each(["-EAST", "-WEST"])("asks for review before a long mark loses its %s suffix", (suffix) => {
  const original = prefix + suffix;
  const row = previewMark(original);
  expect(row?.page).toBe(1);
  expect({ ticked: row?.ticked, showsOriginal: row?.check_this.some((message) => message.includes(original)) })
    .toEqual({ ticked: false, showsOriginal: true });
});
