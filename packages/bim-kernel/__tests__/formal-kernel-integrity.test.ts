/** @jest-environment node */
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import {
  applyChangeset,
  asElementId,
  commandSchema,
  executeCommand,
  landImportChunk,
  planCommit,
  validateModel,
  type Command,
  type ModelState,
  type Opening,
  type Wall,
} from "../src";
import { landMergePart, threeWayMerge } from "../src/branches/merge";
import { Building } from "./fixtures/electrical-building";

const actor = { id: "reviewer", name: "Reviewer", kind: "human" } as const;
const now = () => "2026-12-04T00:00:00.000Z";

function decide(head: ModelState, command: Command) {
  return planCommit(head, [], { idempotencyKey: `integrity-${head.revision}-${command.type}`, baseRevision: head.revision, actor, command }, now);
}

function commit(head: ModelState, command: Command): ModelState {
  const result = decide(head, command);
  if (!result.ok) throw new Error(result.error.message);
  expect(applyChangeset(head, result.changeset)).toEqual(result.model);
  return result.model;
}

const ids = (model: ModelState) => Object.keys(model.elements).sort();
const deletes = (id: string, policy: "refuse" | "disconnect" | "cascade"): Command => ({ type: "delete_elements", ids: [id], policy });

describe("kernel reference integrity through normal commands", () => {
  it("keeps independent native references after an imported wall and its hosted opening are cascaded", () => {
    const b = new Building();
    const partId = b.place("panel", "panel208", { panel_name: "P1" });
    const part = b.head.elements[partId];
    if (part?.kind !== "part") throw new Error("fixture part was not placed");
    let head = commit(b.head, { type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", props: { level: "lvl-1", scale: 48 } });
    head = commit(head, { type: "create_sheet", sheetId: "sheet", number: "E-101", name: "Plan set" });
    head = commit(head, { type: "place_viewport", viewportId: "vp", sheetId: "sheet", viewId: "plan", center: { x: 300, y: 250 } });
    const wall: Wall = {
      id: asElementId("imp.wall"), kind: "wall", version: 0, authoredRev: {},
      partition: { level: "Level 1", zone: "Z1", discipline: "architecture" },
      provenance: { ifcGlobalId: "0000000000000000000001", source: "ver-1" },
      start: { x: 0, y: 0 }, end: { x: 4000, y: 0 }, thickness: 200, height: 3000, wallType: "Imported",
    };
    const door: Opening = {
      id: asElementId("imp.door"), kind: "opening", version: 0, authoredRev: {}, partition: wall.partition,
      provenance: { ifcGlobalId: "0000000000000000000002", source: "ver-1" }, openingType: "door", mark: "D1",
      hostId: wall.id, offset: 1000, width: 900, height: 2100, position: { x: 1000, y: 0 },
    };
    const imported = landImportChunk(head, [wall, door]);
    if (!imported.ok) throw new Error(imported.error.message);
    expect(imported.model.elements[door.id]).toMatchObject({ hostId: wall.id });
    expect(imported.model.elements[wall.id]?.kind).toBe("wall");
    const before = JSON.stringify(imported.model);
    for (const policy of ["refuse", "disconnect"] as const) {
      expect(decide(imported.model, deletes(wall.id, policy))).toMatchObject({ ok: false });
      expect(JSON.stringify(imported.model)).toBe(before);
    }
    const after = commit(imported.model, deletes(wall.id, "cascade"));
    expect(ids(after)).toEqual(ids(head));
    expect(after.elements[partId]).toMatchObject({ typeId: part.typeId, levelId: "lvl-1" });
    expect(after.elements[part.typeId]?.kind).toBe("part_type");
    expect(after.elements["lvl-1"]?.kind).toBe("level");
    expect(after.elements.vp).toMatchObject({ kind: "viewport", sheetId: "sheet", viewId: "plan" });
    expect(after.elements.sheet).toMatchObject({ kind: "sheet", viewIds: ["plan"] });
    expect(after.elements.plan?.kind).toBe("view");
    expect(validateModel(after)).toEqual([]);
  });

  it("distinguishes an open duct end from a stale or one-sided stored link", () => {
    const b = new Building();
    const joined = commit(b.head, {
      type: "route_run", idPrefix: "duct", levelId: "lvl-1", domain: "duct", size: { shape: "rect", width: 400, height: 300 },
      elevationMm: 3000, system: { id: "sa", kind: "supply_air", name: "Supply Air" },
      points: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 5000 }],
    });
    const segment = joined.elements["duct-s1"];
    if (segment?.kind !== "run_segment" || !segment.links.end) throw new Error("expected a run connected to an elbow");
    const link = segment.links.end;
    const peer = joined.elements[link.elementId];
    if (peer?.kind !== "run_fitting") throw new Error("expected an elbow");
    expect(peer.ports.find((port) => port.id === link.port)?.link).toEqual({ elementId: segment.id, port: "end" });
    expect(segment.links.start).toBeUndefined();
    expect(validateModel(joined)).toEqual([]);

    // Test controls are stored snapshots, not commands for fabricating invalid edits.
    const withoutBacklink = { ...joined, elements: { ...joined.elements, [segment.id]: { ...segment, links: {} } } };
    expect(validateModel(withoutBacklink)).toContainEqual(expect.objectContaining({ code: "disconnected", elementIds: [peer.id, segment.id] }));
    const staleLink = { ...joined, elements: { ...joined.elements, [segment.id]: { ...segment, links: { end: { elementId: asElementId("missing"), port: "a" } } } } };
    expect(validateModel(staleLink)).toContainEqual(expect.objectContaining({ code: "disconnected", elementIds: [segment.id], message: expect.stringContaining("missing") }));
  });
});

