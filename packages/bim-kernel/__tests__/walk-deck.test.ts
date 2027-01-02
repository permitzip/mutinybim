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

test("analysis slides preserve units, flag missing values and withhold stale results", () => {
  const saved = run(floor(), commandSchema.parse({
    type: "save_analysis_result", subjectId: "S101", analysis: "demo.comfort",
    source: "simulation", engine: "Sample", engineVersion: "1", ranAt: "2026-10-01T12:00:00Z",
    watchedIds: ["S101"], values: [
      { key: "Desk", mode: "summer", quantity: "speed", value: 0.4, unit: "m/s" },
      { key: "Door", mode: "summer", quantity: "speed", value: null, unit: "m/s", reason: "No sample" },
    ],
  }));
  const spec = { ids: ["S101"], search: "comfort" };
  const slide = walkDeck(saved, spec).slide;
  expect(slide?.text).toContain("0.4 m/s");
  expect(slide?.text).toContain("No sample");
  expect(slide?.incomplete).toBe(true);
  const changed = run(saved, { type: "edit_space", spaceId: "S101", occupants: 30 });
  expect(walkDeck(changed, spec).slide?.text).toMatch(/^Inputs changed/);
});

test("a what-if reads a temporary room edit and never changes the saved room", () => {
  let model = run(floor(), commandSchema.parse({ type: "create_sheet", sheetId: "test", number: "G-10", name: "Assumptions" }));
  model = run(model, commandSchema.parse({ type: "add_field_block", itemId: "basis", sheetId: "test", at: { x: 25, y: 30 },
    block: { title: "Design conditions", template: "Fixed note" } }));
  const before = model.elements.S101;
  const preview = walkDeck(model, { ids: ["basis"], occupancy: { spaceId: "S101", people: 30 } });
  expect(preview.slide?.source).toContain("30 people");
  expect(preview.slide?.text).toBe("Fixed note");
  expect(model.elements.S101).toBe(before);
  expect(walkDeck(model, { ids: ["basis"] }).slide?.source).not.toContain("30 people");
  expect(() => walkDeck(model, { occupancy: { spaceId: "S101", people: -1 } })).toThrow(/whole number/);
});
