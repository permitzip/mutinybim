/**
 * @jest-environment node
 *
 * Verifies:
 *  1. `ScheduleDefinitionV2.footerNotes` validation, layout height expansion, and sheet rendering.
 *  2. Plumbing provider fields (`mep.load_point` & `mep.pipe`, including `pipe.insulation_thickness`,
 *     `pipe.insulation_material`, and `pipe.insulation_r_value`) evaluating non-null via
 *     `openScheduleWithFallback` with `PLUMBING_GAS_PACK` installed.
 *  3. Native `pipe_insulation` form schedule registered on `FORM_SCHEDULE_POINT`, backed live
 *     by `plumbing_settings` insulation rules.
 */
import {
  DEFAULT_SETTINGS,
  builtinFormTemplate,
  drawScheduleV2,
  evaluateFormSchedule,
  planCommit,
  scheduleV2Paper,
  scheduleV2Size,
  type Command,
  type ModelState,
  type Primitive,
  type ScheduleDefinitionV2,
} from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { sampleMarket, sampleMarketLoadPointCommand } from "../../bim-kernel/__tests__/fixtures/sample-market";
import {
  PLUMBING_GAS_PACK,
  STARTER_PIPE_INSULATION,
  STARTER_PIPE_INSULATION_SOURCE,
  pipeInsulationRValue,
} from "../src";

function commit(head: ModelState, command: Command): ModelState {
  const d = planCommit(
    head,
    [],
    {
      idempotencyKey: `k-${head.revision}-${command.type}`,
      baseRevision: head.revision,
      actor: { id: "tester", name: "Tester", kind: "human" },
      command,
    },
    () => "2026-12-09T12:00:00.000Z",
    [],
  );
  if (!d.ok) throw new Error(`${command.type}: ${d.error.message}`);
  return d.model;
}

