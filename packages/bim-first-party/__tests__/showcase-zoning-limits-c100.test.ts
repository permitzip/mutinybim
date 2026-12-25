/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { installFirstPartyAddOns } from "../src";
import { createShowcaseDemoModel } from "../src/seed";
import { ZONING_LIMIT_NOTE } from "../src/seed/showcase-zoning-limits";

installFirstPartyAddOns();

it("C-100 says where each zoning limit comes from, with the parcel's figures and with none", () => {
  const note = createShowcaseDemoModel().elements[ZONING_LIMIT_NOTE] as unknown as { note: { paragraphs: { runs: { text: string }[] }[] } };
  const lines = note.note.paragraphs.map((p) => p.runs.map((r) => r.text).join(""));
  expect(lines).toEqual(expect.arrayContaining(["MAXIMUM FAR 0.65: SET ON THE PARCEL.", "REQUIRED LOADING SPACES 1: SET ON THE PARCEL.", "MAXIMUM FAR 0.5: NOT SET, BUILT-IN VALUE."]));
  expect(lines.filter((l) => l.endsWith("SET ON THE PARCEL."))).toHaveLength(5);
  expect(lines.filter((l) => l.endsWith("NOT SET, BUILT-IN VALUE."))).toHaveLength(5);
});
