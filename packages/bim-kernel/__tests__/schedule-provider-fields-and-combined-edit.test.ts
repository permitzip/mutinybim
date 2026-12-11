/**
 * @jest-environment node
 *
 * Verifies:
 * 1. `openScheduleWithFallback` opens native v2 schedules directly over `fieldProviderRegistry()`
 *    so provider fields on `mep.load_point` (`mark`, `service`, `loads.counted.*`, `load.stage`, `load.status`)
 *    evaluate to their real non-null values instead of falling through to legacy readers.
 * 2. Ungrouped `itemize: false` schedules assign stable `combined:<firstElementId>` row keys so
 *    editing a cell on a combined row updates the row in place (`removes: []`) without mutating
 *    row identity or dropping cells.
 */
import {
  DEFAULT_SETTINGS,
  planCommit,
  type Command,
  type CommandRequest,
  type ModelState,
  type ScheduleDefinitionV2,
} from "../src";
import { openScheduleWithFallback } from "../src/schedules/engine";

let seq = 0;
function commit(head: ModelState, command: Command): ModelState {
  seq += 1;
  const req: CommandRequest = {
    idempotencyKey: `sched-fix-${seq}-key`,
    baseRevision: head.revision,
    actor: { id: "a", name: "Agent", kind: "agent" },
    command,
  };
  const d = planCommit(head, [], req, () => "2026-12-09T00:00:00.000Z");
  if (!d.ok) throw new Error(`${command.type} refused: ${d.error.message}`);
  return d.model;
}

