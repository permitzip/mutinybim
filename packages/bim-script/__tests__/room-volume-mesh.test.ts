// SPDX-License-Identifier: Apache-2.0
import { thermal, type ScriptContext } from "../src";

it("delegates to the full model read and does not accept operator commands", () => {
  const read = jest.fn(() => ({ refused:"Check the outline" }));
  const ctx = { read, edit:jest.fn() } as Partial<ScriptContext> as ScriptContext;
  const spec = { spaceId:"lab", maxCellM:0.2, maxCells:10000 };
  expect(thermal.roomVolumeMesh(ctx,spec)).toEqual({refused:"Check the outline"});
  expect(read).toHaveBeenCalledWith("mechanical.room-volume-mesh",spec);
  const untrusted = { ...spec, run:true };
  expect(() => thermal.roomVolumeMesh(ctx,untrusted)).toThrow(/run/);
  expect(read).toHaveBeenCalledTimes(1);
  expect(ctx.edit).not.toHaveBeenCalled();
});
