// SPDX-License-Identifier: Apache-2.0
import { thermal, type ScriptContext } from "../src";

const spec = { spaceId: "hall", caseId: "winter", start: 0, intervals: 2, substeps: 30, maxCellM: 1 };
const mesh = { originM: [1,2,3], dimensionsM: [4,3,3], counts: [4,3,3], cells: 36, blockMeshDict: "private" };
const read = jest.fn(() => ({ mesh }));
const ctx = { edit: jest.fn(), model: { revision: 4 }, read } as unknown as ScriptContext;

it("reuses the native mesh without returning executable inputs or approving a run", () => {
  const plan = thermal.planRoomExchange(ctx, spec);
  expect(read).toHaveBeenCalledWith("mechanical.room-mesh", { spaceId: "hall", maxCellM: 1, maxCells: 50000 });
  expect(plan).toMatchObject({ status: "review", spec, revision: 4, cells: 3600, counts: [16,15,15] });
  expect(JSON.stringify(plan)).not.toContain("private");
});

it("preserves shell refusals and rejects excessive or malformed requests", () => {
  const invalid = { edit: jest.fn(), read: () => ({ refused: "Open wall" }) } as unknown as ScriptContext;
  expect(thermal.planRoomExchange(invalid, spec)).toEqual({ refused: "Open wall" });
  for (const bad of [{ start: -1 }, { intervals: 49 }, { substeps: 0.5 }, { caseId: "" }, { maxCellM: NaN }]) {
    expect(thermal.planRoomExchange(ctx, { ...spec, ...bad })).toHaveProperty("refused");
  }
  read.mockReturnValueOnce({ mesh: { ...mesh, counts: [25,25,25] } });
  expect(thermal.planRoomExchange(ctx, spec)).toHaveProperty("refused");
  const extra = { ...spec, approved: true };
  expect(() => thermal.planRoomExchange(ctx, extra)).toThrow(/approved/);
});