describe("schedule provider fields and stable ungrouped combined row keys", () => {
  it("evaluates mep.load_point provider fields (mark, service, counted loads) via openScheduleWithFallback without returning null", () => {
    let m: ModelState = {
      modelId: "sched-load-fields",
      revision: 0 as ModelState["revision"],
      elements: {},
      connections: [],
      settings: DEFAULT_SETTINGS,
    };
    m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    m = commit(m, {
      type: "create_load",
      loads: [
        {
          id: "lp-sk1",
          mark: "SK-1",
          service: "cold_water",
          anchor: { kind: "point", levelId: "lvl-1", position: { x: 1000, y: 1000 } },
          values: { wsfu_cold: 1.5, wsfu_total: 2, dfu: 2, gph_demand: 10 },
        },
      ],
    });

    const def: ScheduleDefinitionV2 = {
      name: "Load Points",
      source: { kind: "classes", classes: ["mep.load_point"], includeSubclasses: true },
      columns: [
        { id: "c-mark", kind: "field", path: "mark", heading: "Mark" },
        { id: "c-service", kind: "field", path: "service", heading: "Service" },
        { id: "c-wsfu-c", kind: "field", path: "loads.counted.wsfu_cold", heading: "CW WSFU" },
        { id: "c-wsfu-t", kind: "field", path: "loads.counted.wsfu_total", heading: "Total WSFU" },
        { id: "c-dfu", kind: "field", path: "loads.counted.dfu", heading: "DFU" },
        { id: "c-gph", kind: "field", path: "loads.counted.gph_demand", heading: "GPH" },
      ],
      filters: [],
      sort: [],
      groups: [],
      grandTotals: false,
      itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.5, emptyText: "None" },
    };

    const session = openScheduleWithFallback(m, def, { viewId: "v-loads", revision: m.revision });
    const rows = session.rows();
    expect(rows.rowCount).toBe(1);
    expect(rows.values.get("c-mark")?.values[0]).toBe("SK-1");
    expect(rows.values.get("c-service")?.values[0]).toBe("cold_water");
    expect(rows.values.get("c-wsfu-c")?.values[0]).toBeCloseTo(1.5, 4);
    expect(rows.values.get("c-wsfu-t")?.values[0]).toBeCloseTo(2, 4);
    expect(rows.values.get("c-dfu")?.values[0]).toBeCloseTo(2, 4);
    // Quantity columns store canonical SI values (`load.gph_demand` is volume flow in m³/s: 10 GPH = 10 * 0.003785411784 / 3600).
    expect(rows.values.get("c-gph")?.values[0]).toBeCloseTo((10 * 0.003785411784) / 3600, 9);
  });

  it("keeps a stable combined row key when editing a cell on an ungrouped itemize:false schedule", () => {
    let m: ModelState = {
      modelId: "sched-combined-edit",
      revision: 0 as ModelState["revision"],
      elements: {},
      connections: [],
      settings: DEFAULT_SETTINGS,
    };
    m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    m = commit(m, {
      type: "save_part_types",
      types: [
        {
          typeId: "pt-term",
          definition: {
            familyName: "Air Terminal",
            typeName: "Diffuser",
            category: "air_terminal",
            typeParams: [],
            typeValues: {},
            instanceParams: [
              { name: "mark", label: "Mark", kind: "text", default: "" },
              { name: "cfm", label: "CFM", kind: "number", default: 100 },
            ],
            tagFields: ["mark"],
            source: { kind: "builtin", libraryVersion: "1" },
            connectors: [],
            geometry: [{ kind: "box", center: [0, 0, 2700], size: [600, 600, 150] }],
            symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
          },
        },
      ],
    });
    m = commit(m, {
      type: "place_part",
      partId: "at-1",
      typeId: "pt-term",
      levelId: "lvl-1",
      position: { x: 1000, y: 1000 },
      offsetMm: 2700,
      mark: "S1",
      values: { mark: "S1", cfm: 150 },
    });
    m = commit(m, {
      type: "place_part",
      partId: "at-2",
      typeId: "pt-term",
      levelId: "lvl-1",
      position: { x: 2000, y: 1000 },
      offsetMm: 2700,
      mark: "S1",
      values: { mark: "S1", cfm: 150 },
    });

    const def: ScheduleDefinitionV2 = {
      name: "Air Terminals",
      source: { kind: "classes", classes: ["mep.air_terminal"], includeSubclasses: true },
      columns: [
        { id: "c-mark", kind: "field", path: "mark", heading: "Mark" },
        { id: "c-type", kind: "field", path: "type_name", heading: "Type" },
        { id: "c-count", kind: "field", path: "count", heading: "Qty" },
      ],
      filters: [],
      sort: [],
      groups: [],
      grandTotals: false,
      itemize: false,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.5, emptyText: "None" },
    };

    const session = openScheduleWithFallback(m, def, { viewId: "v-at", revision: m.revision });
    const before = session.rows();
    expect(before.rowCount).toBe(1);
    const originalKey = before.rowKeys[0]!;
    expect(originalKey).toBe("combined:at-1");
    expect(before.values.get("c-mark")?.values[0]).toBe("S1");
    expect(before.values.get("c-type")?.values[0]).toBe("Diffuser");
    expect(before.values.get("c-count")?.values[0]).toBe(2);

    // Edit the combined row (updating both elements' mark to S2, as the grid does for a combined row).
    const req: CommandRequest = {
      idempotencyKey: "sched-edit-combined-row",
      baseRevision: m.revision,
      actor: { id: "a", name: "Agent", kind: "agent" },
      command: {
        type: "batch_edits",
        label: "Edit combined schedule row",
        commands: [
          { type: "set_parameters", id: "at-1", scope: "instance", mark: "S2", values: { mark: "S2" } },
          { type: "set_parameters", id: "at-2", scope: "instance", mark: "S2", values: { mark: "S2" } },
        ],
      },
    };
    const dec = planCommit(m, [], req, () => "2026-12-09T00:00:00.000Z");
    if (!dec.ok) throw new Error(dec.error.message);

    const patch = session.apply({
      model: dec.model,
      revision: dec.model.revision,
      changedIds: dec.changeset.elements.map((e) => e.id),
      removedIds: dec.changeset.removedIds,
    });
    expect(patch.removes).toEqual([]);
    expect(patch.upserts.length).toBe(1);
    expect(patch.upserts[0]!.rowKey).toBe(originalKey);

    const after = session.rows();
    expect(after.rowCount).toBe(1);
    expect(after.rowKeys[0]).toBe(originalKey);
    expect(after.values.get("c-mark")?.values[0]).toBe("S2");
    expect(after.values.get("c-type")?.values[0]).toBe("Diffuser");
    expect(after.values.get("c-count")?.values[0]).toBe(2);
  });
});
