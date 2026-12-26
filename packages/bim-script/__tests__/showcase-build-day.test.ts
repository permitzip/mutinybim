// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
// Showcase sheet G-460 says one run of change-the-wall brings its door frame, blanks and cut list along. This is that run.
import { SHOWCASE_BUILD_DAY } from "@permitzip/bim-first-party/seed";
import { asElementId, elementsOfKind } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import example from "../examples/change-the-wall";
import { runScript, sliceModel } from "../src";

const freshShowcase = withShowcaseFixture();
const { door } = SHOWCASE_BUILD_DAY;

it("changes the shop's walls and its frame with nothing filled in, and leaves the Showcase's other frame alone", async () => {
  const model = freshShowcase();
  // The form as it opens.
  const values = Object.fromEntries(Object.entries(example.manifest.parameters).flatMap(([name, parameter]) => ("default" in parameter && parameter.default !== undefined ? [[name, parameter.default]] : [])));
  const out = await runScript(example, { slice: sliceModel(model, { all: true }, [], Object.values(PROTOCOL_FEATURES), {}, {}), scriptHash: "sha256:g460", values });
  if (out.kind !== "edits") throw new Error(JSON.stringify(out));
  const commands = out.batches.flatMap((batch) => batch.commands);
  const said = Object.fromEntries((out.report ?? []).map(({ label, value }) => [label, value]));
  // 124 to 190 is 66 more. The throat, the depth and the blank all grow by exactly that.
  expect(said[`${door.mark}: a 124 mm wall to 190 mm`]).toEqual({ before: { throat: 128, depth: 154, blank: 295.75 }, after: { throat: 194, depth: 220, blank: 361.75 }, walls: 4 });
  expect(JSON.stringify(said["The check, with only the wall changed"])).toContain("throat");
  expect(said["The check, with the frame worked again"]).toBe("Nothing found.");
  expect(said["Cut list, what changed"]).toHaveLength(5);

  // It writes over the types the sheet placed, by the ids they already have.
  const saved = commands.flatMap((command) => (command.type === "save_part_types" ? command.types.map(({ typeId }) => typeId) : []));
  expect(saved).toEqual(expect.arrayContaining([door.typeId, `${door.typeId}-apart`, `${door.typeId}-hj`, `${door.typeId}-sj`, `${door.typeId}-hd`]));
  for (const id of saved) expect(model.elements[asElementId(id)]?.kind).toBe("part_type");
  const redrawn = commands.flatMap((command) => (command.type === "update_drawing_item" ? [command.itemId] : []));
  expect(redrawn.sort()).toEqual(["dim-g460-jamb-1", "dim-g460-jamb-2", "dim-g460-jamb-3"]);
  const others = new Set(elementsOfKind(model.elements, "wall").filter(({ id }) => !id.startsWith("showcase-build-day-wall-")).map(({ id }) => String(id)));
  expect(commands.flatMap((command) => (command.type === "set_element_thickness" ? command.elementIds : [])).filter((id) => others.has(String(id)))).toEqual([]);
}, 120_000);
