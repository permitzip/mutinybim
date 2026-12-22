/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { hostState, OPENING_SILL_KEY, type ModelState } from "@permitzip/bim-kernel";
import type { ScriptReads } from "@permitzip/bim-library";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { checks, defineScript, evaluateClashes, parts, runScript, sliceAsModel, sliceModel, units } from "../src";

function fixture() {
  const m = twoLevels();
  m.ok({ type: "create_element", kind: "wall", elementId: "partition", levelId: "L1",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } }, size: { heightMm: 3000, thicknessMm: 100 } });
  const room = (number: string, y0: number, y1: number) => ({ roomId: "room-" + number, name: "Office", number,
    outline: [{ x: 0, y: y0 }, { x: 4000, y: y0 }, { x: 4000, y: y1 }, { x: 0, y: y1 }] });
  m.ok({ type: "add_architecture", levelId: "L1", walls: [], openings: [], casework: [],
    rooms: [room("101", -3000, -50), room("102", 50, 3000)] });
  const partType = parts.part("Transfer sleeve", { type: "6x4", category: "duct_accessory", hosting: "wall_face" })
    .box({ length: units.in(6), width: units.mm(100), height: units.in(4) }).build();
  m.ok({ type: "place_part", partId: "sleeve", typeId: "sample.sleeve", partType, levelId: "L1",
    position: { x: 0, y: 0 }, offsetMm: 2000, mark: "SL-1",
    host: { kind: "wall_face", elementId: "partition", stationMm: 2000, side: 1, faceOffsetMm: -50 } });
  m.ok({ type: "place_part", partId: "out", typeId: "sample.sleeve", levelId: "L1",
    position: { x: 5000, y: 0 }, offsetMm: 2000, mark: "SL-2" });
  return m;
}

async function placement(model: ModelState, reads: ScriptReads) {
  const script = defineScript({ kind: "layout", reads, parameters: {}, run(ctx) {
    ctx.report("Placement", checks.clashes(ctx, { types: ["placement"] }).map(f => [f.rule, f.elementIds]));
  } });
  const slice = sliceModel(model, reads, [], SERVER_FEATURES);
  const result = await runScript(script, { slice, values: {}, scriptHash: "placement" });
  return result.report?.find(r => r.label === "Placement")?.value;
}

it("keeps a wall-mounted sleeve seated between two room outlines and catches a loose one outdoors", async () => {
  const { head } = fixture();
  const part = head.elements.sleeve;
  if (part?.kind !== "part") throw new Error("Missing sleeve");
  expect(part.position).toEqual({ x: 2000, y: 0 });
  expect(hostState(head, part)).toMatchObject({ status: "seated", gapMm: 0 });
  const expected = [["outside-building", ["out"]]];
  expect(await placement(head, { all: true })).toEqual(expected);
  expect(await placement(head, { kinds: ["part", "room"] })).toEqual(expected);
});

it("keeps a real wall clash until a cut fits the sleeve and leaves unrelated walls and cuts out", () => {
  const m = fixture();
  const read = () => sliceModel(m.head, { ids: ["sleeve"] });
  const hard = () => evaluateClashes(sliceAsModel(read()), { types: ["hard"] }).map(f => [f.rule, [...f.elementIds].sort()]);
  expect(hard()).toEqual([["clash-hard", ["partition", "sleeve"]]]);
  m.ok({ type: "create_element", kind: "wall", elementId: "other", levelId: "L2",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } }, size: { heightMm: 3000, thicknessMm: 100 } });
  for (const hostId of ["partition", "other"]) {
    m.ok({ type: "create_hosted", kind: "opening", openingType: "opening", elementId: hostId + "-cut", hostId, s: 2000,
      side: 1, size: { widthMm: 250, heightMm: 200 }, values: { [OPENING_SILL_KEY]: 1950 } });
  }
  expect(Object.keys(read().elements).sort()).toEqual(["L1", "partition", "partition-cut", "sample.sleeve", "sleeve"]);
  expect(hard()).toEqual([]);
});

it("still reports a missing wall host", async () => {
  const m = fixture();
  m.ok({ type: "delete_elements", ids: ["partition"], policy: "disconnect" });
  const reads = { kinds: ["part", "room"] };
  expect(sliceModel(m.head, reads).elements.partition).toBeUndefined();
  expect(await placement(m.head, reads)).toEqual([
    ["outside-building", ["out"]], ["outside-building", ["sleeve"]], ["floating-equipment", ["sleeve"]],
  ]);
});
