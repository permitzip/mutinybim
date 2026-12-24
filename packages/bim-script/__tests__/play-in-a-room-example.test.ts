/** @jest-environment node */
import { DEFAULT_SETTINGS, asRevision, type ModelState } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { runScript, searchReference, sliceModel } from "../src";
import example from "../examples/play-in-a-room";

const empty: ModelState = { modelId: "play", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };

it("adds a door, a character that walks through it, a chest that opens for it, and the sheet that shows them", async () => {
  const out = await runScript(example, { slice: sliceModel(empty, example.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:play-in-a-room" });
  if (out.kind !== "edits") throw new Error(out.kind);
  // One result, so it is kept or dropped as one.
  expect(out.batches).toHaveLength(1);
  const log = JSON.stringify(out.report?.find((r) => r.label === "What happened in 30 seconds")?.value);
  // The caretaker came, so the door and the lid opened, and they were told all is well.
  expect(log).toMatch(/door.*Open.*lid.*Open.*All in order/s);
  const types = out.batches[0]?.commands.map((c) => c.type) ?? [];
  expect(types).toEqual(expect.arrayContaining(["save_part_types", "create_sheet"]));
});

it.each([
  "game", "character", "NPC", "avatar", "chase", "trampoline", "make a character that chases people", "add an NPC to the building", "let people play in the building",
])('a search for "%s" finds how to make something people can play with', (query) => {
  expect(searchReference(query).slice(0, 6).map((hit) => hit.name)).toContain("Make something people can play with");
});
