// SPDX-License-Identifier: Apache-2.0
import { domainCounts, domainSpans, roomExchangeGrid } from "../src/airflow/room-exchange-grid";

it("bisects only unresolved interior plate spans and counts them before accepting a budget", () => {
  const cuts = [[0, 2], [0, 2], [0, 2]];
  const plates = [[[0.5, 1], [0.5, 1]], [[1, 1.5]], [[0, 0.5], [1.5, 2]]] as const;
  const openings = [[], [1.2]];
  const spans = domainSpans(cuts, 0.5, openings, plates);
  expect(spans[0]?.map(s => s.cells)).toEqual([1, 2, 2]);
  expect(spans[1]?.map(s => s.cells)).toEqual([2, 1, 1, 1]);
  expect(spans[2]?.map(s => s.cells)).toEqual([1, 2, 1]);
  expect(domainCounts(cuts, 0.5, openings, plates)).toEqual([5, 5, 4]);
  expect(domainCounts(cuts, 0.25, [], plates)).toEqual([8, 8, 8]);
  const large = [[0, 12], [0, 12], [0, 13]];
  expect(roomExchangeGrid([12,12,13], domainCounts(large, 0.5), 6)).toMatchObject({ cells: 49248 });
  expect(roomExchangeGrid([12,12,13], domainCounts(large, 0.5, [], [[[0.5, 1]]]), 6)).toHaveProperty("refused");
});

it("checks the same room at both refinements before starting either solver", () => {
  const dims = [0.001, 3, 100];
  expect(roomExchangeGrid(dims, [4, 3, 3], 0)).toEqual({ counts: [4, 3, 3], cells: 36 });
  expect(roomExchangeGrid(dims, [4, 3, 3], 4)).toEqual({ counts: [12, 11, 11], cells: 1452 });
  expect(roomExchangeGrid(dims, [4, 3, 3], 6)).toEqual({ counts: [16, 15, 15], cells: 3600 });
  expect(roomExchangeGrid(dims, [13, 28, 38], 6)).toMatchObject({ cells: 50000 });
  expect(roomExchangeGrid(dims, [13, 28, 39], 6)).toHaveProperty("refused");
});

it("refuses unsupported rooms, malformed counts and unrecognized refinements", () => {
  const valid = [3, 3, 3];
  for (const bad of [[3, 3], [3, 3, NaN], [3, 3, 0.00099], [3, 3, 100.001]]) {
    expect(roomExchangeGrid(bad, valid, 4)).toHaveProperty("refused");
  }
  for (const bad of [[3, 3], [3, 3, NaN], [3, 3, 1], [3, 3, 2.5]]) {
    expect(roomExchangeGrid(valid, bad, 4)).toHaveProperty("refused");
  }
  expect(roomExchangeGrid(valid, valid, 5)).toHaveProperty("refused");
});
