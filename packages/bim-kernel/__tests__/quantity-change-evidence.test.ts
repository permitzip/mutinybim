import { deltaDigest, quantityDeltasBetween } from "../src";
import { FT, openingRecord, threeOffices } from "./q7-fixtures";

describe("quantity change evidence", () => {
  it("explains a hosted door's effect on its unchanged wall and reconciles every contributor", () => {
    const before = threeOffices().elements;
    const door = openingRecord("D-evidence", "W-11", "door", 3 * FT, 7 * FT);
    const after = { ...before, [door.id]: door };
    const plain = quantityDeltasBetween(before, after, [door.id], { all: true });
    const rows = quantityDeltasBetween(before, after, [door.id], { all: true, explain: true });
    expect(deltaDigest(rows)).toBe(deltaDigest(plain));
    const wall = rows.find((r) => r.measure === "qto.area_net");
    const c = wall?.contributors?.find((r) => r.elementId === "W-11");
    expect(c).toMatchObject({ existsBefore: true, existsAfter: true, changedHostedIds: [door.id] });
    expect(c!.after - c!.before).toBeCloseTo(-21 * FT * FT / 1e6);
    for (const row of rows) expect(row.contributors!.reduce((sum, item) => sum + item.after - item.before, 0)).toBeCloseTo(row.delta);
    expect(plain.every((r) => !("contributors" in r))).toBe(true);
  });

  it("does not confuse a removed element with one whose amount decreased", () => {
    const base = threeOffices().elements;
    const door = openingRecord("D-evidence", "W-11", "door", 3 * FT, 7 * FT);
    const rows = quantityDeltasBetween({ ...base, [door.id]: door }, base, [door.id], { explain: true });
    expect(rows.flatMap((r) => r.contributors ?? [])).toContainEqual(
      { elementId: door.id, before: 1, after: 0, existsBefore: true, existsAfter: false, changedHostedIds: [] },
    );
  });
});
