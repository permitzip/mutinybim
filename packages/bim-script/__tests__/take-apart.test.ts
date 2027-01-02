/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import example from "../examples/take-apart-skid";
import { building, checks, defineScript, equipment, kitDeclarations, kitExample, lintScript, parts, runScript, searchReference, sliceModel, units, type FitOrderSpec, type TakeApartSpec } from "../src";
import { typeCheck } from "./support/type-check";

installFirstPartyAddOns();
const empty: ModelState = { modelId: "skid", revision: 1 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const slice = (complete = true) => sliceModel(empty, { all: true }, [], Object.values(PROTOCOL_FEATURES), {}, complete ? { moveLinkInventoryComplete: true } : {});
const run = (script: Parameters<typeof runScript>[0], complete = true) => runScript(script, { slice: slice(complete), values: {}, scriptHash: "sha256:skid" });
const mm = units.mm;

it("is found by what people ask, type checks and lints", () => {
  for (const [words, name] of [["disassembly order", "checks.takeApart"], ["which part is stuck", "checks.takeApart"], ["check an install order", "checks.fitOrder"]] as const)
    expect(searchReference(words, 5).map(x => x.name)).toContain(name);
  const source = kitExample("take-apart-skid")!.source;
  expect(lintScript(source)).toEqual([]);
  expect(typeCheck(new Map([["/kit/bim-script.d.ts", kitDeclarations()], ["/ex/take-apart-skid.ts", source]]))).toEqual([]);
});

it("takes the skid apart, puts it on two sheets and shows where the order from connections fails", async () => {
  const out = await run(example);
  const said = Object.fromEntries((out.report ?? []).map(r => [r.label, r.value]));
  expect(said["Taken apart"]).toMatchObject({ answer: "order-found", stuck: [], notHeld: [], rounds: [
    "1: Strainer cartridge, -x", "1: Motor controller, up", "1: Strainer hood, up",
    "2: Cover, up", "2: Strainer tray, up",
    "3: Valve actuator, up", "3: Shaft guard, up", "3: Motor, up",
    "4: Bearing stand, up", "4: Motor plinth, up", "4: Valve, up",
    "5: Pump, up", "6: Pump plinth, up", "7: Frame, up"] });
  expect(said["Sheet M-741"]).toEqual({ steps: ["Frame", "Pump plinth", "Pump", "Valve", "Motor plinth", "Bearing stand", "Motor", "Shaft guard"], complete: true });
  expect(said["Sheet M-742"]).toEqual({ steps: ["Already in place", "Valve actuator", "Strainer tray", "Cover", "Strainer hood", "Motor controller", "Strainer cartridge"], complete: true });
  expect(said["Order from connections"]).toMatchObject({ disagrees: ["Motor controller before Motor (feeds)"], asked: "refused", stopsAt: "Motor controller: support-not-in-yet, Cover", reviewRequired: true });
  expect(said["Motor after the controller"]).toMatchObject({ asked: "refused", stopsAt: expect.stringMatching(/^Motor: no-straight-way-in, .*Cover/) });
  expect(out.kind).toBe("edits");
  if (out.kind !== "edits") throw Error("the example should be a layout");
  // It moves and deletes none of the parts, and records no install order on them.
  const wrote = new Set(out.batches.flatMap(b => b.commands).map(c => c.type as string));
  for (const type of ["move_elements", "rotate_elements", "delete_elements", "set_install_status"]) expect(wrote.has(type)).toBe(false);
});

it("makes no sheet when linked models aren't listed", async () => {
  const out = await run(example, false);
  expect(out.report?.map(r => r.label)).toEqual(["Taken apart"]);
  expect(out.report?.[0]?.value).toMatchObject({ answer: "not-proven", rounds: [] });
});

it("reads lengths in any unit, answers for the model it was asked about, and refuses what it can't read", async () => {
  const out = await run(defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    async run(ctx) {
      const level = building.level(ctx, { name: "Bench", elevation: mm(0) });
      building.floor(ctx, { level, points: [[-2000, -2000], [2000, -2000], [2000, 2000], [-2000, 2000]].map(([x, y]) => ({ x: mm(x!), y: mm(y!) })), thickness: mm(150) });
      const box = parts.part("Block", { type: "Test", category: "generic" });
      box.box({ length: mm(100), width: mm(100), height: mm(100) });
      ctx.edit({ type: "save_part_types", types: [{ typeId: "example.block", definition: box.build() }] });
      for (const [id, up] of [["low", 0], ["high", 100]] as const) equipment.place(ctx, { id, level, type: "example.block", at: { x: mm(0), y: mm(0) }, height: mm(up) });
      const order = [{ partId: "low" }, { partId: "high" }];
      const metres = await checks.takeApart(ctx, { pieces: ["low", "high"], past: units.m(0.25) });
      expect(metres).toEqual(await checks.takeApart(ctx, { pieces: ["high", "low"], past: mm(250) }));
      expect(metres).toMatchObject({ state: "order-found", off: [{ partId: "high", travelMm: 350 }, { partId: "low", travelMm: 450 }] });
      expect(await checks.fitOrder(ctx, { order })).toMatchObject({ state: "fits" });
      expect(await checks.fitOrder(ctx, { order: [...order].reverse() })).toMatchObject({ state: "refused", refusedAt: 0, steps: [{ why: "support-not-in-yet", by: ["low"] }, { state: "not-asked" }] });
      for (const bad of [{ pieces: ["low"], past: 3 }, { pieces: ["low"], past: units.of("angle", 3, "deg") }, null]) await expect(checks.takeApart(ctx, bad as unknown as TakeApartSpec)).rejects.toThrow(/past as a length/);
      await expect(checks.takeApart(ctx, { pieces: ["low"], parts: [] } as unknown as TakeApartSpec)).rejects.toThrow(/parts/);
      await expect(checks.fitOrder(ctx, { order: [{ partId: "low", way: "up" }] } as unknown as FitOrderSpec)).rejects.toThrow(/way/);
      expect(await checks.takeApart(ctx, { pieces: ["nobody"] })).toMatchObject({ state: "not-proven", refused: [{ id: "nobody", reason: "not-a-placed-part" }] });
      const before = checks.takeApart(ctx, { pieces: ["low", "high"] });
      ctx.edit({ type: "move_elements", ids: ["high"], delta: { x: 1000, y: 0 } });
      expect((await before).state).toBe("order-found");
      expect((await checks.takeApart(ctx, { pieces: ["low", "high"] })).supports).toMatchObject([{ partId: "high", state: "unsupported", below: { gapMm: 100 } }, { state: "held" }]);
      ctx.report("controls", "passed");
    },
  }));
  expect(out.report?.[0]?.value).toBe("passed");
});
