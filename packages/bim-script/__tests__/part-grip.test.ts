/** @jest-environment node */
import { parts, units } from "../src";

function lever() {
  const b = parts.part("Lever", { type: "Post", category: "generic" });
  b.instanceParam("lean", { label: "Lean", kind: "angle", min: -28, max: 28, default: 28 });
  b.box({ length: units.mm(220), width: units.mm(180), height: units.mm(820) });
  b.cylinder({ diameter: units.mm(26), height: units.mm(370) }, { base: units.mm(830), id: "arm" });
  b.mechanism({
    bodies: [{ id: "lever", name: "Lever", features: ["arm"] }],
    joints: [{ kind: "revolute", id: "pivot", name: "Pivot", parent: "ground", child: "lever", axis: { at: { x: 0, y: 0, z: 780 }, along: "x" }, value: { param: "lean" } }],
    closures: [],
  });
  return b;
}
const states = [{ name: "Back", values: { lean: 28 } }, { name: "Thrown", values: { lean: -28 } }];
const eye = [units.mm(0), units.mm(-600), units.mm(1650)] as const;

it("shows a script the grip that will be used: worked out, or its own", () => {
  const guessed = parts.grip(lever().interaction({ id: "throw", name: "Lever", trigger: "use", states }).build(), { interaction: "throw", eye });
  expect(guessed).toMatchObject({ body: "lever", grip: { kind: "lever", along: [0, 0, 1], thicknessMm: 26 } });
  const own = parts.grip(lever().interaction({ id: "throw", name: "Lever", trigger: "use", states, grip: { kind: "acme.wheel", at: [units.mm(0), units.mm(0), units.mm(1140)], out: [0, -1, 0] } }).build(), { interaction: "throw", from: "Thrown", eye });
  expect(own).toEqual({ body: "lever", grip: { kind: "acme.wheel", at: [0, 0, 1140], out: [0, -1, 0] } });
});

it("names what the part does have when asked for something else", () => {
  const built = lever().interaction({ id: "throw", name: "Lever", trigger: "use", states }).build();
  expect(() => parts.grip(built, { interaction: "push", eye })).toThrow(/It has throw/);
  expect(() => parts.grip(built, { interaction: "throw", from: "Off", eye })).toThrow(/It has Back, Thrown/);
});
