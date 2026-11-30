/**
 * @jest-environment node
 *
 * A room that meets the same wall on two separate edges (#234). A closet
 * recessed into the north side of a 6 × 5 m room leaves two stretches of the
 * north wall on the room's outline: eight edges, seven walls. Each edge is one
 * `IfcRelSpaceBoundary` with its own GlobalId; a wall met once keeps the id it
 * always had (from the room and the wall), and of several edges on one wall
 * the westmost keeps it.
 *
 * Fails without the change: the second edge on the north wall asked for the
 * GlobalId the first one had, and the room lost all of its boundaries.
 */
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { exportIfc, projectNamespace, readStep, relationshipIfcGuid, type ReadEntity } from "../src";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { modelWith, wall } from "../../bim-kernel/__tests__/a13b-fixtures";
import { ref, text } from "./a13a-ifc-support";

const PROJECT = { id: "5e0c1d7a-93b4-4c6f-8a21-0f6d2b7e4c35", name: "Room boundaries" };
const NS = projectNamespace(PROJECT.id);
const pt = (x: number, y: number) => ({ x, y });
const w = (id: string, x1: number, y1: number, x2: number, y2: number, extra: Record<string, unknown> = {}): BimElement => wall(id, pt(x1, y1), pt(x2, y2), { thickness: 150, ...extra });

/** Four walls around 6 × 5 m. */
const rectangle = (): BimElement[] => [w("W-s", 0, 0, 6000, 0), w("W-e", 6000, 0, 6000, 5000), w("W-n", 6000, 5000, 0, 5000), w("W-w", 0, 5000, 0, 0)];
/** Three walls of a closet 1.5 m deep, recessed into the north side between x1 and x2. */
const closet = (id: string, x1: number, x2: number): BimElement[] => [w(`${id}-w`, x1, 5000, x1, 3500), w(`${id}-s`, x1, 3500, x2, 3500), w(`${id}-e`, x2, 3500, x2, 5000)];

function room(elements: readonly BimElement[], id = "room", seed = pt(500, 2000)): Log {
  const m = new Log(modelWith(elements, "repeated-wall"));
  m.ok({ type: "place_space_in_walls", spaceId: id, levelId: "L1", seed, number: "1", name: "Room" });
  return m;
}

interface Written {
  readonly text: string;
  readonly warnings: readonly string[];
  readonly ids: Readonly<Record<string, string>>;
  /** The boundaries of one space, in file order. */
  bounds(spaceId: string): ReadEntity[];
  /** The model id of the element a boundary names. */
  elementOf(b: ReadEntity): string;
}

function written(model: ModelState): Written {
  const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-11-30T00:00:00" });
  const file = readStep(out.text);
  const rows = [...file.entities.values()];
  const ids = out.report.globalIds;
  const byGuid = new Map(Object.entries(ids).map(([id, guid]) => [guid, id] as const));
  return {
    text: out.text,
    warnings: out.report.warnings,
    ids,
    bounds: (spaceId) => {
      const space = rows.find((e) => e.type === "IFCSPACE" && text(e, 0) === ids[spaceId]);
      return rows.filter((e) => e.type === "IFCRELSPACEBOUNDARY" && ref(e, 4) === space?.id);
    },
    elementOf: (b) => byGuid.get(text(file.entities.get(ref(b, 5)), 0) ?? "") ?? "?",
  };
}

/** The id a room's boundary to an element has always had. */
const pairId = (out: Written, spaceId: string, elementId: string): string => relationshipIfcGuid(NS, "IfcRelSpaceBoundary", [out.ids[spaceId] ?? "", out.ids[elementId] ?? ""]);
const guidsOf = (rows: readonly ReadEntity[]): (string | null)[] => rows.map((b) => text(b, 0));

/** Runs with the exporter's own failure log kept off the test output. */
function quietly<T>(run: () => T): T {
  const spy = jest.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    return run();
  } finally {
    spy.mockRestore();
  }
}

