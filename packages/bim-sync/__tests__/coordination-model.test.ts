/**
 * SPDX-License-Identifier: Apache-2.0
 * @jest-environment node
 */
/*
 * Runs real branches, the sync service and the wire protocol against the
 * independent rules in `support/coordination-world.ts` (#2793). The short
 * sequences are failures a model-based search found and shrank; the walk tries
 * new ones the same way on every run.
 */
import { CoordinationWorld, runActions, RuleBroken, seeded, type WorldAction } from "./support/coordination-world";

const edit = (line: "main" | "struct" | "mech" | "elec", value: number, publish: "ok" | "fails" = "ok"): WorldAction => ({ op: "edit", line, value, publish });
const watch = (line: "main" | "struct" | "mech" | "elec", target?: "mech"): WorldAction => ({ op: "watch", line, ...(target ? { target } : {}) });
const review = (line: "main" | "struct" | "mech" | "elec", how: "adopt" | "keep"): WorldAction => ({ op: "review", line, how, seen: "now" });

const found: Readonly<Record<string, readonly WorldAction[]>> = {
  "a handoff from Main outlives a review of Mechanical": [watch("struct"), edit("mech", 3300), { op: "handoff", line: "main" }, review("struct", "adopt")],
  "an edit the board never received is still reported after a crash": [watch("struct"), edit("main", 3300, "fails"), edit("mech", 3600, "fails"), { op: "restart", crash: true }],
  "a decision nobody can read any more doesn't hold": [{ op: "propose" }, { op: "watchDecision", line: "struct" }, { op: "hide", line: "mech", from: "struct" }],
  "reviewing a branch that changed nothing doesn't keep its name": [watch("mech"), { op: "handoff", line: "elec" }, review("mech", "adopt"), { op: "hide", line: "elec", from: "mech" }],
  "a change merged into Main before Main reviewed it stays listed": [watch("main"), edit("struct", 3300), { op: "merge", line: "struct" }],
  "a handoff merged into Main can be marked read": [watch("main"), edit("main", 3300), { op: "handoff", line: "elec" }, { op: "merge", line: "elec" }, review("main", "adopt")],
  "500 later updates and a restart hide nothing": [watch("struct"), edit("mech", 3300), { op: "handoff", line: "elec" }, { op: "burst", line: "main" }, { op: "restart", crash: false }, review("struct", "keep")],
  "25 more branches hide nothing": [watch("struct"), { op: "peers", settleBack: false }, edit("mech", 3300), review("struct", "adopt")],
};

// The board's storage fails on purpose here, and each failure is logged.
beforeEach(() => { jest.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { jest.restoreAllMocks(); });

test.each(Object.entries(found))("%s", async (_name, actions) => {
  await runActions(actions);
});

test("random work on four branches keeps every rule", async () => {
  for (const seed of [2793, 1, 2, 3, 4, 5, 6, 7]) {
    const random = seeded(seed);
    const world = await CoordinationWorld.open();
    const done: WorldAction[] = [];
    for (let step = 0; step < 18; step += 1) {
      const choices = world.choices();
      let at = random() * choices.reduce((sum, choice) => sum + choice.weight, 0);
      const picked = choices.find((choice) => (at -= choice.weight) < 0) ?? choices[0];
      if (!picked) break;
      done.push(picked.action);
      try {
        await world.act(picked.action);
        await world.check();
      } catch (err: unknown) {
        throw err instanceof RuleBroken ? new RuleBroken(err.rule, `seed ${seed}: ${err.message}\n${done.map((action) => JSON.stringify(action)).join("\n")}`) : err;
      }
    }
  }
});