function samplePlumbingModel(): ModelState {
  let m: ModelState = {
    modelId: "insulation-schedule-test",
    revision: 0 as ModelState["revision"],
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  const build = sampleMarket();
  for (const c of build.setup) m = commit(m, c);
  m = commit(m, sampleMarketLoadPointCommand(build.points));
  m = commit(m, {
    type: "save_catalog_entry",
    entry: {
      type: "plumbing_settings",
      name: "Project",
      sizingMode: "check",
      pipeInsulation: [...STARTER_PIPE_INSULATION],
      pipeInsulationSource: STARTER_PIPE_INSULATION_SOURCE,
    },
  });
  return m;
}

const PLUMBING_PACKS = PackSet.create([PLUMBING_GAS_PACK]);

describe("scheduleV2 footerNotes, plumbing provider fields, and pipe_insulation form schedule", () => {
  it("evaluates mep.load_point and mep.pipe provider fields (including pipe.insulation_*) non-null via openScheduleWithFallback", () => {
    withPackSet(PLUMBING_PACKS, () => {
      const model = samplePlumbingModel();

      // 1. Load point schedule with native v2 definition (no explicit ctx.registry)
      const loadDef: ScheduleDefinitionV2 = {
        name: "Plumbing Fixture Load Schedule",
        source: { kind: "classes", classes: ["mep.load_point"], includeSubclasses: true },
        columns: [
          { id: "mark", heading: "Mark", kind: "field", path: "mark" },
          { id: "service", heading: "Service", kind: "field", path: "service" },
          { id: "wsfu_cold", heading: "CW WSFU", kind: "field", path: "load.wsfu_cold" },
          { id: "wsfu_total", heading: "Total WSFU", kind: "field", path: "load.wsfu_total" },
          { id: "dfu", heading: "DFU", kind: "field", path: "load.dfu" },
          { id: "gph", heading: "GPH", kind: "field", path: "load.gph_demand" },
        ],
        filters: [],
        sort: [{ path: "mark", direction: "asc" }],
        groups: [],
        grandTotals: false,
        itemize: true,
        presentation: { kind: "list" },
        display: { textSizeMm: 2.4, emptyText: "-" },
      };

      const loadRows = openScheduleWithFallback(model, loadDef, { viewId: "v-loads", revision: model.revision }).rows();
      expect(loadRows.rowCount).toBeGreaterThan(0);
      const nonNullCount = (colId: string): number => {
        const col = loadRows.values.get(colId);
        if (!col) return 0;
        let n = 0;
        for (let i = 0; i < loadRows.rowCount; i++) {
          const v = col.type === "text" ? col.values[i] : col.type === "quantity" ? col.values[i] : null;
          if (v !== null && v !== undefined && v !== "" && !(typeof v === "number" && Number.isNaN(v))) n++;
        }
        return n;
      };
      expect(nonNullCount("mark")).toBeGreaterThan(0);
      expect(nonNullCount("service")).toBeGreaterThan(0);
      expect(nonNullCount("wsfu_cold")).toBeGreaterThan(0);
      expect(nonNullCount("wsfu_total")).toBeGreaterThan(0);
      expect(nonNullCount("dfu")).toBeGreaterThan(0);

      // 2. Pipe schedule reading pipe.system, pipe.size, pipe.length_ft, and pipe.insulation_*
      const pipeDef: ScheduleDefinitionV2 = {
        name: "Pipe Run & Insulation Schedule",
        source: { kind: "classes", classes: ["mep.pipe"], includeSubclasses: true },
        columns: [
          { id: "system", heading: "System", kind: "field", path: "pipe.system" },
          { id: "size", heading: "Size", kind: "field", path: "pipe.size" },
          { id: "length", heading: "Length", kind: "field", path: "pipe.length_ft" },
          { id: "ins_t", heading: "Ins. Thk", kind: "field", path: "pipe.insulation_thickness" },
          { id: "ins_mat", heading: "Ins. Material", kind: "field", path: "pipe.insulation_material" },
          { id: "ins_r", heading: "Ins. R-Value", kind: "field", path: "pipe.insulation_r_value" },
        ],
        filters: [],
        sort: [{ path: "pipe.system", direction: "asc" }],
        groups: [],
        grandTotals: false,
        itemize: true,
        presentation: { kind: "list" },
        display: { textSizeMm: 2.4, emptyText: "-" },
        footerNotes: [
          "1. All domestic hot water piping shall receive continuous vapor-retardant jacket insulation.",
          "2. Insulation R-values are nominal at 75 deg F mean temperature.",
        ],
      };

      const pipeRows = openScheduleWithFallback(model, pipeDef, { viewId: "v-pipes", revision: model.revision }).rows();
      expect(pipeRows.rowCount).toBeGreaterThan(0);

      const sysCol = pipeRows.values.get("system");
      const sizeCol = pipeRows.values.get("size");
      const lenCol = pipeRows.values.get("length");
      const insTCol = pipeRows.values.get("ins_t");
      const insMatCol = pipeRows.values.get("ins_mat");
      const insRCol = pipeRows.values.get("ins_r");

      expect(sysCol?.type).toBe("text");
      expect(sizeCol?.type).toBe("quantity");
      expect(lenCol?.type).toBe("quantity");
      expect(insTCol?.type).toBe("quantity");
      expect(insMatCol?.type).toBe("text");
      expect(insRCol?.type).toBe("quantity");

      let sawHotInsulated = false;
      for (let i = 0; i < pipeRows.rowCount; i++) {
        const sys = sysCol?.type === "text" ? sysCol.values[i] : null;
        const size = sizeCol?.type === "quantity" ? sizeCol.values[i] : NaN;
        const len = lenCol?.type === "quantity" ? lenCol.values[i] : NaN;
        expect(sys).toBeTruthy();
        expect(size).toBeGreaterThan(0);
        expect(len).toBeGreaterThan(0);

        const thk = insTCol?.type === "quantity" ? insTCol.values[i] : NaN;
        const mat = insMatCol?.type === "text" ? insMatCol.values[i] : null;
        const rVal = insRCol?.type === "quantity" ? insRCol.values[i] : NaN;
        if (typeof thk === "number" && !Number.isNaN(thk) && thk > 0) {
          sawHotInsulated = true;
          expect(mat).toBe("fiberglass");
          // Quantity columns are stored in canonical SI units (length in m, thermal resistance in m²·K/W).
          const thkIn = thk / 0.0254;
          if (typeof rVal !== "number" || Number.isNaN(rVal)) {
            throw new Error(`Expected numeric insulation R-value, got ${String(rVal)}`);
          }
          const rValUs = rVal / 0.1761101838;
          expect(rValUs).toBeCloseTo(pipeInsulationRValue(thkIn, "fiberglass"), 2);
        }
      }
      expect(sawHotInsulated).toBe(true);

      // 3. Footer notes expand table height and render text primitives below the table
      const withoutNotes: ScheduleDefinitionV2 = { ...pipeDef, footerNotes: undefined };
      const paperNoNotes = scheduleV2Paper(model, withoutNotes);
      const paperWithNotes = scheduleV2Paper(model, pipeDef);
      expect(scheduleV2Size(paperWithNotes).y).toBeGreaterThan(scheduleV2Size(paperNoNotes).y);

      const prims: Primitive[] = [];
      drawScheduleV2(prims, paperWithNotes, { x: 0, y: 0 });
      const texts = prims.filter((p) => p.kind === "text").map((p) => p.text);
      expect(texts.some((t) => t.includes("vapor-retardant jacket"))).toBe(true);
      expect(texts.some((t) => t.includes("mean temperature"))).toBe(true);
    });
  });

  it("registers and renders the native pipe_insulation form schedule live from plumbing_settings", () => {
    withPackSet(PLUMBING_PACKS, () => {
      const model = samplePlumbingModel();
      expect(builtinFormTemplate("pipe_insulation").title).toBe("PIPE INSULATION SCHEDULE");

      // Create a schedule view using the native pipe_insulation form template via command validation
      const scheduleV2: ScheduleDefinitionV2 = {
        name: "Pipe Insulation Schedule",
        source: { kind: "classes", classes: ["mep.pipe"], includeSubclasses: true },
        columns: [],
        filters: [],
        sort: [],
        groups: [],
        grandTotals: false,
        itemize: true,
        presentation: { kind: "form", template: "pipe_insulation" },
        display: { textSizeMm: 2.4, emptyText: "-" },
        footerNotes: ["Verify insulation jacket continuity through all rated wall penetrations."],
      };

      const withView = commit(model, {
        type: "create_view",
        viewId: "sched-pipe-ins",
        viewType: "schedule",
        name: "Pipe Insulation Schedule",
        props: {
          scheduleV2,
        },
      });
      expect(withView.elements["sched-pipe-ins"]).toBeDefined();

      const paper = scheduleV2Paper(withView, scheduleV2);
      expect(paper.kind).toBe("form");

      const prims: Primitive[] = [];
      drawScheduleV2(prims, paper, { x: 0, y: 0 });
      const texts = prims.filter((p) => p.kind === "text").map((p) => p.text);
      expect(texts.some((t) => t.includes("PIPE INSULATION SCHEDULE"))).toBe(true);
      expect(texts.some((t) => t.includes("Domestic Hot Water"))).toBe(true);
      expect(texts.some((t) => t.includes("R-4") || t.includes("R-6"))).toBe(true);
      expect(texts.some((t) => t.includes("rated wall penetrations"))).toBe(true);

      // Direct form evaluation reflects updated plumbing_settings rules live
      const updated = commit(withView, {
        type: "save_catalog_entry",
        entry: {
          type: "plumbing_settings",
          name: "Project",
          sizingMode: "check",
          pipeInsulation: [
            { systemKinds: ["domestic_cold_water"], belowNominalIn: 48, thicknessIn: 0.5, material: "elastomeric", rValue: 2.0 },
          ],
          pipeInsulationSource: "Project specification section 22 07 19",
        },
      });
      const evaluated = evaluateFormSchedule(updated, {
        kind: "pipe_insulation",
        template: {
          name: "Pipe insulation",
          title: "PIPE INSULATION SCHEDULE",
          header: { columns: 1, fields: [] },
          body: {
            layout: "rows",
            columns: [
              { heading: "SYSTEM", value: "{insulation_system}", align: "left" },
              { heading: "PIPE SIZE", value: "{insulation_size_range}", align: "center" },
              { heading: "THICKNESS", value: "{insulation_thickness}", align: "center" },
              { heading: "MATERIAL", value: "{insulation_material}", align: "left" },
              { heading: "R-VALUE", value: "{insulation_r_value}", align: "center" },
            ],
          },
          notes: [],
        },
      });
      expect(evaluated.grid.rows).toHaveLength(1);
      expect(evaluated.grid.rows[0]).toEqual(["Domestic Cold Water", "All Sizes", '1/2"', "Elastomeric", "R-2"]);
      expect(evaluated.notes.some((n) => n.includes("22 07 19"))).toBe(true);
    });
  });
});
