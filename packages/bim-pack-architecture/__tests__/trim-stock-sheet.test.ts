// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { asElementId } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { trimStockSheetSpec } from "../src";

beforeAll(() => installFirstPartyAddOns());

/** 5800 × 3800 inside. */
function office() {
  const m = twoLevels("trim-stock-sheet");
  const p = [[0, 0], [6000, 0], [6000, 4000], [0, 4000]] as const;
  p.forEach(([x, y], i) => {
    const [ex, ey] = p[(i + 1) % 4]!;
    m.ok({ type: "create_element", elementId: `w${i}`, kind: "wall", levelId: "L1", placement: { kind: "line", start: { x, y }, end: { x: ex, y: ey } }, size: { heightMm: 3000, thicknessMm: 200 } });
  });
  m.ok({ type: "place_space_in_walls", spaceId: "s", levelId: "L1", seed: { x: 3000, y: 2000 }, number: "101", name: "Office" });
  return m.head;
}
const model = office();
const GOOD = { baseboardHeightMm: 100, stockMm: "4800, 6000", kerfMm: 3 };
const spec = (options: Record<string, unknown>, subjectId: string | null = "s") => trimStockSheetSpec(model, { ...(subjectId ? { subjectId: asElementId(subjectId) } : {}), options });
const refused = (...args: Parameters<typeof spec>) => { const s = spec(...args); return "refused" in s ? s.refused : ""; };

describe("the trim block", () => {
  it("prints what to buy and what to cut", () => {
    const s = spec(GOOD);
    if ("refused" in s) throw new Error(s.refused);
    expect(s.title).toBe("Trim to buy and cut: 101");
    expect(s.sections?.map((x) => x.title)).toEqual(["Buy", "Cut the baseboard"]);
    // Two 5800s and two 3800s, one to a length.
    expect(s.sections?.[1]?.rows).toHaveLength(4);
    expect(s.sections?.[0]?.rows[0]?.at(-1)).toBe("yes");
    expect([...(s.reads ?? [])].sort()).toEqual(expect.arrayContaining(["s", "w0", "w1", "w2", "w3"]));
  });

  it("prints what it left out", () => {
    const s = spec({ ...GOOD, stockMm: 4800, spaceIds: "gone" });
    if ("refused" in s) throw new Error(s.refused);
    const why = s.sections?.at(-1)?.rows.map((r) => r[1]);
    expect(why?.[0]).toMatch(/gone is not in the model/);
    expect(why?.filter((w) => /longer than every length on offer/.test(w ?? ""))).toHaveLength(2);
    expect(s.inputs.find((i) => i.key === "left")).toMatchObject({ bind: { value: 3 } });
  });

  it("refuses in words", () => {
    expect(refused({ ...GOOD, waste: 1 })).toMatch(/waste is not an option/);
    expect(refused({ ...GOOD, kerfMm: "3" })).toMatch(/kerfMm must be a number/);
    expect(refused({ baseboardHeightMm: 100, stockMm: "4800" })).toMatch(/Give kerfMm/);
    expect(refused({ baseboardHeightMm: 100, kerfMm: 3, stockMm: "4800, long" })).toMatch(/Give stockMm/);
    expect(refused({ ...GOOD, spaceIds: 5 })).toMatch(/room ids with commas/);
    expect(refused(GOOD, null)).toMatch(/Place this block on a room/);
    expect(refused({ ...GOOD, crownHeightMm: 90 })).toMatch(/needs crownTopMm/);
    expect(refused({ stockMm: "4800", kerfMm: 3 })).toMatch(/baseboard height, a crown, or both/);
  });
});
