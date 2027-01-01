/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { trackConnection } from "../src/live-connections";

interface Session {
  readonly base: string;
  readonly modelId: string;
}

test("leaving Main keeps branch sessions available for revocation until the last one leaves", () => {
  const live = new Map<string, Set<Session>>();
  const main = { base: "a", modelId: "a" };
  const branch = { base: "a", modelId: "a~copy" };
  const leaveMain = trackConnection(live, main);
  const leaveBranch = trackConnection(live, branch);
  leaveMain();
  expect(live.get("a")).toEqual(new Set([branch]));
  leaveBranch();
  expect(live.size).toBe(0);
  const rejoined = trackConnection(live, { ...main });
  leaveMain();
  leaveBranch();
  expect(live.get("a")?.size).toBe(1);
  rejoined();
  expect(live.size).toBe(0);
});

test("disconnects do not visit other models or retain empty sets as projects turn over", () => {
  const live = new Map<string, Set<Session>>();
  const leaveOther = trackConnection(live, { base: "other", modelId: "other" });
  const other = live.get("other")!;
  const remove = jest.spyOn(other, "delete");
  const scan = jest.spyOn(live, "values");
  for (let i = 0; i < 1000; i++) {
    const base = "test-" + i;
    trackConnection(live, { base, modelId: base })();
  }
  expect(scan).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect(live.size).toBe(1);
  leaveOther();
  expect(live.size).toBe(0);
});
