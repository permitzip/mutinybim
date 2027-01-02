/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { commandSchema, withUpgradePolicy } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { Building } from "../../bim-kernel/__tests__/fixtures/electrical-building";
import example from "../examples/move-to-circuit";
import { defineScript, electrical, runScript, searchReference, sliceModel } from "../src";

installFirstPartyAddOns();

function runExample(b: Building) {
  const slice = sliceModel(b.head, example.manifest.reads, [], SERVER_FEATURES);
  return runScript(example, { slice, values: {}, scriptHash: "move-example" });
}

it("explains the missing Showcase fixture without queuing edits on a new model", async () => {
  const output = await runExample(new Building());
  expect(output).toMatchObject({
    kind: "edits", steps: 0, batches: [],
    report: [{ value: expect.stringContaining("fresh Showcase") }],
  });
});

it("moves R-01 only while circuit 24 is spare", async () => {
  const b = new Building();
  b.place("lp-1", "panel208", { panel_name: "LP-1" });
  b.place("rec-105", "receptacle", { voltage: 120, load_va: 180 }, "R-01");
  b.ok({ type: "create_service_link", linkId: "ckt-lp-rec", sourceId: "lp-1", positions: [3], members: [{ elementId: "rec-105" }], electrical: { ratingA: 20 } });
  b.ok({ type: "create_service_link", linkId: "ckt-lp-spare", sourceId: "lp-1", positions: [24], members: [], electrical: { ratingA: 20 } });
  const preview = await runExample(b);
  expect(preview).toMatchObject({
    kind: "edits", report: [{ value: expect.stringContaining("180 VA") }],
    batches: [{ commands: [
      { type: "remove_link_members", linkId: "ckt-lp-rec", elementIds: ["rec-105"] },
      { type: "add_link_members", linkId: "ckt-lp-spare", members: [{ elementId: "rec-105" }] },
      { type: "record_determination" },
    ] }],
  });
  b.place("other", "receptacle", { voltage: 120, load_va: 180 });
  b.ok({ type: "add_link_members", linkId: "ckt-lp-spare", members: [{ elementId: "other" }] });
  expect(await runExample(b)).toMatchObject({ steps: 0, batches: [], report: [{ value: expect.stringContaining("unused") }] });
});

it("finds the operation for a device search", () => {
  expect(searchReference("move receptacles between circuits", 3).map(hit => hit.name)).toContain("electrical.moveToCircuit");
});

it("offers the checked move before the individual membership edits", () => {
  const names = searchReference("move to another circuit", 4).map(hit => hit.name);
  expect(names[0]).toBe("electrical.moveToCircuit");
  expect(names).toEqual(expect.arrayContaining(["remove_link_members", "add_link_members"]));
});

function circuits() {
  const b = new Building();
  b.place("lp-1", "panel208", { panel_name: "LP-1" });
  for (const [i, id] of ["a", "b", "c"].entries()) {
    b.place(id, "receptacle", { voltage: 120, load_va: 180 });
    b.ok({ type: "create_service_link", linkId: "ckt-" + id, sourceId: "lp-1", positions: [1 + 2 * i], members: [{ elementId: id }] });
  }
  return b;
}

function move(b: Building, devices: readonly string[], linkId: string, areaOnly = false) {
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) { ctx.report("Circuit", electrical.moveToCircuit(ctx, linkId, devices)); },
  });
  const slice = sliceModel(b.head, script.manifest.reads, [], SERVER_FEATURES);
  return runScript(script, { slice: areaOnly ? { ...slice, areaOnly: true } : slice, values: {}, scriptHash: "move-circuit" });
}

it("previews both departures and the destination together and undoes them in one edit", async () => {
  const b = circuits();
  const before = b.head.revision;
  const output = await move(b, ["a", "b"], "ckt-c");
  if (output.kind !== "edits") throw new Error("Expected a circuit edit");
  expect(output.batches).toHaveLength(1);
  expect(output.report).toMatchObject([{ value: expect.stringContaining("540 VA") }]);
  expect(b.head.revision).toBe(before);
  b.ok(commandSchema.parse(output.batches[0]));
  expect(b.head.revision).toBe(before + 1);
  const links = () => ["a", "b", "c"].map(id => {
    const part = b.head.elements[id];
    return part?.kind === "part" && part.served?.power;
  });
  expect(links()).toEqual(["ckt-c", "ckt-c", "ckt-c"]);
  b.ok({ type: "undo", revision: b.head.revision });
  expect(links()).toEqual(["ckt-a", "ckt-b", "ckt-c"]);
});

it("keeps removals out of the preview when a script catches an oversized move", async () => {
  const b = circuits();
  const free = Array.from({ length: 200 }, (_, i) => "free-" + i);
  for (const id of free) b.place(id, "receptacle", { voltage: 120, load_va: 1 });
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      try { electrical.moveToCircuit(ctx, "ckt-c", ["a", ...free]); }
      catch (error) { ctx.report("Refused", String(error)); }
    },
  });
  const slice = sliceModel(b.head, script.manifest.reads, [], SERVER_FEATURES);
  const result = await runScript(script, { slice, values: {}, scriptHash: "move-too-many" });
  expect(result).toMatchObject({ steps: 0, batches: [], report: [{ label: "Refused" }] });
});

it("refuses a logical electrical link with a receptacle as its source", async () => {
  const b = circuits();
  withUpgradePolicy(() => true, () => b.ok({ type: "create_service_link", linkId: "logical",
    sourceId: "b", adapter: "electrical", role: "branch", members: [] }));
  await expect(move(b, ["a"], "logical")).rejects.toThrow(/branch circuit/i);
});

it("refuses partial evidence, a mixed selection and an incompatible circuit before editing", async () => {
  const b = circuits();
  b.place("hp", "panel480", { panel_name: "HP" });
  b.ok({ type: "create_service_link", linkId: "high", sourceId: "hp", positions: [1], members: [] });
  const before = b.head;
  await expect(move(b, ["a"], "ckt-c", true)).rejects.toThrow(/whole model/);
  await expect(move(b, ["a", "lp-1"], "ckt-c")).rejects.toThrow(/device|load/i);
  await expect(move(b, ["a"], "high")).rejects.toThrow(/120|voltage/i);
  await expect(move(b, ["a"], "ckt-a")).rejects.toThrow(/already on this circuit/);
  expect(b.head).toBe(before);
});
