/** @jest-environment node */
import { asElementId, asRevision, builtinFormTemplate, canonicalJson, contentDigestOfSync, evaluateFormSchedule, formatScheduleCell, readModelSnapshot, utf8Bytes, validateModel, type ModelState } from "@permitzip/bim-kernel";
import { WHOLE_MODEL_READ_SCOPE as whole } from "@permitzip/bim-kernel/packs";
import { reviewWetSystems } from "../src/fp-systems";
import { fpSupplyCommand } from "../src/fp-supply";
import { applyCommand as apply, fixture, pin, run } from "./fp-fixture";

/** The fixture's tree with a second system on the same level that shares no pipe with it. */
function twoSystems(second = "auxiliary", outlet = "aux-head"): ModelState {
  let m = fixture(16000);
  const edit = (command: unknown) => { m = apply(m, command); };
  edit({ type: "route_run", idPrefix: "aux", levelId: "deck", domain: "pipe", elevationMm: 15000,
    system: { id: second, kind: "fire_protection_wet", name: "Independent" },
    size: { shape: "pipe", nominalMm: 25.4, material: "black_steel", spec: "sch40" }, points: [{ x: 0, y: 10000 }, { x: 5000, y: 10000 }] });
  edit({ type: "set_system_design", systemId: second, design: { pipe: { hazenC: 120, frictionMethod: "hazen_williams" } } });
  edit({ type: "place_part", partId: outlet, typeId: "QA-1-type", levelId: "deck", mark: "aux-head", position: { x: 5000, y: 10000 }, offsetMm: 15000 });
  edit({ type: "connect_runs", a: { elementId: "aux-s1", port: "end" }, b: { elementId: outlet, port: "inlet" } });
  return m;
}

function review(m: ModelState, input: unknown = { systemIds: ["s", "auxiliary"] }) {
  const result = reviewWetSystems(m, input, whole);
  if ("refused" in result) throw Error(result.refused);
  return result;
}

/** How many times `act` writes out a whole model, which is what a digest costs. */
function wholeModelsWritten(act: () => void): number {
  const write = jest.spyOn(JSON, "stringify");
  act();
  const count = write.mock.calls.filter(([value]) => value !== null && typeof value === "object" && "elements" in value && "settings" in value).length;
  write.mockRestore();
  return count;
}

test("each row is that system's own study under one snapshot digest, with no total", () => {
  const m = twoSystems(), saved = canonicalJson(m);
  const result = review(m);
  expect(result.snapshotDigest).toBe(pin(m).snapshotDigest);
  expect(result.rows.map(r => r.systemId)).toEqual(["s", "auxiliary"]);
  for (const row of result.rows) {
    expect(row.report).toEqual(run(m, { ...pin(m), systemId: row.systemId }));
    expect(row.report?.receipt.snapshotDigest).toBe(result.snapshotDigest);
  }
  expect(Object.keys(result).sort()).toEqual(["modelId", "revision", "rows", "snapshotDigest"]);
  expect(canonicalJson(m)).toBe(saved);
});

test("the model is digested once however many systems are asked for", () => {
  const m = twoSystems();
  for (const systemIds of [["s"], ["s", "auxiliary"], ["s", "auxiliary", ...Array.from({ length: 20 }, (_, i) => "missing-" + i)]])
    expect(wholeModelsWritten(() => review(m, { systemIds }))).toBe(1);
  // One at a time, each system costs a pin and a check of it.
  expect(wholeModelsWritten(() => { for (const systemId of ["s", "auxiliary"]) run(m, { ...pin(m), systemId }); })).toBe(4);
});

test("a system that refuses keeps its row and does not touch its neighbour", () => {
  const m = twoSystems();
  const result = review(m, { systemIds: ["missing", "s", "deck", "auxiliary"] });
  expect(result.rows.map(r => r.report ? "solved" : Object.keys(r).sort().join())).toEqual(["refused,systemId", "solved", "refused,systemId", "solved"]);
  expect(result.rows[1]?.report).toEqual(review(m, { systemIds: ["s"] }).rows[0]?.report);
});

