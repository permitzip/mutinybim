// SPDX-License-Identifier: Apache-2.0
import { projectRoomField, roomFieldGrid } from "../src/room-field";

const field = {
  modelId:"m", revision:1, spaceId:"s", caseId:"c", originM:[5,-2,1],
  widths:[[1,1],[1],[1]], activeCells:[0,1], footprintM:[[0,0],[2,0],[1,1],[0,1]],
  frames:[1,2].map(endS=>({ endS, temperaturesK:[280,300], velocitiesMps:[[0,0,0],[0,1,0]] })),
};

it("locates vectors at the clipped cell centroid and filters probes in the missing half", () => {
  const value = projectRoomField({ ...field, occupied:[{id:"inside",positionM:[6.1,-1.75,1.2]}] });
  const grid = roomFieldGrid(value);
  expect(grid.probes[0]?.cell).toBe(1);
  const first = value.frames[0];
  if (!first) throw Error("Missing frame");
  const arrow = grid.arrows(first,true)[1];
  expect(arrow?.centerMm[0]).toBeCloseTo(6000+1000/3);
  expect(arrow?.centerMm[1]).toBeCloseTo(-2000+1000/3);
  expect(() => projectRoomField({ ...field, occupied:[{id:"outside",positionM:[6.9,-1.75,1.2]}] })).toThrow(/angled room/);
  expect(() => projectRoomField({ ...field, footprintM:[[0,0],[1,0],[1,1],[0,1]] })).toThrow(/outside/);
  expect(() => projectRoomField({ ...field, activeCells:undefined })).toThrow(/outline/);
});
