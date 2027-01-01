import { commandSchema, walkDeck } from "../src";
import { floor, run } from "./g7-fixtures";

test("only recorded public explanations follow the element into a Walk slide", () => {
  let model = floor();
  for (const id of ["chosen", "draft", "private"]) {
    model = run(model, commandSchema.parse({
      type: "record_determination", determinationId: id, key: "intent." + id,
      subject: { kind: "element", id: "W-12" }, title: "Entry", value: true,
      reasoning: "Internal", privateNote: "Hidden", decidedBy: "Team", confidence: "high",
      ...(id !== "private" && { publicNote: "Clear access" }),
      ...(id === "draft" && { status: "draft" }),
    }));
  }
  const deck = walkDeck(model, { ids: ["W-12"] });
  expect(deck).toMatchObject({ total: 1, slide: { id: "chosen", discipline: "architecture", text: "Clear access" } });
  expect(JSON.stringify(deck)).not.toMatch(/Hidden|Internal/);
  expect(walkDeck(model, { ids: [] }).total).toBe(0);
  expect(walkDeck(model, { ids: ["W-13"] }).slide).toBeNull();
  expect(walkDeck(model, { search: "entry", index: 1 }).slide).toBeNull();
});

test("select a report by discipline and read updated sheet text", () => {
  let model = floor();
  for (const discipline of ["electrical", "mechanical"]) {
    model = run(model, commandSchema.parse({ type: "create_sheet", sheetId: discipline, number: discipline, name: "Basis", discipline }));
    model = run(model, commandSchema.parse({ type: "add_field_block", itemId: discipline + "-load", sheetId: discipline, at: { x: 25, y: 30 },
      block: { title: "Assumptions", template: "Design basis" } }));
  }
  const options = { discipline: "electrical", search: "assumptions" };
  expect(walkDeck(model, options)).toMatchObject({ total: 1, slide: { id: "electrical-load", text: "Design basis" } });
  model = run(model, commandSchema.parse({ type: "edit_field_block", itemId: "electrical-load", template: "Revised basis" }));
  expect(walkDeck(model, options).slide?.text).toBe("Revised basis");
  expect(walkDeck(model, { ids: ["mechanical"] }).slide?.text).toBe("Design basis");
});
