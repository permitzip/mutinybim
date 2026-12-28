// SPDX-License-Identifier: Apache-2.0
import { referenceDistribution } from "../../bim-kernel/__tests__/fixtures/electrical-building";
import { ELECTRICAL_SCRIPT_READS } from "../src/script-reads";
import type { ConductorSet } from "@permitzip/bim-kernel";

function fixture(ratingA: number, conductors?: ConductorSet) {
  const b = referenceDistribution();
  b.place("outlet", "receptacle", { voltage: 120, load_va: 180 });
  b.ok({ type: "create_service_link", linkId: "branch", sourceId: "l1", positions: [1],
    members: [{ elementId: "outlet" }], electrical: { ratingA, ...(conductors ? { conductors } : {}) } });
  const read = ELECTRICAL_SCRIPT_READS.find(row => row.id === "electrical.branch_wire");
  if (!read) throw new Error("Missing electrical.branch_wire");
  return (phaseSize: string, necEdition?: string, linkId = "branch") => read.run(b.head, { linkId, phaseSize, necEdition });
}

test.each(["2020", "2023"])("NEC %s 250.122(B) uses circular mils, not the phase size as the ground", edition => {
  // 60 A copper, 60 C terminals. #4 to #2: 10,380 x 66,360 / 41,740 ≈ 16,503 cmil, rounded up to #8.
  expect(fixture(60)("2", edition)).toMatchObject({
    minimum: "4", tableGround: "10", conductors: { phaseSize: "2", groundSize: "8", material: "cu" },
  });
});

test("raises a stale ground and matching neutral while keeping larger independent choices", () => {
  const old = { sets: 1, phaseSize: "12", material: "cu", neutralSize: "12", groundSize: "12" } as const;
  expect(fixture(20, old)("10", "2020")).toMatchObject({ conductors: { neutralSize: "10", groundSize: "10" } });
  expect(fixture(20, { ...old, neutralSize: "6", groundSize: "8" })("10", "2020"))
    .toMatchObject({ conductors: { neutralSize: "6", groundSize: "8" } });
});

test("no invented code, undersized wire, feeder or parallel set", () => {
  const read = fixture(20);
  expect(read("10")).toMatchObject({ refused: expect.stringContaining("NEC edition") });
  expect(read("14", "2020")).toMatchObject({ refused: expect.stringContaining("smaller") });
  expect(read("10", "2020", "f-h1")).toMatchObject({ refused: expect.stringContaining("branch") });
  expect(fixture(20, { sets: 2, phaseSize: "1/0", material: "cu" })("2/0", "2023"))
    .toMatchObject({ refused: expect.stringContaining("parallel") });
});
