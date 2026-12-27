/**
 * @jest-environment node
 *
 * What the Copies screen calls the records a copy changed: by mark or name, and "(deleted)" with the name it had for
 * one the copy removed.
 */
import { changedRecordNames } from "../src/lineages";
import { box, modelWith } from "./a13b-fixtures";
import { Log } from "./a13a-fixtures";

it("names changed and deleted records", () => {
  const m = new Log(modelWith(box("W", 0, 0, 6000, 4000), "copy-names"));
  m.ok({ type: "create_level", levelId: "L8", name: "Roof deck", elevationMm: 20_000 });
  m.ok({ type: "create_level", levelId: "L9", name: "Penthouse", elevationMm: 24_000 });
  const anchor = m.head.revision;
  const from = m.log.length;
  m.ok({ type: "update_level", levelId: "L8", name: "Upper roof" });
  m.ok({ type: "delete_elements", ids: ["L9"], policy: "refuse" });
  const child = { lineageId: "shop", head: m.head, changes: m.log.slice(from) };
  expect(changedRecordNames(child, anchor, ["L8", "L9"])).toEqual({ L8: "Upper roof", L9: "Penthouse (deleted)" });
});