test("a branch closed, reopened and finished changes only its own system", () => {
  let m = twoSystems();
  const edit = (command: unknown) => { m = apply(m, command); };
  const gate = { family: "pipe.valve.study_gate", params: { valve_state: "open" } };
  const coefficient = { type: "set_fitting_coefficient", fittingId: "isolation", role: "body", c: 2, by: "Synthetic QA", at: "2026-01-01T00:00:00Z" };
  edit({ type: "place_run_accessory", accessoryId: "isolation", segmentId: "fp-s2", atMm: 1000, ...gate });
  edit(coefficient);
  const sample = () => {
    const reopened = readModelSnapshot(JSON.stringify(m), "isolation");
    expect(validateModel(reopened)).toEqual([]);
    return review(reopened).rows;
  };
  const [first, other] = sample();
  const { receipt: _, ...stable } = other!.report!;
  const neighbour = (rows: ReturnType<typeof sample>) => {
    const { receipt: _receipt, revision, ...rest } = rows[1]!.report!;
    return { ...rest, revision: stable.revision, moved: revision !== stable.revision };
  };
  edit({ type: "swap_fitting", fittingId: "isolation", ...gate, params: { valve_state: "closed" } });
  const closed = sample();
  expect(closed[0]?.refused).toMatch(/VALVE_CLOSED/);
  expect(neighbour(closed)).toEqual({ ...stable, moved: true });
  edit({ type: "swap_fitting", fittingId: "isolation", ...gate });
  const open = sample();
  expect(open[0]?.refused).toMatch(/AUTHORED_BODY_K_REQUIRED/);
  expect(neighbour(open)).toEqual({ ...stable, moved: true });
  edit(coefficient);
  const finished = sample();
  expect(finished[0]?.report?.entryPsi).toBe(first?.report?.entryPsi);
  expect(neighbour(finished)).toEqual({ ...stable, moved: true });
});

test("a supply marked on one system says nothing about the other", () => {
  const m = twoSystems();
  const supplied = apply(m, fpSupplyCommand(m, "auxiliary", { staticPsi: 80, residualPsi: 40, residualGpm: 100, source: "Synthetic A" }));
  const [plain, marked] = review(supplied).rows;
  expect(marked?.report?.audit.supplyCurve).toMatchObject({ systemId: "auxiliary", marginPsi: expect.any(Number) });
  expect(plain?.report?.audit.supplyCurve).toBeUndefined();
  expect(plain?.report?.entryPsi).toBe(review(m).rows[0]?.report?.entryPsi);
  expect(form(supplied).grid.rows[0]?.at(-1)).toBe("Q^1.852 within 100.000 gpm test");
  const limited = apply(m, fpSupplyCommand(m, "auxiliary", { staticPsi: 80, residualPsi: 40, residualGpm: 1, source: "Synthetic B" }));
  expect(form(limited).grid.rows[0]?.slice(-2)).toEqual(["Unknown", "Q^1.852 above 1.000 gpm test"]);
});

test("a stale, partial, repeated, empty, sparse or getter selection refuses before a digest or a solve", () => {
  const m = twoSystems();
  let touched = 0;
  const touch = () => { touched++; return "s"; };
  const sparse = ["s", "auxiliary"];
  Reflect.deleteProperty(sparse, 0);
  const getter: string[] = ["s"];
  Object.defineProperty(getter, 1, { enumerable: true, configurable: true, get: touch });
  const bad: unknown[] = [
    null, {}, { systemIds: "s" }, { systemIds: [] }, { systemIds: [""] }, { systemIds: ["s", "s"] }, { systemIds: sparse }, { systemIds: getter },
    { get systemIds() { return [touch()]; } }, { systemIds: ["s"], extra: true }, { systemIds: ["s"], snapshotDigest: "md5:abc" },
  ];
  expect(wholeModelsWritten(() => {
    for (const input of bad) expect(reviewWetSystems(m, input, whole)).toEqual({ refused: expect.any(String) });
    for (const model of [{ ...m, partialRead: true as const }, { ...m, complete: false }])
      expect(reviewWetSystems(model, { systemIds: ["s"] }, whole)).toEqual({ refused: expect.stringContaining("INCOMPLETE_SCOPE") });
    for (const scope of [undefined, { ...whole, complete: false }, { complete: true, holdsAll: (kind: string) => kind !== "load_point" }])
      expect(reviewWetSystems(m, { systemIds: ["s"] }, scope)).toEqual({ refused: expect.stringContaining("INCOMPLETE_SCOPE") });
  })).toBe(0);
  expect(touched).toBe(0);

  const { snapshotDigest } = review(m);
  const again = { systemIds: ["s", "auxiliary"], snapshotDigest };
  expect(review(readModelSnapshot(canonicalJson(m), "again"), again)).toEqual(review(m));
  const sha384 = contentDigestOfSync(utf8Bytes(canonicalJson(m)), "sha384");
  expect(review(m, { ...again, snapshotDigest: sha384 }).rows[0]?.report?.receipt.snapshotDigest).toBe(sha384);
  // Same revision, one pipe's C changed on the other system.
  const changed = { ...apply(m, { type: "set_system_design", systemId: "auxiliary", design: { pipe: { hazenC: 100, frictionMethod: "hazen_williams" } } }), revision: m.revision };
  expect(reviewWetSystems(changed, again, whole)).toEqual({ refused: expect.stringContaining("STALE_SNAPSHOT") });
});