describe("space boundaries where one wall bounds a room on several edges (#234)", () => {
  it("a plain rectangle keeps its four boundaries and their ids", () => {
    const out = written(room(rectangle()).head);
    const bounds = out.bounds("room");
    expect(bounds.map(out.elementOf)).toEqual(["W-s", "W-e", "W-n", "W-w"]);
    expect(guidsOf(bounds)).toEqual(["W-s", "W-e", "W-n", "W-w"].map((id) => pairId(out, "room", id)));
    expect(out.warnings).toEqual([]);
  });

  it("a recessed closet: eight edges on seven walls are eight boundaries, two of them to the north wall", () => {
    const out = written(room([...rectangle(), ...closet("C", 2000, 4000)]).head);
    const bounds = out.bounds("room");
    expect(bounds.map(out.elementOf)).toEqual(["W-s", "W-e", "W-n", "C-e", "C-s", "C-w", "W-n", "W-w"]);
    expect(new Set(guidsOf(bounds)).size).toBe(8);
    expect(bounds.map((b) => text(b, 7))).toEqual(Array.from({ length: 8 }, () => "PHYSICAL"));
    expect(out.warnings).toEqual([]);
  });

  it("walls met once keep the id they had; of two edges on one wall the west one keeps it", () => {
    // A second room north of the west stretch only, so the two edges on the north wall read differently in the file:
    // the west one has a room beyond it, the east one has not. The outline runs east stretch first, so this also
    // shows the place comes from where the edge is, not from where the outline starts.
    const north = [w("N-w", 0, 5000, 0, 7000), w("N-n", 0, 7000, 2000, 7000), w("N-e", 2000, 7000, 2000, 5000)];
    const m = room([...rectangle(), ...closet("C", 2000, 4000), ...north]);
    m.ok({ type: "place_space_in_walls", spaceId: "north", levelId: "L1", seed: pt(1000, 6000), number: "2", name: "North" });
    const out = written(m.head);
    const bounds = out.bounds("room");
    expect(bounds).toHaveLength(8);
    for (const b of bounds.filter((x) => out.elementOf(x) !== "W-n")) expect(text(b, 0)).toBe(pairId(out, "room", out.elementOf(b)));
    const onNorthWall = bounds.filter((b) => out.elementOf(b) === "W-n").map((b) => [text(b, 0), text(b, 8)]);
    expect(onNorthWall).toEqual([
      [relationshipIfcGuid(NS, "IfcRelSpaceBoundary", [out.ids["room"] ?? "", out.ids["W-n"] ?? "", "edge:2"]), "EXTERNAL"],
      [pairId(out, "room", "W-n"), "INTERNAL"],
    ]);
    // The room beyond meets the same wall once: its own id, from its own room.
    const beyond = out.bounds("north");
    expect(beyond).toHaveLength(4);
    expect(guidsOf(beyond.filter((b) => out.elementOf(b) === "W-n"))).toEqual([pairId(out, "north", "W-n")]);
    expect(out.warnings).toEqual([]);
  });

  it("the ids are the same on a second export, and when something is added elsewhere", () => {
    const elements = [...rectangle(), ...closet("C", 2000, 4000)];
    const first = written(room(elements).head);
    expect(written(room(elements).head).text).toBe(first.text);
    const more = written(room([...elements, w("W-far", 20000, 0, 26000, 0), w("W-far-2", 20000, 3000, 26000, 3000)]).head);
    expect(guidsOf(more.bounds("room"))).toEqual(guidsOf(first.bounds("room")));
    expect(first.bounds("room")).toHaveLength(8);
  });

  it("a wall met three times, between two closets", () => {
    const out = written(room([...rectangle(), ...closet("C", 1000, 2000), ...closet("D", 4000, 5000)]).head);
    const bounds = out.bounds("room");
    expect(bounds).toHaveLength(12);
    expect(new Set(guidsOf(bounds)).size).toBe(12);
    const onNorthWall = new Set(guidsOf(bounds.filter((b) => out.elementOf(b) === "W-n")));
    const base = [out.ids["room"] ?? "", out.ids["W-n"] ?? ""];
    expect(onNorthWall).toEqual(new Set([pairId(out, "room", "W-n"), relationshipIfcGuid(NS, "IfcRelSpaceBoundary", [...base, "edge:2"]), relationshipIfcGuid(NS, "IfcRelSpaceBoundary", [...base, "edge:3"])]));
    expect(out.warnings).toEqual([]);
  });

  it("a separation line that bounds one sub-room on two edges", () => {
    // The line crosses both legs of the U the closet leaves: the sub-room south of it meets the line twice.
    const m = room([...rectangle(), ...closet("C", 2000, 4000)]);
    m.ok({ type: "split_space", spaceId: "room", line: { start: pt(75, 4200), end: pt(5925, 4200) } });
    const out = written(m.head);
    const south = out.bounds("room-B");
    expect(south).toHaveLength(8);
    expect(new Set(guidsOf(south)).size).toBe(8);
    expect(south.filter((b) => out.elementOf(b) === "room:line").map((b) => [text(b, 7), text(b, 8)])).toEqual([
      ["VIRTUAL", "INTERNAL"],
      ["VIRTUAL", "INTERNAL"],
    ]);
    expect(out.warnings).toEqual([]);
  });

  it("one boundary that can't be written leaves the room's other boundaries in the file", () => {
    // Something imported that already carries the GlobalId the room's boundary to its south wall would get.
    const taken = pairId(written(room(rectangle()).head), "room", "W-s");
    const out = quietly(() => written(room([...rectangle(), w("W-far", 20000, 0, 26000, 0, { provenance: { ifcGlobalId: taken } })]).head));
    expect(out.ids["W-far"]).toBe(taken);
    expect(out.bounds("room").map(out.elementOf)).toEqual(["W-e", "W-n", "W-w"]);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toContain("room: this space \"Room\" has one of its boundaries left out of the file");
  });
});