describe("kernel lock and phase controls through batches and merges", () => {
  const setCfm = { type: "set_terminal_cfm", terminalId: "sd-1", cfm: 499 } as const;
  const addLevel = { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 4000 } as const;
  const merge = { type: "merge_branch_part", branchModelId: "integrity~b1", discipline: "mechanical", label: "Merge mechanical" } as const;

  it("rejects a locked write in both an edit batch and merge landing", () => {
    const sd1 = asElementId("sd-1");
    const base = commit(createDemoModel("integrity"), { type: "assign_elements_to_group", ids: [sd1], groupId: "grp-existing" });
    const changed = commit(base, setCfm).elements[sd1];
    if (!changed) throw new Error("expected the branch terminal edit");
    const context = { mergeLanding: { writes: [{ elementId: sd1, record: changed }], add: [], remove: [] } };
    expect(executeCommand(base, merge, context)).toMatchObject({ ok: true, model: { elements: { [sd1]: { cfm: 499 } } } });

    const locked = commit(base, { type: "lock_group", groupId: "grp-existing", locked: true });
    const before = JSON.stringify(locked);
    const batch = commandSchema.parse({ type: "batch_edits", commands: [addLevel, setCfm] });
    expect(decide(locked, batch)).toMatchObject({ ok: false, error: { code: "locked", message: expect.stringContaining("Step 2 of 2") } });
    expect(executeCommand(locked, merge, context)).toMatchObject({ ok: false, error: { code: "locked" } });
    expect(JSON.stringify(locked)).toBe(before);
    expect(locked.elements.L2).toBeUndefined();
  });

  it("a legal change before a refused phase edit does not commit either step", () => {
    const start = createDemoModel("integrity");
    const wrongOrder = { type: "demolish_elements", ids: ["seg-trunk"], phaseId: "phase-existing" } as const;
    const batch = (commands: readonly object[]) => commandSchema.parse({ type: "batch_edits", commands });
    const before = JSON.stringify(start);
    expect(decide(start, batch([addLevel, wrongOrder]))).toMatchObject({
      ok: false, error: { message: expect.stringMatching(/Step 2 of 2.*which comes later/) },
    });
    expect(start.elements.L2).toBeUndefined();
    expect(JSON.stringify(start)).toBe(before);
    const after = commit(start, batch([addLevel, { type: "set_element_phases", ids: ["seg-trunk"], phaseCreated: "phase-existing" }, { ...wrongOrder, phaseId: "phase-new" }]));
    expect(after.elements.L2?.kind).toBe("level");
    expect(after.elements["seg-trunk"]).toMatchObject({ phaseCreated: "phase-existing", phaseDemolished: "phase-new" });
  });
});

describe("kernel merge controls for feeder changes", () => {
  it("can combine independent feeders but does not combine histories that conflict on panels around a ring", () => {
    const b = new Building();
    for (const id of ["a", "b", "c", "d"]) b.place(id, "panel208", { panel_name: id.toUpperCase() });
    const base = b.head;
    const feed = (head: ModelState, from: string, to: string) => commit(head, { type: "create_service_link", linkId: `${from}${to}`, sourceId: from, members: [{ elementId: to }] });
    const mergeChanges = (main: ModelState, branch: ModelState) => {
      const read = (model: ModelState) => (id: string) => model.elements[id] ?? null;
      // These command histories only insert or update records. Version changes are the committed write sets.
      const changed = (model: ModelState) => Object.values(model.elements).filter((record) => record.version !== base.elements[record.id]?.version).map((record) => record.id);
      return threeWayMerge(read(base), read(main), read(branch), changed(branch), changed(main));
    };

    const ab = feed(base, "a", "b");
    const cd = feed(base, "c", "d");
    const independent = mergeChanges(ab, cd);
    expect(independent.conflicts).toEqual([]);
    const landed = landMergePart(ab, independent.writes);
    if (!landed.ok) throw new Error(landed.error.message);
    expect(landed.model.elements.ab).toMatchObject({ kind: "service_link", source: { elementId: "a" }, members: [{ elementId: "b" }] });
    expect(landed.model.elements.cd).toMatchObject({ kind: "service_link", source: { elementId: "c" }, members: [{ elementId: "d" }] });
    expect(validateModel(landed.model)).toEqual([]);

    // Neither history closes a loop on its own. Combining all four links would.
    const main = feed(ab, "c", "d");
    const branch = feed(feed(base, "b", "c"), "d", "a");
    expect(validateModel(main)).toEqual([]);
    expect(validateModel(branch)).toEqual([]);
    const ring = mergeChanges(main, branch);
    expect(ring.conflicts.map(({ elementId }) => elementId).sort()).toEqual(["a", "b", "c", "d"]);
    // The remaining candidate link records cannot land without the panel backlinks that conflict.
    expect(ring.writes.map(({ elementId }) => elementId).sort()).toEqual(["bc", "da"]);
    expect(landMergePart(main, ring.writes)).toMatchObject({ ok: false });
  });
});