const kind = "fire_protection.wet_systems";
const form = (m: ModelState) => evaluateFormSchedule(m, { kind, template: builtinFormTemplate(kind) });

test("the live form lists every wet system, solved or refused, from one digest", () => {
  const m = twoSystems();
  const [s, auxiliary] = review(m).rows.map(r => r.report!);
  const row = (report: typeof s) => [report!.systemId, String(report!.audit.outlets.length), report!.audit.criticalPaths.map(p => p.headId).join(", "),
    report!.entryPsi.toFixed(3), report!.totalGpm.toFixed(3), "No supply", "Solved"];
  let shown = form(fixture(0));
  expect(wholeModelsWritten(() => {
    shown = form(m);
    // Each call passes a new definition, as sizing and painting do.
    expect(form(m)).toEqual(shown);
  })).toBe(1);
  expect(shown.problem).toBeNull();
  expect(shown.grid.rows).toEqual([row(auxiliary), row(s)]);
  expect(shown.notes.join(" ")).toContain(pin(m).snapshotDigest.slice(0, 23));
  const unfinished = apply(m, { type: "place_run_accessory", accessoryId: "v", segmentId: "fp-s1", atMm: 1000, family: "pipe.valve.study_gate", params: { valve_state: "open" } });
  expect(form(unfinished).grid.rows).toEqual([row(auxiliary), ["s", "-", "-", "-", "-", "-", "AUTHORED_BODY_K_REQUIRED v"]]);
  expect(form({ ...m, partialRead: true }).problem).toContain("INCOMPLETE_SCOPE");
  const metric = form(apply(m, { type: "set_model_unit_system", expected: "imperial", unitSystem: "metric" }));
  expect(metric.grid.headings).toEqual(expect.arrayContaining(["Entry kPa", "Flow L/s", "Supply margin kPa"]));
});

test("only the line the schedule adds for the saved model is a receipt, not an authored copy of it", () => {
  const m = twoSystems(), shown = form(m), last = shown.notes.length - 1;
  expect(Object.keys(shown.provenance ?? {})).toEqual([String(last)]);
  const template = builtinFormTemplate(kind), text = shown.notes[last]!.replace("[D] ", "");
  const authored = evaluateFormSchedule(m, { kind, template: { ...template, notes: [{ mark: "D", text }] } });
  expect(authored.notes[0]).toBe(authored.notes[last + 1]);
  expect(Object.keys(authored.provenance ?? {})).toEqual([String(last + 1)]);
  // Another revision reads the same to a comparison and keeps the table's width.
  const later = form({ ...m, revision: asRevision(123456) });
  expect(later.notes[last]).not.toBe(shown.notes[last]);
  expect({ ...later, notes: [] }).toEqual({ ...shown, notes: [] });
});

