/** @jest-environment node */
import { DOOR, MISTAKES, demoText, miswireDemo } from "../examples/miswire-a-door";
import { ALL_RULE_IDS } from "../src";

describe("miswire-a-door demo", () => {
  const { start, steps } = miswireDemo();

  it("starts from a door that raises nothing", () => {
    expect(start).toEqual([]);
  });

  it("has one mistake for every rule", () => {
    expect(MISTAKES.map((m) => m.rule).sort()).toEqual([...ALL_RULE_IDS].sort());
  });

  it.each(steps.map((s) => [s.expected, s]))("%s: exactly one finding, naming the door", (rule, s) => {
    const step = s as (typeof steps)[number];
    expect(step.found.map((f) => f.rule)).toEqual([rule]);
    expect(step.found[0]!.message).toContain(DOOR);
    expect(step.found[0]!.message.length).toBeLessThanOrEqual(160);
  });

  it("prints a plain-text report that says every mistake was caught", () => {
    expect(demoText()).toMatch(new RegExp(`${steps.length} of ${steps.length} mistakes were each caught by exactly one check\\.$`));
  });
});