test("a system whose ID can't be printed gets its own refused row and leaves the others", () => {
  const solved = form(twoSystems()).grid.rows[1]!;
  expect(solved).toEqual(expect.arrayContaining(["s", "Solved"]));
  const refused = (label: string) => [label, "-", "-", "-", "-", "-", expect.stringMatching(/^SYSTEM_ID .*plumbing\.wetSystems/)];
  for (const [id, at] of [["Zone 2", 0], ["\u00e9tage-2", 1], ["two\nlines", 1], ["zone\u200b", 1]] as const) {
    const m = twoSystems(id), shown = form(m);
    expect(shown.problem).toBeNull();
    expect(shown.grid.rows[at]).toEqual(refused("Row " + (at + 1)));
    expect(shown.grid.rows[1 - at]).toEqual(solved);
    // The row still selects its system, and the read still solves it.
    expect(shown.grid.rowIds[at]).toEqual([id]);
    expect(review(m, { systemIds: [id] }).rows[0]?.report?.entryPsi).toBeGreaterThan(0);
  }
  // Drawings print capitals, so these two would read alike. Neither row can say which it is.
  const m = twoSystems("Aux"), named = m.elements["Aux"]!;
  const alike = form({ ...m, elements: { ...m.elements, aux: { ...named, id: asElementId("aux") } } });
  expect(alike.grid.rows).toEqual([refused("Row 1"), refused("Row 2"), solved]);
});

/** Every cell as the drawing prints it, on a host that turns references into addresses and on one that doesn't. */
function printsAsWritten(shown: ReturnType<typeof form>) {
  for (const resolver of [{}, { resolveDocumentUrl: () => "https://example.test/file" }])
    for (const value of shown.grid.rows.flat()) expect(formatScheduleCell(value, resolver)).toEqual({ text: value });
}

test("an ID the drawing would read as a link refuses only its own row", () => {
  const solved = form(twoSystems()).grid.rows[1]!;
  for (const id of ["http://x.y/z", "https://x.y/z", "doc:zone-1", "document:abc", "cut-sheet:z1", "file:x", "javascript:x", "data:1",
    "L1|https://x.y", "L1|doc:x", "L1|a.pdf", "L1|file:x", "L1|north", "[z](doc:b)"]) {
    const m = twoSystems(id), shown = form(m), at = id < "s" ? 0 : 1;
    expect([id, shown.problem, shown.grid.rows.length]).toEqual([id, null, 2]);
    expect(shown.grid.rows[at]).toEqual(["Row " + (at + 1), "-", "-", "-", "-", "-", expect.stringMatching(/^SYSTEM_ID .*plumbing\.wetSystems/)]);
    expect(shown.grid.rows[1 - at]).toEqual(solved);
    expect(shown.grid.rowIds[at]).toEqual([id]);
    printsAsWritten(shown);
    expect(review(m, { systemIds: [id] }).rows[0]?.report?.entryPsi).toBeGreaterThan(0);
  }
  // Punctuation alone is not a link.
  for (const id of ["Zone:1", "A/B", "a.pdf", "<b>", "=1+1", "[z]", "A,B"]) {
    const shown = form(twoSystems(id));
    expect(shown.grid.rows.map(r => r.at(-1))).toEqual(["Solved", "Solved"]);
    printsAsWritten(shown);
  }
});

test("a governing sprinkler or a reason the drawing would change refuses only its own row", () => {
  const solved = form(twoSystems()).grid.rows[1]!;
  for (const outlet of ["http://h.co/1", "doc:h1", "h|https://x.y", "h|north", "head 1", "t\u00eate"]) {
    const m = twoSystems("auxiliary", outlet), shown = form(m);
    expect([outlet, shown.problem]).toEqual([outlet, null]);
    expect(shown.grid.rows).toEqual([["auxiliary", "-", "-", "-", "-", "-", expect.stringMatching(/^OUTLET_ID .*plumbing\.wetSystems/)], solved]);
    printsAsWritten(shown);
    expect(review(m).rows[1]?.report?.audit.criticalPaths.map(p => p.headId)).toEqual([outlet]);
  }
  for (const accessoryId of ["v|https://x.y", "v|doc:x", "v|north", "v\u00e9"]) {
    const m = apply(twoSystems(), { type: "place_run_accessory", accessoryId, segmentId: "aux-s1", atMm: 1000, family: "pipe.valve.study_gate", params: { valve_state: "open" } });
    const shown = form(m);
    expect([accessoryId, shown.problem]).toEqual([accessoryId, null]);
    expect(shown.grid.rows).toEqual([["auxiliary", "-", "-", "-", "-", "-", "REFUSED. Read plumbing.wetSystems for the reason."], solved]);
    printsAsWritten(shown);
    expect(review(m).rows[1]?.refused).toContain(accessoryId);
  }
});
